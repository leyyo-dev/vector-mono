import { container, DeveloperError, Token } from '@leyyo/core';
import { DocumentUnavailableError, documents } from '@leyyo/document';
import { MongoStore, type mongodb } from '@leyyo/document-mongodb';
import {
  VectorAuthenticationError,
  VectorDatabaseError,
  VectorQueryError,
  VectorSetup,
  VectorStore,
  VectorUnavailableError,
  type VectorCollectionShape,
  type VectorCondition,
  type VectorErrorClass,
  type VectorMatch,
  type VectorMetadata,
  type VectorMetric,
  type VectorRecord,
  type VectorSearch,
  type VectorSetupOptions,
} from '@leyyo/vector';

/** The options of `.mongo(...)`. */
export interface MongoVectorOptions {
  /** How long creating a collection waits for its search index to be queryable; 60 s by default. */
  readonly indexWaitMs?: number;
}

/** Options a MongoDB vector setup collects, by setup method. */
export interface MongoVectorSetupOptions extends VectorSetupOptions {
  readonly store?: string | Token<MongoStore> | MongoStore;
  readonly mongo?: MongoVectorOptions;
}

/**
 * The setup of `MongoVectorStore`: `.store(...)`, `.mongo(...)`, `.vector(...)`, `.attach()`; all
 * optional.
 */
export class MongoVectorSetup extends VectorSetup<MongoVectorStore, MongoVectorSetupOptions> {
  /**
   * The store of `@leyyo/document-mongodb` it works on, by its name, a DI token or itself
   * (`prv.6.3`); `default` when left out.
   */
  store(store: string | Token<MongoStore> | MongoStore): this {
    return this.set('store', store);
  }

  /** How collections are made. */
  mongo(options: MongoVectorOptions): this {
    return this.set('mongo', options);
  }
}

/** The similarities of MongoDB's vector search. */
type MongoSimilarity = 'cosine' | 'euclidean' | 'dotProduct';

const SIMILARITIES: Readonly<Record<VectorMetric, MongoSimilarity>> = {
  cosine: 'cosine',
  euclidean: 'euclidean',
  dot: 'dotProduct',
};

const OPERATORS = {
  eq: '$eq',
  'not-eq': '$ne',
  gt: '$gt',
  gte: '$gte',
  lt: '$lt',
  lte: '$lte',
  in: '$in',
  'not-in': '$nin',
} as const;

/** The name of the vector search index of every collection. */
const INDEX = 'vector';

/** Error codes of MongoDB for refused credentials or rights. */
const AUTH_CODES = new Set([13, 18]);

/** What a collection's search index tells. */
interface IndexShape {
  readonly dimension: number;
  readonly similarity: MongoSimilarity;
}

/** A document of a collection. */
interface VectorDocument {
  readonly _id: string;
  readonly embedding?: number[];
  readonly metadata?: VectorMetadata;
  readonly score?: number;
}

/**
 * Collections in MongoDB with its vector search (Atlas, or MongoDB 8.2+ with `mongot`), over a
 * store of `@leyyo/document-mongodb`: `MongoVectorStore.create('docs').store('main').attach()`. A
 * record is the document `{ _id, embedding, metadata }`; the collection has the search index
 * `vector`, with the declared fields as filters, and creating it waits until it is queryable.
 * Search indexes catch up in the background: a written record may take a moment to show in
 * queries. The client belongs to the store's own host: closing this store leaves it open.
 */
export class MongoVectorStore extends VectorStore<mongodb.Db> {
  private readonly _store: string | Token<MongoStore> | MongoStore | undefined;
  private readonly _indexWaitMs: number;
  private readonly _shapes = new Map<string, IndexShape>();

  /** The setup of a MongoDB vector store. */
  static create(name?: string): MongoVectorSetup {
    return new MongoVectorSetup(name, (o, n) => new MongoVectorStore(n, o), []);
  }

  protected constructor(name: string | undefined, options: Readonly<MongoVectorSetupOptions>) {
    super('mongo', name, options.vector?.timeoutMs);
    this._store = options.store;
    this._indexWaitMs = options.mongo?.indexWaitMs ?? 60_000;
  }

  /**
   * Resolves the store and opens it when it is not.
   * @throws {DeveloperError} `leyyo.document.not-found`, `leyyo.vector.mongo.not-a-mongo-store`
   * for a store of another driver.
   */
  protected async open(): Promise<mongodb.Db> {
    const store = this._resolve();
    try {
      await store.connect();
    } catch (e) {
      if (e instanceof DeveloperError) {
        throw e;
      }
      const cls =
        e instanceof DocumentUnavailableError ? VectorUnavailableError : VectorDatabaseError;
      throw cls.from(e, { store: this.name, op: 'connect' });
    }
    return store.connected.db;
  }

  protected shut(): Promise<void> {
    this._shapes.clear();
    return Promise.resolve();
  }

  protected async check(native: mongodb.Db): Promise<void> {
    await native.command({ ping: 1 });
  }

  protected async existsCollection(native: mongodb.Db, collection: string): Promise<boolean> {
    const found = await native.listCollections({ name: collection }, { nameOnly: true }).toArray();
    return found.length > 0;
  }

  protected async makeCollection(
    native: mongodb.Db,
    collection: string,
    shape: VectorCollectionShape,
  ): Promise<void> {
    const target = await native.createCollection(collection);
    await target.createSearchIndex({
      name: INDEX,
      type: 'vectorSearch',
      definition: {
        fields: [
          {
            type: 'vector',
            path: 'embedding',
            numDimensions: shape.dimension,
            similarity: SIMILARITIES[shape.metric],
          },
          ...Object.keys(shape.fields).map((f) => ({ type: 'filter', path: `metadata.${f}` })),
        ],
      },
    });
    await this._waitQueryable(target, collection);
    this._shapes.set(collection, {
      dimension: shape.dimension,
      similarity: SIMILARITIES[shape.metric],
    });
  }

  protected async removeCollection(native: mongodb.Db, collection: string): Promise<void> {
    this._shapes.delete(collection);
    await native.collection(collection).drop();
  }

  protected async upsertRecords(
    native: mongodb.Db,
    collection: string,
    records: readonly VectorRecord[],
  ): Promise<void> {
    const shape = await this._indexShapeOf(native, collection, 'upsert');
    const wrong = records.find((r) => r.vector.length !== shape.dimension);
    if (wrong !== undefined) {
      throw this._queryError(collection, 'upsert', 'wrong-dimension');
    }
    await native.collection<VectorDocument>(collection).bulkWrite(
      records.map((r) => ({
        replaceOne: {
          filter: { _id: r.id },
          replacement: { embedding: [...r.vector], metadata: { ...r.metadata } },
          upsert: true,
        },
      })),
      { ordered: false },
    );
  }

  protected async fetchRecords(
    native: mongodb.Db,
    collection: string,
    ids: readonly string[],
  ): Promise<VectorRecord[]> {
    await this._indexShapeOf(native, collection, 'get');
    const found = await native
      .collection<VectorDocument>(collection)
      .find({ _id: { $in: [...ids] } })
      .toArray();
    return found.map((d) => ({
      id: d._id,
      vector: d.embedding ?? [],
      metadata: d.metadata ?? {},
    }));
  }

  protected async deleteRecords(
    native: mongodb.Db,
    collection: string,
    ids: readonly string[],
  ): Promise<void> {
    await this._indexShapeOf(native, collection, 'delete');
    await native.collection<VectorDocument>(collection).deleteMany({ _id: { $in: [...ids] } });
  }

  protected async searchRecords(
    native: mongodb.Db,
    collection: string,
    search: VectorSearch,
  ): Promise<VectorMatch[]> {
    const shape = await this._indexShapeOf(native, collection, 'query');
    if (search.vector.length !== shape.dimension) {
      throw this._queryError(collection, 'query', 'wrong-dimension');
    }
    const found = await native
      .collection<VectorDocument>(collection)
      .aggregate<VectorDocument>([
        {
          $vectorSearch: {
            index: INDEX,
            path: 'embedding',
            queryVector: [...search.vector],
            numCandidates: Math.min(Math.max(search.limit * 20, 100), 10_000),
            limit: search.limit,
            ...(search.filter.length === 0 ? {} : { filter: this._filterOf(search.filter) }),
          },
        },
        {
          $project: {
            metadata: 1,
            score: { $meta: 'vectorSearchScore' },
            ...(search.includeVectors ? { embedding: 1 } : {}),
          },
        },
      ])
      .toArray();
    return found.map((d) => ({
      id: d._id,
      distance: this._distanceOf(shape.similarity, d.score ?? 0),
      metadata: d.metadata ?? {},
      ...(search.includeVectors ? { vector: d.embedding ?? [] } : {}),
    }));
  }

  protected async countRecords(native: mongodb.Db, collection: string): Promise<number> {
    await this._indexShapeOf(native, collection, 'count');
    return native.collection(collection).countDocuments();
  }

  protected errorClassOf(e: unknown): VectorErrorClass | undefined {
    if (!(e instanceof Error)) {
      return undefined;
    }
    if (
      e.name.startsWith('MongoNetwork') ||
      e.name === 'MongoServerSelectionError' ||
      e.name === 'MongoTopologyClosedError' ||
      e.name === 'MongoNotConnectedError' ||
      e.name.startsWith('PoolCleared')
    ) {
      return VectorUnavailableError;
    }
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'number' && AUTH_CODES.has(code)) {
      return VectorAuthenticationError;
    }
    return e.name === 'MongoServerError' || e.name === 'MongoInvalidArgumentError'
      ? VectorQueryError
      : undefined;
  }

  /**
   * The dimension and similarity of a collection, from its search index.
   * @throws {VectorQueryError} when the collection or its index is missing.
   */
  private async _indexShapeOf(
    native: mongodb.Db,
    collection: string,
    op: string,
  ): Promise<IndexShape> {
    const known = this._shapes.get(collection);
    if (known !== undefined) {
      return known;
    }
    if (!(await this.existsCollection(native, collection))) {
      throw this._queryError(collection, op, 'no-collection');
    }
    const indexes: mongodb.Document[] = await native
      .collection(collection)
      .listSearchIndexes(INDEX)
      .toArray();
    const fields = (indexes[0]?.['latestDefinition'] as { fields?: mongodb.Document[] } | undefined)
      ?.fields;
    const vector = fields?.find((f) => f['type'] === 'vector');
    if (vector === undefined) {
      throw this._queryError(collection, op, 'no-index');
    }
    const shape: IndexShape = {
      dimension: Number(vector['numDimensions']),
      similarity: vector['similarity'] as MongoSimilarity,
    };
    this._shapes.set(collection, shape);
    return shape;
  }

  /**
   * Waits until the search index of a new collection answers queries.
   * @throws {VectorUnavailableError} when it does not in time.
   */
  private async _waitQueryable(target: mongodb.Collection, collection: string): Promise<void> {
    const until = Date.now() + this._indexWaitMs;
    while (Date.now() < until) {
      const [index]: mongodb.Document[] = await target.listSearchIndexes(INDEX).toArray();
      if (index?.['queryable'] === true) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new VectorUnavailableError({
      store: this.name,
      op: 'create-collection',
      collection,
      reason: 'index-not-ready',
    });
  }

  private _queryError(collection: string, op: string, reason: string): VectorQueryError {
    return new VectorQueryError({ store: this.name, op, collection, reason });
  }

  /** The conditions on the metadata, in MongoDB's form. */
  private _filterOf(filter: readonly VectorCondition[]): mongodb.Document {
    const parts = filter.map(({ name, op, values }) => ({
      [`metadata.${name}`]: {
        [OPERATORS[op]]: op === 'in' || op === 'not-in' ? [...values] : values[0],
      },
    }));
    return parts.length === 1 ? (parts[0] ?? {}) : { $and: parts };
  }

  /**
   * The distance of a score: MongoDB scales every similarity into `[0, 1]`, the euclidean one as
   * `1 / (1 + squared L2)`.
   */
  private _distanceOf(similarity: MongoSimilarity, score: number): number {
    switch (similarity) {
      case 'cosine':
        return 2 - 2 * score;
      case 'euclidean':
        return score === 0 ? Number.POSITIVE_INFINITY : Math.sqrt(Math.max(1 / score - 1, 0));
      case 'dotProduct':
        return 1 - 2 * score;
    }
  }

  private _resolve(): MongoStore {
    const given = this._store;
    const value: unknown =
      given === undefined || typeof given === 'string'
        ? documents.get(given)
        : given instanceof Token
          ? container.get(given)
          : given;
    if (!(value instanceof MongoStore)) {
      throw new DeveloperError(
        'leyyo.vector.mongo.not-a-mongo-store',
        'Only a store of @leyyo/document-mongodb can carry the vector collections',
        {
          store: this.name,
          ...(typeof given === 'string' ? { given } : {}),
          ...(given instanceof Token ? { token: given.toString() } : {}),
        },
      );
    }
    return value;
  }
}
