import { mkdir, open, readdir, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { backgroundWork, BaseError, logger, type HookSet, type StopWork } from '@leyyo/core';
import type faiss from 'faiss-node';
import {
  VectorDatabaseError,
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
import { faissLibrary } from './faiss-library.ts';
import {
  VECTOR_FAISS_DEFAULT_SAVE_INTERVAL_MS,
  VectorFaissConfig,
  type VectorFaissOptions,
} from './config/faiss.config.ts';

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

const log = logger.named('leyyo.vector.VectorFaiss');

/** The file of the markers in the folder; no collection name has a dash. */
const MARKERS_FILE = 'leyyo-markers.json';
/** The size of the pieces a file is written in. */
const PIECE_LENGTH = 1_048_576;
/** How the first line of a collection file ends; its records follow, one per line. */
const RECORDS_START = '"records":[';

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
 * collections are read at connect, written `saveIntervalMs` (a minute by default) after a change,
 * so a crash loses at most the writes of that time, and written at close. Each file is written
 * beside its place and renamed over it, so a crash never leaves half a file; a write that fails is
 * logged and tried again after the next interval. A collection whose file cannot be read refuses
 * every call, so its file is never written over. The markers are written with the folder too, at
 * once and after the collections changed before them, so a migration in the history is never one
 * whose records a crash lost.
 */
export class VectorFaiss extends VectorBase<FaissData, VectorFaissOptions> {
  override readonly hasFilter: boolean = false;
  /** The markers, by key; with a folder also in its file. */
  private readonly _markers = new Map<string, string>();
  /** The collections whose file could not be read at connect. */
  private readonly _broken = new Set<string>();
  /** The collections of the open store, for the writes after a change. */
  private _data: FaissData | undefined;
  /** The collections changed since they were last written. */
  private readonly _dirty = new Set<string>();
  /** Cancels the planned write; `undefined` when none waits. */
  private _cancelFlush: StopWork | undefined;
  /** The writes running, one after the other. */
  private _saving: Promise<void> = Promise.resolve();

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
    this.checkLimitOption('saveIntervalMs', this.resolved().saveIntervalMs);
    // Loaded on the first open: an application whose store never opens never loads it.
    await faissLibrary.load();
    const data: FaissData = new Map();
    const folder = this._folderOf();
    if (folder === undefined) {
      return data;
    }
    await mkdir(folder, { recursive: true });
    this._broken.clear();
    await this._readMarkers(folder);
    for (const file of await readdir(folder)) {
      if (file.endsWith('.json.tmp')) {
        // Half a file of a write a crash cut off; its collection file is the last whole one.
        await rm(join(folder, file), { force: true }).catch((e: unknown) => {
          log.warn('A temporary file of Faiss cannot be removed', BaseError.cast(e), {
            store: this.name,
            file: join(folder, file),
          });
        });
        continue;
      }
      if (file.endsWith('.json') && file !== MARKERS_FILE) {
        const saved = await this._readFile(join(folder, file));
        if (saved === undefined) {
          // One broken file never keeps the store from opening; it stays for a developer to see,
          // and its collection is refused, so no new one is written over it.
          this._broken.add(file.slice(0, -5));
          log.error('A collection file of Faiss cannot be read; its collection is refused', {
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
    this._data = data;
    this._dirty.clear();
    return data;
  }

  protected async shut(native: FaissData): Promise<void> {
    this._cancelFlush?.();
    this._cancelFlush = undefined;
    this._dirty.clear();
    if (this._data === native) {
      this._data = undefined;
    }
    // A write after a change that runs ends first, so the last state is written last.
    await this._saving;
    const folder = this._folderOf();
    if (folder !== undefined) {
      await this._write(folder, native, [...native.keys()]);
    }
    native.clear();
  }

  /**
   * Notes a change of a collection: with a folder and a `saveIntervalMs` above `0`, the changed
   * collections are written once that time has passed since the first change.
   */
  private _changed(collection: string): void {
    if (this._folderOf() === undefined) {
      return;
    }
    this._dirty.add(collection);
    this._schedule();
  }

  /** Starts the wait for the next write, unless one waits already or writes run only at close. */
  private _schedule(): void {
    const interval = this.resolved().saveIntervalMs ?? VECTOR_FAISS_DEFAULT_SAVE_INTERVAL_MS;
    if (this._cancelFlush !== undefined || !(interval > 0) || this._dirty.size === 0) {
      return;
    }
    // On `backgroundWork` of `@leyyo/core`: a store that waits to write never keeps the process
    // alive (close writes the rest), and the write is deferred work the application's stop waits
    // for.
    this._cancelFlush = backgroundWork.retryLater('leyyo.vector.faiss.flush', interval, () => {
      this._cancelFlush = undefined;
      backgroundWork.defer(this._flush());
    });
  }

  /**
   * Writes the changed collections, after the writes that run; never rejects.
   * @returns The names of those that failed.
   */
  private _flush(): Promise<string[]> {
    const run = this._saving.then(async () => {
      const data = this._data;
      const folder = this._folderOf();
      if (data === undefined || folder === undefined) {
        return [];
      }
      const names = [...this._dirty].filter((n) => data.has(n));
      this._dirty.clear();
      const failed = await this._write(folder, data, names);
      // Tried again after the next interval, unless a change notes it first.
      for (const name of failed) {
        if (data.has(name)) {
          this._dirty.add(name);
        }
      }
      this._schedule();
      return failed;
    });
    // The writes log their own failures; this only keeps a mistake from rejecting the chain.
    const settled = run.catch((e: unknown) => {
      log.error('The collections of Faiss could not be written', BaseError.cast(e), {
        store: this.name,
      });
      return [];
    });
    this._saving = settled.then(() => undefined);
    return settled;
  }

  /**
   * Writes collections of `data` to their files, each beside its file and renamed over it, so a
   * crash never leaves half a file. One that fails is logged and never stops the others.
   * @returns The names of those that failed.
   */
  private async _write(
    folder: string,
    data: FaissData,
    names: readonly string[],
  ): Promise<string[]> {
    // The content is taken at once: a change while the files are written waits for the next one.
    const taken = names.flatMap((name): [string, CollectionFile][] => {
      const collection = data.get(name);
      return collection === undefined
        ? []
        : [[name, { shape: collection.shape, records: [...collection.records.values()] }]];
    });
    const results = await Promise.allSettled(
      taken.map(([name, saved]) =>
        this._replaceFile(join(folder, `${name}.json`), this._piecesOf(saved)),
      ),
    );
    const failed: string[] = [];
    results.forEach((result, index) => {
      const name = taken[index]?.[0] ?? '';
      if (result.status === 'rejected') {
        failed.push(name);
        log.error(
          'A collection of Faiss could not be written to its file',
          BaseError.cast(result.reason),
          {
            store: this.name,
            collection: name,
            file: join(folder, `${name}.json`),
          },
        );
      }
    });
    return failed;
  }

  /** Writes a file in pieces beside its place, then renames it over the old one. */
  private async _replaceFile(target: string, pieces: Iterable<string>): Promise<void> {
    const file = await open(`${target}.tmp`, 'w');
    try {
      for (const piece of pieces) {
        await file.write(piece);
      }
      // On the disk before the rename: a power cut never leaves an empty file in the old one's place.
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(`${target}.tmp`, target);
  }

  /**
   * The text of a collection file, in pieces: one JSON document, with every record on a line of its
   * own. A large collection is longer than the longest text Node.js holds (about 512 MB), so the
   * file is never made, nor read, as one.
   * @yields {string} the next piece of the text.
   */
  private *_piecesOf(saved: CollectionFile): Generator<string> {
    let piece = `{"shape":${JSON.stringify(saved.shape)},${RECORDS_START}`;
    let separator = '\n';
    for (const record of saved.records) {
      // Node.js ends a line at U+2028 and U+2029 too, which JSON leaves as they are.
      piece +=
        separator +
        JSON.stringify(record).replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029');
      separator = ',\n';
      if (piece.length >= PIECE_LENGTH) {
        yield piece;
        piece = '';
      }
    }
    yield `${piece}\n]}\n`;
  }

  /**
   * The content of a collection file, read line by line (or as one text, as an earlier version wrote
   * it); `undefined` when it is cut off, no JSON or not of that shape.
   */
  private async _readFile(path: string): Promise<CollectionFile | undefined> {
    const file = await open(path);
    try {
      let head: string | undefined;
      let isWhole = false;
      const records: unknown[] = [];
      for await (const line of file.readLines()) {
        if (head === undefined) {
          head = line;
          if (!head.endsWith(RECORDS_START)) {
            return this._parseFile(await readFile(path, 'utf8'));
          }
        } else if (line === ']}') {
          isWhole = true;
        } else {
          records.push(JSON.parse(line.endsWith(',') ? line.slice(0, -1) : line));
        }
      }
      if (head === undefined || !isWhole) {
        return undefined;
      }
      const { shape } = JSON.parse(`${head}]}`) as { shape: unknown };
      return this._checkedFile({ shape, records });
    } catch (e) {
      if (e instanceof SyntaxError) {
        return undefined;
      }
      throw e;
    } finally {
      await file.close();
    }
  }

  /** The content of a collection file in one text, `undefined` when it is no JSON or not of that shape. */
  private _parseFile(text: string): CollectionFile | undefined {
    try {
      return this._checkedFile(JSON.parse(text));
    } catch {
      return undefined;
    }
  }

  /**
   * The content when it has the shape of a collection file and every vector the collection's
   * dimension: one of another length would shift every vector after it in the index.
   */
  private _checkedFile(saved: unknown): CollectionFile | undefined {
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
    const { shape, records } = saved as CollectionFile;
    const isRecord = (r: Partial<VectorRecord> | null): boolean =>
      typeof r?.id === 'string' &&
      Array.isArray(r.vector) &&
      r.vector.length === shape.dimension &&
      r.vector.every((v) => typeof v === 'number');
    return records.every(isRecord) ? { shape, records } : undefined;
  }

  /**
   * Reads the markers of the folder.
   * @throws {VectorDatabaseError} when their file cannot be read: without the history, every
   * migration would run again.
   */
  private async _readMarkers(folder: string): Promise<void> {
    const path = join(folder, MARKERS_FILE);
    let text: string;
    try {
      text = await readFile(path, 'utf8');
    } catch (e) {
      if ((e as { code?: unknown }).code === 'ENOENT') {
        this._markers.clear();
        return;
      }
      throw e;
    }
    let saved: unknown;
    try {
      saved = JSON.parse(text);
    } catch {
      saved = undefined;
    }
    if (typeof saved !== 'object' || saved === null || Array.isArray(saved)) {
      throw new VectorDatabaseError({
        connection: this.name,
        driver: this.tech,
        op: 'connect',
        reason: 'broken-file',
        file: path,
      });
    }
    this._markers.clear();
    for (const [key, value] of Object.entries(saved)) {
      this._markers.set(key, String(value));
    }
  }

  protected override readMarker(_native: FaissData, key: string): Promise<string | undefined> {
    return Promise.resolve(this._markers.get(key));
  }

  /**
   * Compares and sets in the process, which no other one shares. With a folder the collections
   * changed so far are written first, then the markers; a marker that cannot be written is not set.
   */
  protected override async writeMarkerIf(
    _native: FaissData,
    key: string,
    expected: string | undefined,
    next: string | undefined,
  ): Promise<boolean> {
    if (this._markers.get(key) !== expected) {
      return false;
    }
    const set = (value: string | undefined): void => {
      if (value === undefined) {
        this._markers.delete(key);
      } else {
        this._markers.set(key, value);
      }
    };
    // Set at once, so a call at the same time sees it; taken back when it cannot be written.
    set(next);
    const folder = this._folderOf();
    if (folder === undefined) {
      return true;
    }
    try {
      const failed = await this._flush();
      if (failed.length > 0) {
        throw new VectorDatabaseError({
          connection: this.name,
          driver: this.tech,
          op: 'set-marker',
          reason: 'collections-not-written',
          collections: failed,
        });
      }
      const saving = this._saving.then(() =>
        this._replaceFile(join(folder, MARKERS_FILE), [
          JSON.stringify(Object.fromEntries(this._markers)),
        ]),
      );
      this._saving = saving.catch(() => undefined);
      await saving;
    } catch (e) {
      set(expected);
      throw e;
    }
    return true;
  }

  protected check(): Promise<void> {
    return Promise.resolve();
  }

  /** @throws {VectorDatabaseError} when the file of the collection could not be read at connect. */
  protected existsCollection(native: FaissData, collection: string): Promise<boolean> {
    this._refuseBroken(collection, 'has-collection');
    return Promise.resolve(native.has(collection));
  }

  protected makeCollection(
    native: FaissData,
    collection: string,
    shape: VectorCollectionShape,
  ): Promise<void> {
    native.set(collection, { shape, records: new Map(), ids: [], index: undefined });
    this._changed(collection);
    return Promise.resolve();
  }

  protected async removeCollection(native: FaissData, collection: string): Promise<void> {
    native.delete(collection);
    this._dirty.delete(collection);
    const folder = this._folderOf();
    if (folder !== undefined) {
      // A write that runs could put the file back after it is removed.
      await this._saving;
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
    this._changed(collection);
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
    this._changed(collection);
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

  /** @throws {VectorDatabaseError} when the file of the collection could not be read at connect. */
  private _refuseBroken(collection: string, op: string): void {
    if (this._broken.has(collection)) {
      throw new VectorDatabaseError({
        connection: this.name,
        driver: this.tech,
        op,
        collection,
        reason: 'broken-file',
      });
    }
  }

  /**
   * The collection of the name.
   * @throws {VectorQueryError} when it does not exist.
   */
  private _collectionOf(native: FaissData, collection: string, op: string): FaissCollection {
    this._refuseBroken(collection, op);
    const found = native.get(collection);
    if (found === undefined) {
      throw new VectorQueryError({
        connection: this.name,
        driver: this.tech,
        op,
        collection,
        reason: 'no-collection',
      });
    }
    return found;
  }

  /** The index of a collection, built again from its records after a change. */
  private _indexOf(target: FaissCollection): FlatIndex {
    if (target.index !== undefined) {
      return target.index;
    }
    const { metric, dimension } = target.shape;
    const { IndexFlatIP, IndexFlatL2 } = faissLibrary.module();
    const index = metric === 'euclidean' ? new IndexFlatL2(dimension) : new IndexFlatIP(dimension);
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
