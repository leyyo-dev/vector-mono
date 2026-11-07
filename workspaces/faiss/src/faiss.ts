import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import faiss from 'faiss-node';
import {
  VectorQueryError,
  VectorSetup,
  VectorStore,
  VectorUnavailableError,
  type VectorCollectionShape,
  type VectorErrorClass,
  type VectorMatch,
  type VectorRecord,
  type VectorSearch,
  type VectorSetupOptions,
} from '@leyyo/vector';

/** The options of `.faiss(...)`. */
export interface FaissVectorOptions {
  /**
   * The folder that keeps the collections, one JSON file each, read at connect and written at
   * close; in memory only when missing.
   */
  readonly folder?: string;
}

/** Options a Faiss setup collects, by setup method. */
export interface FaissVectorSetupOptions extends VectorSetupOptions {
  readonly faiss?: FaissVectorOptions;
}

/** The setup of `FaissVectorStore`: `.vector(...)`, `.faiss({ folder })`, `.attach()`. */
export class FaissVectorSetup extends VectorSetup<FaissVectorStore, FaissVectorSetupOptions> {
  /** Where the collections are kept; required, `{}` for memory only. */
  faiss(options: FaissVectorOptions): this {
    return this.set('faiss', options);
  }
}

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

/** The collections of a Faiss store, by name; the `native` of `FaissVectorStore`. */
export type FaissData = Map<string, FaissCollection>;

/** What the file of a collection holds. */
interface CollectionFile {
  readonly shape: VectorCollectionShape;
  readonly records: VectorRecord[];
}

/**
 * Faiss in the process, on faiss-node: `FaissVectorStore.create('docs').faiss({ folder })
 * .attach()`. Every collection is an exact flat index (L2, or inner product for `cosine` and
 * `dot`, `cosine` on unit vectors) with the records next to it; the index is built again on the
 * first query after a change. Faiss has no filters, so queries take none. With a folder, the
 * collections are read at connect and written at close.
 */
export class FaissVectorStore extends VectorStore<FaissData> {
  override readonly hasFilter: boolean = false;
  private readonly _folder: string | undefined;

  /** The setup of a Faiss store. */
  static create(name?: string): FaissVectorSetup {
    return new FaissVectorSetup(name, (o, n) => new FaissVectorStore(n, o), ['faiss']);
  }

  protected constructor(name: string | undefined, options: Readonly<FaissVectorSetupOptions>) {
    super('faiss', name, options.vector?.timeoutMs);
    this._folder = options.faiss?.folder;
  }

  protected async open(): Promise<FaissData> {
    const data: FaissData = new Map();
    if (this._folder === undefined) {
      return data;
    }
    await mkdir(this._folder, { recursive: true });
    for (const file of await readdir(this._folder)) {
      if (file.endsWith('.json')) {
        const saved = JSON.parse(
          await readFile(join(this._folder, file), 'utf8'),
        ) as CollectionFile;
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
    if (this._folder !== undefined) {
      for (const [name, collection] of native) {
        const saved: CollectionFile = {
          shape: collection.shape,
          records: [...collection.records.values()],
        };
        await writeFile(join(this._folder, `${name}.json`), JSON.stringify(saved));
      }
    }
    native.clear();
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
    if (this._folder !== undefined) {
      await rm(join(this._folder, `${collection}.json`), { force: true });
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
      throw this._wrongDimension(collection, 'upsert', wrong.vector.length);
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
      throw this._wrongDimension(collection, 'query', search.vector.length);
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
    const code = (e as { code?: unknown }).code;
    return typeof code === 'string' && code.startsWith('E') ? VectorUnavailableError : undefined;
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

  private _wrongDimension(collection: string, op: string, dimension: number): VectorQueryError {
    return new VectorQueryError({
      store: this.name,
      op,
      collection,
      dimension,
      reason: 'wrong-dimension',
    });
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
