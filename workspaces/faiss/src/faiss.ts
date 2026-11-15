import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { logger, type HookSet } from '@leyyo/core';
import faiss from 'faiss-node';
import {
  VectorQueryError,
  VectorSetup,
  VectorBase,
  VectorUnavailableError,
  type VectorCollectionShape,
  type VectorErrorClass,
  type VectorMatch,
  type VectorRecord,
  type VectorSearch,
  type VectorSettings,
  type VectorHook,
  vectorDriverTool,
} from '@leyyo/vector';
import { VectorFaissConfig, type VectorFaissOptions } from './config/faiss.config.ts';

/** The setup of `VectorFaiss`: `.configure(...)`, `.attach()`. */
export class VectorFaissSetup extends VectorSetup<VectorFaiss, VectorFaissOptions> {}

/** A flat index of faiss-node. */
type FlatIndex = InstanceType<typeof faiss.IndexFlatL2> | InstanceType<typeof faiss.IndexFlatIP>;

/** A collection of the store: its shape, its records and the index built from them. */
export interface FaissCollection {
  /** How the collection was made. */
  readonly shape: VectorCollectionShape;
  /** The records, by id, in the order they were added. */
  readonly records: Map<string, VectorRecord>;
  /** The ids by the label of their vector in the index. */
  ids: string[];
  /** The index; `undefined` until a search needs it after a change. */
  index: FlatIndex | undefined;
}

/** The collections of a Faiss store, by name; the `native` of `VectorFaiss`. */
export type FaissData = Map<string, FaissCollection>;

const log = logger.named('leyyo.vector.faiss');

/** What the file of a collection holds. */
interface CollectionFile {
  readonly shape: VectorCollectionShape;
  readonly records: VectorRecord[];
}

/**
 * Faiss in the process, on faiss-node: `VectorFaiss.create().configure(VECTOR_FAISS_CONFIG)
 * .attach()` reads `VECTOR_FAISS_*`, `.configure({ folder })` takes the options (`{}` for memory
 * only). Every collection is an exact flat index (L2, or inner product for `cosine` and
 * `dot`, `cosine` on unit vectors) with the records next to it; the index is built again on the
 * first query after a change. Faiss has no filters, so queries take none. With a folder, the
 * collections are read at connect and written at close.
 */
export class VectorFaiss extends VectorBase<FaissData, VectorFaissOptions> {
  override readonly hasFilter: boolean = false;

  /** The setup of a Faiss store. */
  static create(name?: string): VectorFaissSetup {
    return new VectorFaissSetup(
      name,
      (settings, n, _library, hooks) => new VectorFaiss(n, settings, hooks),
      VectorFaissConfig,
    );
  }

  protected constructor(
    name: string,
    settings: VectorSettings<VectorFaissOptions, VectorFaissOptions>,
    hooks?: HookSet<VectorHook>,
  ) {
    super('faiss', name, settings, undefined, hooks);
  }

  protected async open(): Promise<FaissData> {
    const data: FaissData = new Map();
    const folder = this._folderOf();
    if (folder === undefined) {
      return data;
    }
    await mkdir(folder, { recursive: true });
    for (const file of await readdir(folder)) {
      if (file.endsWith('.json')) {
        const saved = this._parseFile(await readFile(join(folder, file), 'utf8'));
        if (saved === undefined) {
          // One broken file never keeps the store from opening; it stays for a developer to see.
          log.error('A collection file of Faiss cannot be read; the collection is left out', {
            store: this.name,
            file: join(folder, file),
          });
          continue;
        }
        data.set(file.slice(0, -5), {
          shape: saved.shape,
          records: new Map(saved.records.map((r) => [r.id, r])),
          ids: [],
          index: undefined,
        });
      }
    }
    return data;
  }

  protected async shut(native: FaissData): Promise<void> {
    const folder = this._folderOf();
    if (folder !== undefined) {
      for (const [name, collection] of native) {
        const saved: CollectionFile = {
          shape: collection.shape,
          records: [...collection.records.values()],
        };
        // Written beside the file and renamed over it: a crash never leaves half a file.
        const target = join(folder, `${name}.json`);
        await writeFile(`${target}.tmp`, JSON.stringify(saved));
        await rename(`${target}.tmp`, target);
      }
    }
    native.clear();
  }

  /** The content of a collection file, `undefined` when it is no JSON or not of that shape. */
  private _parseFile(text: string): CollectionFile | undefined {
    let saved: unknown;
    try {
      saved = JSON.parse(text);
    } catch {
      return undefined;
    }
    if (
      typeof saved !== 'object' ||
      saved === null ||
      !('shape' in saved) ||
      typeof saved.shape !== 'object' ||
      saved.shape === null ||
      !('records' in saved) ||
      !Array.isArray(saved.records)
    ) {
      return undefined;
    }
    return saved as CollectionFile;
  }

  protected check(): Promise<void> {
    return Promise.resolve();
  }

  protected existsCollection(native: FaissData, collection: string): Promise<boolean> {
    return Promise.resolve(native.has(collection));
  }

  protected makeCollection(
    native: FaissData,
    collection: string,
    shape: VectorCollectionShape,
  ): Promise<void> {
    native.set(collection, { shape, records: new Map(), ids: [], index: undefined });
    return Promise.resolve();
  }

  protected async removeCollection(native: FaissData, collection: string): Promise<void> {
    native.delete(collection);
    const folder = this._folderOf();
    if (folder !== undefined) {
      await rm(join(folder, `${collection}.json`), { force: true });
    }
  }

  protected upsertRecords(
    native: FaissData,
    collection: string,
    records: readonly VectorRecord[],
  ): Promise<void> {
    const target = this._collectionOf(native, collection, 'upsert');
    const wrong = records.find((r) => r.vector.length !== target.shape.dimension);
    if (wrong !== undefined) {
      throw this.queryError(collection, 'upsert', 'wrong-dimension', {
        dimension: wrong.vector.length,
      });
    }
    for (const record of records) {
      target.records.set(record.id, {
        id: record.id,
        vector: [...record.vector],
        metadata: { ...record.metadata },
      });
    }
    target.index = undefined;
    return Promise.resolve();
  }

  protected fetchRecords(
    native: FaissData,
    collection: string,
    ids: readonly string[],
  ): Promise<VectorRecord[]> {
    const { records } = this._collectionOf(native, collection, 'get');
    return Promise.resolve(ids.flatMap((i) => records.get(i) ?? []));
  }

  protected deleteRecords(
    native: FaissData,
    collection: string,
    ids: readonly string[],
  ): Promise<void> {
    const target = this._collectionOf(native, collection, 'delete');
    for (const id of ids) {
      target.records.delete(id);
    }
    target.index = undefined;
    return Promise.resolve();
  }

  protected searchRecords(
    native: FaissData,
    collection: string,
    search: VectorSearch,
  ): Promise<VectorMatch[]> {
    const target = this._collectionOf(native, collection, 'query');
    const { metric, dimension } = target.shape;
    if (search.vector.length !== dimension) {
      throw this.queryError(collection, 'query', 'wrong-dimension', {
        dimension: search.vector.length,
      });
    }
    if (target.records.size === 0) {
      return Promise.resolve([]);
    }
    const index = this._indexOf(target);
    const k = Math.min(search.limit, target.ids.length);
    const probe = metric === 'cosine' ? this._unit(search.vector) : [...search.vector];
    const { distances, labels } = index.search(probe, k);
    const matches = labels.flatMap((label, position): VectorMatch[] => {
      const record = target.records.get(target.ids[label] ?? '');
      const value = distances[position] ?? 0;
      if (label < 0 || record === undefined) {
        return [];
      }
      return [
        {
          id: record.id,
          distance:
            metric === 'euclidean'
              ? Math.sqrt(Math.max(value, 0))
              : metric === 'cosine'
                ? 1 - value
                : -value,
          metadata: record.metadata ?? {},
          ...(search.includeVectors ? { vector: record.vector } : {}),
        },
      ];
    });
    return Promise.resolve(matches);
  }

  protected countRecords(native: FaissData, collection: string): Promise<number> {
    return Promise.resolve(this._collectionOf(native, collection, 'count').records.size);
  }

  protected errorClassOf(e: unknown): VectorErrorClass | undefined {
    if (!(e instanceof Error)) {
      return undefined;
    }
    // Only a folder on a network share breaks like a connection; a missing file, a full disk or a
    // wrong argument (`ERR_*`) is VectorDatabaseError and never marks the store down.
    const code = (e as { code?: unknown }).code;
    return vectorDriverTool.isNetworkCode(code) ? VectorUnavailableError : undefined;
  }

  /** The folder of the collections; `undefined` (or empty) for memory only. */
  private _folderOf(): string | undefined {
    const { folder } = this.resolved();
    return folder === undefined || folder === '' ? undefined : folder;
  }

  /**
   * The collection of the name.
   * @throws {VectorQueryError} when it does not exist.
   */
  private _collectionOf(native: FaissData, collection: string, op: string): FaissCollection {
    const found = native.get(collection);
    if (found === undefined) {
      throw new VectorQueryError({ store: this.name, op, collection, reason: 'no-collection' });
    }
    return found;
  }

  /** The index of a collection, built again from its records after a change. */
  private _indexOf(target: FaissCollection): FlatIndex {
    if (target.index !== undefined) {
      return target.index;
    }
    const { metric, dimension } = target.shape;
    const index =
      metric === 'euclidean' ? new faiss.IndexFlatL2(dimension) : new faiss.IndexFlatIP(dimension);
    const records = [...target.records.values()];
    index.add(records.flatMap((r) => (metric === 'cosine' ? this._unit(r.vector) : [...r.vector])));
    target.ids = records.map((r) => r.id);
    target.index = index;
    return index;
  }

  /** A vector at unit length; a zero vector stays as it is. */
  private _unit(vector: readonly number[]): number[] {
    const length = Math.hypot(...vector);
    return length === 0 ? [...vector] : vector.map((v) => v / length);
  }
}
