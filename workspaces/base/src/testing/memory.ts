import type { HookSet } from '@leyyo/core';
import { VectorQueryError } from '../vector-query.error.ts';
import type { VectorErrorClass } from '../base.ts';
import type { VectorHook } from '../hooks.ts';
import { VectorSetup } from '../setup.ts';
import {
  VectorBase,
  type VectorCollectionShape,
  type VectorCondition,
  type VectorMatch,
  type VectorMetadata,
  type VectorOptions,
  type VectorRecord,
  type VectorScalar,
  type VectorSearch,
  type VectorSettings,
} from '../base.ts';

/** A collection of the memory store: its shape and its records by id. */
export interface MemoryVectorCollection {
  /** How the collection was made. */
  readonly shape: VectorCollectionShape;
  /** The records, by id. */
  readonly records: Map<string, VectorRecord>;
}

/** The collections of a memory store, by name; the `native` of `VectorMemory`. */
export type MemoryVectorData = Map<string, MemoryVectorCollection>;

/** The options of a memory store: only how long a call may take. */
export type VectorMemoryOptions = VectorOptions;

/** The setup of `VectorMemory`: `.configure(...)` with its options, `.attach()`. */
export class VectorMemorySetup extends VectorSetup<VectorMemory, VectorMemoryOptions> {}

/**
 * A vector store in the process, for tests and small sets: `VectorMemory.create().configure({})
 * .attach()`. It has no config. It searches every record (exact, no index) and is as strict as the strictest store:
 * a vector of another dimension and a filter on a field the collection did not declare, or with a
 * value of another type, are `VectorQueryError`. Its records are gone when it closes.
 */
export class VectorMemory extends VectorBase<MemoryVectorData> {
  /** Opens at start unless `eager: false` (or `VECTOR_EAGER`) says otherwise. */
  static override defaultEager = true;

  /** Keeps its markers in the process, like its records. */
  protected override readonly keepsMarkersInProcess: boolean = true;
  /** The setup of a memory store. */
  static create(name?: string): VectorMemorySetup {
    return new VectorMemorySetup(
      name,
      (settings, n, _library, hooks) => new VectorMemory(n, settings, hooks),
      undefined,
    );
  }

  protected constructor(
    name: string,
    settings: VectorSettings<VectorMemoryOptions, VectorMemoryOptions>,
    hooks?: HookSet<VectorHook>,
  ) {
    super('memory', name, settings, undefined, hooks);
  }

  protected open(): Promise<MemoryVectorData> {
    return Promise.resolve(new Map<string, MemoryVectorCollection>());
  }

  protected shut(native: MemoryVectorData): Promise<void> {
    native.clear();
    return Promise.resolve();
  }

  protected check(): Promise<void> {
    return Promise.resolve();
  }

  protected existsCollection(native: MemoryVectorData, collection: string): Promise<boolean> {
    return Promise.resolve(native.has(collection));
  }

  protected makeCollection(
    native: MemoryVectorData,
    collection: string,
    shape: VectorCollectionShape,
  ): Promise<void> {
    native.set(collection, { shape, records: new Map() });
    return Promise.resolve();
  }

  protected removeCollection(native: MemoryVectorData, collection: string): Promise<void> {
    native.delete(collection);
    return Promise.resolve();
  }

  protected upsertRecords(
    native: MemoryVectorData,
    collection: string,
    records: readonly VectorRecord[],
  ): Promise<void> {
    const { shape, records: stored } = this._collectionOf(native, collection, 'upsert');
    const wrong = records.find((r) => r.vector.length !== shape.dimension);
    if (wrong !== undefined) {
      return Promise.reject(
        this.queryError(collection, 'upsert', 'wrong-dimension', {
          dimension: wrong.vector.length,
        }),
      );
    }
    for (const record of records) {
      stored.set(record.id, {
        id: record.id,
        vector: [...record.vector],
        metadata: { ...record.metadata },
      });
    }
    return Promise.resolve();
  }

  protected fetchRecords(
    native: MemoryVectorData,
    collection: string,
    ids: readonly string[],
  ): Promise<VectorRecord[]> {
    const { records } = this._collectionOf(native, collection, 'get');
    return Promise.resolve(ids.flatMap((i) => records.get(i) ?? []));
  }

  protected deleteRecords(
    native: MemoryVectorData,
    collection: string,
    ids: readonly string[],
  ): Promise<void> {
    const { records } = this._collectionOf(native, collection, 'delete');
    for (const id of ids) {
      records.delete(id);
    }
    return Promise.resolve();
  }

  protected searchRecords(
    native: MemoryVectorData,
    collection: string,
    search: VectorSearch,
  ): Promise<VectorMatch[]> {
    const { shape, records } = this._collectionOf(native, collection, 'query');
    if (search.vector.length !== shape.dimension) {
      return Promise.reject(
        this.queryError(collection, 'query', 'wrong-dimension', {
          dimension: search.vector.length,
        }),
      );
    }
    for (const condition of search.filter) {
      const type = shape.fields[condition.name];
      if (type === undefined || condition.values.some((v) => typeof v !== type)) {
        return Promise.reject(
          new VectorQueryError({
            connection: this.name,
            driver: this.tech,
            op: 'query',
            collection,
            field: condition.name,
            reason: type === undefined ? 'undeclared-field' : 'wrong-type',
          }),
        );
      }
    }
    const matches = [...records.values()]
      .filter((r) => search.filter.every((c) => this._matches(r.metadata ?? {}, c)))
      .map((r): VectorMatch => ({
        id: r.id,
        distance: this._distanceOf(shape, search.vector, r.vector),
        metadata: r.metadata ?? {},
        ...(search.includeVectors ? { vector: r.vector } : {}),
      }));
    return Promise.resolve(matches);
  }

  protected countRecords(native: MemoryVectorData, collection: string): Promise<number> {
    return Promise.resolve(this._collectionOf(native, collection, 'count').records.size);
  }

  protected errorClassOf(): VectorErrorClass | undefined {
    return undefined;
  }

  /**
   * The collection of the name.
   * @throws {VectorQueryError} when it does not exist.
   */
  private _collectionOf(
    native: MemoryVectorData,
    collection: string,
    op: string,
  ): MemoryVectorCollection {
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

  /** Whether metadata meets one condition; a record without the field meets only the negations. */
  private _matches(metadata: VectorMetadata, condition: VectorCondition): boolean {
    const value: VectorScalar | undefined = metadata[condition.name];
    const [first] = condition.values;
    switch (condition.op) {
      case 'eq':
        return value === first;
      case 'not-eq':
        return value !== first;
      case 'gt':
        return typeof value === 'number' && value > Number(first);
      case 'gte':
        return typeof value === 'number' && value >= Number(first);
      case 'lt':
        return typeof value === 'number' && value < Number(first);
      case 'lte':
        return typeof value === 'number' && value <= Number(first);
      case 'in':
        return value !== undefined && condition.values.includes(value);
      case 'not-in':
        return value === undefined || !condition.values.includes(value);
    }
  }

  /** The distance of two vectors in the form of the collection's metric. */
  private _distanceOf(
    shape: VectorCollectionShape,
    a: readonly number[],
    b: readonly number[],
  ): number {
    let dot = 0;
    let normA = 0;
    let normB = 0;
    let squares = 0;
    a.forEach((x, index) => {
      const y = b[index] ?? 0;
      dot += x * y;
      normA += x * x;
      normB += y * y;
      squares += (x - y) ** 2;
    });
    switch (shape.metric) {
      case 'cosine':
        return normA === 0 || normB === 0 ? 1 : 1 - dot / Math.sqrt(normA * normB);
      case 'euclidean':
        return Math.sqrt(squares);
      case 'dot':
        return -dot;
    }
  }
}
