import { DeveloperError, type HookSet } from '@leyyo/core';
import { DocumentUnavailableError, documents } from '@leyyo/document';
import {
  DocumentMongodb,
  type DocumentMongodbOptions,
  type DocumentMongodbSetup,
} from '@leyyo/document-mongodb';
import type { mongodb } from '@leyyo/document-mongodb/sdk';
import {
  VectorAuthenticationError,
  VectorBase,
  type VectorCollectionShape,
  type VectorCondition,
  VectorDatabaseError,
  type VectorErrorClass,
  type VectorHook,
  type VectorMatch,
  type VectorMetadata,
  type VectorMetric,
  VectorQueryError,
  type VectorRecord,
  type VectorSearch,
  type VectorSettings,
  VectorSetup,
  VectorTimeoutError,
  VectorUnavailableError,
} from '@leyyo/vector';
import { VectorMongoConfig, type VectorMongoOptions } from './config/mongo.config.ts';

/** The library's own options of `.native(...)`: those of the MongoDB client. */
export type VectorMongoNative = Parameters<DocumentMongodbSetup['native']>[0];

/**
 * The setup of `VectorMongo`: `.configure(...)`, `.native(...)` with the options of the MongoDB
 * client for a store of its own, `.attach()`.
 */
export class VectorMongoSetup extends VectorSetup<
  VectorMongo,
  VectorMongoOptions,
  VectorMongoOptions,
  VectorMongoNative
> {}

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

/** The collection of the markers, beside the vector collections in the database. */
const MARKERS = 'leyyo_vector_markers';

/** The error code of MongoDB for a duplicate key. */
const DUPLICATE_KEY = 11000;

/** A document of the markers. */
interface StoredMarker {
  readonly _id: string;
  readonly value: string;
}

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
 * store of `@leyyo/document-mongodb`: `VectorMongo.create().configure(VECTOR_MONGO_CONFIG).attach()`
 * reads `VECTOR_MONGO_*`, `.configure({ url, database })` takes the options. At bootstrap it shares
 * an attached `DocumentMongodb` with the same parameters (and no `.native(...)`), or opens one of
 * its own, which it closes with itself. A record is the document `{ _id, embedding, metadata }`;
 * the collection has the search index `vector`, with the declared fields as filters, and creating
 * it waits until it is queryable. Search indexes catch up in the background: a written record may
 * take a moment to show in queries.
 */
export class VectorMongo extends VectorBase<mongodb.Db, VectorMongoOptions> {
  private readonly _library: VectorMongoNative | undefined;
  private readonly _shapes = new Map<string, IndexShape>();
  /**
   * The store of `@leyyo/document-mongodb` behind each client it opened, its own or a shared one. A client that opened after
   * the timeout of connect stays here until `shut` closes it, so it never takes the live one's place.
   */
  private readonly _opened = new Map<
    mongodb.Db,
    { readonly store: DocumentMongodb; readonly isOwned: boolean }
  >();

  /** The setup of a MongoDB vector store. */
  static create(name?: string): VectorMongoSetup {
    return new VectorMongoSetup(
      name,
      (settings, n, library, hooks) => new VectorMongo(n, settings, library, hooks),
      VectorMongoConfig,
    );
  }

  protected constructor(
    name: string,
    settings: VectorSettings<VectorMongoOptions, VectorMongoOptions>,
    library: VectorMongoNative | undefined,
    hooks?: HookSet<VectorHook>,
  ) {
    super('mongo', name, settings, library, hooks);
    this._library = library;
  }

  /** The store of `@leyyo/document-mongodb` it works on, its own or a shared one, once it is open. */
  get store(): DocumentMongodb | undefined {
    return this.isConnected ? this._opened.get(this.native)?.store : undefined;
  }

  /**
   * Shares an attached MongoDB store with the same parameters, or opens one of its own.
   * @throws {DeveloperError} `leyyo.vector.ambiguous-share` when several attached stores match.
   */
  protected async open(): Promise<mongodb.Db> {
    const setup = DocumentMongodb.create(this.name).configure(this._serverOf());
    const own = (this._library === undefined ? setup : setup.native(this._library)).$leyyo.build();
    const attached = documents
      .list()
      .filter((d): d is DocumentMongodb => d instanceof DocumentMongodb);
    const shared = this.shareOf(own, attached, 'document');
    const store = shared ?? own;
    try {
      // A shared store may not be open yet when this store starts first; opening it again is
      // nothing, and its own host closes it.
      await store.connect();
    } catch (e) {
      if (e instanceof DeveloperError) {
        throw e;
      }
      const cls =
        e instanceof DocumentUnavailableError ? VectorUnavailableError : VectorDatabaseError;
      throw cls.from(e, { connection: this.name, driver: this.tech, op: 'connect' });
    }
    const db = store.connected.db;
    this._opened.set(db, { store, isOwned: shared === undefined });
    return db;
  }

  protected async shut(native: mongodb.Db): Promise<void> {
    // A late client of a shared store is the live one's client too: it stays open.
    if (this.isConnected && this.native === native) {
      return;
    }
    const opened = this._opened.get(native);
    this._opened.delete(native);
    if (!this.isConnected) {
      this._shapes.clear();
    }
    if (opened?.isOwned === true) {
      await opened.store.close();
    }
  }

  protected async check(native: mongodb.Db): Promise<void> {
    await native.command({ ping: 1 });
  }

  protected async existsCollection(native: mongodb.Db, collection: string): Promise<boolean> {
    // A collection with the store's own index: the database may hold collections of the application,
    // which a vector collection of the same name must never drop.
    return (
      (await this._hasName(native, collection)) &&
      (await this._readShape(native, collection)) !== undefined
    );
  }

  /** Whether the database has a collection of the name, whoever made it. */
  private async _hasName(native: mongodb.Db, collection: string): Promise<boolean> {
    const found = await native.listCollections({ name: collection }, { nameOnly: true }).toArray();
    return found.length > 0;
  }

  /** The dimension and similarity from the collection's search index; `undefined` without one. */
  private async _readShape(
    native: mongodb.Db,
    collection: string,
  ): Promise<IndexShape | undefined> {
    const indexes: mongodb.Document[] = await native
      .collection(collection)
      .listSearchIndexes(INDEX)
      .toArray();
    const fields = (indexes[0]?.['latestDefinition'] as { fields?: mongodb.Document[] } | undefined)
      ?.fields;
    const vector = fields?.find((f) => f['type'] === 'vector' && f['path'] === 'embedding');
    return vector === undefined
      ? undefined
      : {
          dimension: Number(vector['numDimensions']),
          similarity: vector['similarity'] as MongoSimilarity,
        };
  }

  protected async makeCollection(
    native: mongodb.Db,
    collection: string,
    shape: VectorCollectionShape,
  ): Promise<void> {
    let target = native.collection(collection);
    if (await this._hasName(native, collection)) {
      // Without the store's index. An empty one is what a create that broke off leaves, so it gets
      // its index; one with documents is the application's and is never taken over.
      if ((await target.findOne({}, { projection: { _id: 1 }, ...this._serverLimit() })) !== null) {
        throw this.queryError(collection, 'create-collection', 'not-a-collection');
      }
    } else {
      target = await native.createCollection(collection);
    }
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
      throw this.queryError(collection, 'upsert', 'wrong-dimension');
    }
    await native.collection<VectorDocument>(collection).bulkWrite(
      records.map((r) => ({
        replaceOne: {
          filter: { _id: r.id },
          replacement: { embedding: [...r.vector], metadata: { ...r.metadata } },
          upsert: true,
        },
      })),
      { ordered: false, ...this._serverLimit() },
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
      .find({ _id: { $in: [...ids] } }, this._serverLimit())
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
    await native
      .collection<VectorDocument>(collection)
      .deleteMany({ _id: { $in: [...ids] } }, this._serverLimit());
  }

  protected async searchRecords(
    native: mongodb.Db,
    collection: string,
    search: VectorSearch,
  ): Promise<VectorMatch[]> {
    const shape = await this._indexShapeOf(native, collection, 'query');
    if (search.vector.length !== shape.dimension) {
      throw this.queryError(collection, 'query', 'wrong-dimension');
    }
    const found = await native
      .collection<VectorDocument>(collection)
      .aggregate<VectorDocument>(
        [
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
        ],
        this._serverLimit(),
      )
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
    return native.collection(collection).countDocuments({}, this._serverLimit());
  }

  /** Reads the marker by its `_id` from its collection, never through a vector search index. */
  protected override async readMarker(
    native: mongodb.Db,
    key: string,
  ): Promise<string | undefined> {
    const found = await native
      .collection<StoredMarker>(MARKERS)
      .findOne({ _id: key }, this._serverLimit());
    return found?.value;
  }

  /**
   * Writes a marker in one operation of a single document, which MongoDB applies atomically: a
   * create is `insertOne`, where the unique `_id` lets only one of the takers in (the others get a
   * duplicate key, `false`); a change or a removal filters on `_id` and the value expected, so it
   * matches only while the document still holds it, and its count says whether it was written. The
   * collection is made by the first insert; MongoDB makes it once when several race.
   */
  protected override async writeMarkerIf(
    native: mongodb.Db,
    key: string,
    expected: string | undefined,
    next: string | undefined,
  ): Promise<boolean> {
    const target = native.collection<StoredMarker>(MARKERS);
    if (expected === undefined) {
      if (next === undefined) {
        return (
          (await target.countDocuments({ _id: key }, { limit: 1, ...this._serverLimit() })) === 0
        );
      }
      try {
        await target.insertOne({ _id: key, value: next });
        return true;
      } catch (e) {
        if ((e as { code?: unknown } | undefined)?.code === DUPLICATE_KEY) {
          return false;
        }
        throw e;
      }
    }
    if (next === undefined) {
      const { deletedCount } = await target.deleteOne({ _id: key, value: expected });
      return deletedCount === 1;
    }
    const { matchedCount } = await target.updateOne(
      { _id: key, value: expected },
      { $set: { value: next } },
    );
    return matchedCount === 1;
  }

  /**
   * The limit of the call as the server's own (`maxTimeMS`), so MongoDB stops the work when the
   * call gives up instead of running it to its end; nothing when `timeoutMs` is `0`.
   */
  private _serverLimit(): { maxTimeMS?: number } {
    const timeoutMs = this.callTimeoutMs;
    return timeoutMs === undefined ? {} : { maxTimeMS: timeoutMs };
  }

  protected errorClassOf(e: unknown): VectorErrorClass | undefined {
    if (!(e instanceof Error)) {
      return undefined;
    }
    if (e.name === 'MongoNetworkTimeoutError' || e.name === 'MongoOperationTimeoutError') {
      return VectorTimeoutError;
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
    // MaxTimeMSExpired: the operation outlived its `maxTimeMS`.
    if (code === 50) {
      return VectorTimeoutError;
    }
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
    if (!(await this._hasName(native, collection))) {
      throw this.queryError(collection, op, 'no-collection');
    }
    const shape = await this._readShape(native, collection);
    if (shape === undefined) {
      throw this.queryError(collection, op, 'no-index');
    }
    this._shapes.set(collection, shape);
    return shape;
  }

  /**
   * Waits until the search index of a new collection answers queries.
   * @throws {VectorTimeoutError} when it does not in time.
   */
  private async _waitQueryable(target: mongodb.Collection, collection: string): Promise<void> {
    const until = Date.now() + (this.resolved().indexWaitMs ?? 60_000);
    while (Date.now() < until) {
      const [index]: mongodb.Document[] = await target.listSearchIndexes(INDEX).toArray();
      if (index?.['queryable'] === true) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new VectorTimeoutError({
      connection: this.name,
      driver: this.tech,
      op: 'create-collection',
      collection,
      reason: 'index-not-ready',
    });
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

  /** The connection parameters of the options: those of `@leyyo/document-mongodb` (`dsr.5.5`). */
  private _serverOf(): DocumentMongodbOptions {
    const o = this.resolved();
    return {
      url: o.url,
      database: o.database,
      username: o.username,
      password: o.password,
      scanLimit: o.scanLimit,
    };
  }
}
