import { container, DeveloperError, Token } from '@leyyo/core';
import { DocumentUnavailableError, documents } from '@leyyo/document';
import { couchbase, CouchbaseStore } from '@leyyo/document-couchbase';
import {
  VectorAuthenticationError,
  VectorDatabaseError,
  VectorQueryError,
  VectorQuotaError,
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

/** The cluster, bucket and scope of a Couchbase store; the `native` of `CouchbaseVectorStore`. */
export type CouchbaseVectorNative = CouchbaseStore['connected'];

/** Options a Couchbase vector setup collects, by setup method. */
export interface CouchbaseVectorSetupOptions extends VectorSetupOptions {
  readonly store?: string | Token<CouchbaseStore> | CouchbaseStore;
}

/** The setup of `CouchbaseVectorStore`: `.store(...)`, `.vector(...)`, `.attach()`; all optional. */
export class CouchbaseVectorSetup extends VectorSetup<
  CouchbaseVectorStore,
  CouchbaseVectorSetupOptions
> {
  /**
   * The store of `@leyyo/document-couchbase` it works on, by its name, a DI token or itself
   * (`prv.6.3`); `default` when left out.
   */
  store(store: string | Token<CouchbaseStore> | CouchbaseStore): this {
    return this.set('store', store);
  }
}

/** The metric names of SQL++'s `VECTOR_DISTANCE`. */
const METRICS: Readonly<Record<VectorMetric, string>> = {
  cosine: 'COSINE',
  euclidean: 'L2',
  dot: 'DOT',
};

const RANGES = { gt: '>', gte: '>=', lt: '<', lte: '<=' } as const;

/** The collection that keeps the dimension and the metric of every vector collection. */
const COLLECTIONS = 'leyyo_vector_collections';

const ERRORS: Readonly<Record<string, VectorErrorClass>> = {
  TimeoutError: VectorUnavailableError,
  AmbiguousTimeoutError: VectorUnavailableError,
  UnambiguousTimeoutError: VectorUnavailableError,
  RequestCanceledError: VectorUnavailableError,
  ServiceNotAvailableError: VectorUnavailableError,
  ConnectionClosedError: VectorUnavailableError,
  ClusterClosedError: VectorUnavailableError,
  TemporaryFailureError: VectorUnavailableError,
  AuthenticationFailureError: VectorAuthenticationError,
  RateLimitedError: VectorQuotaError,
  QuotaLimitedError: VectorQuotaError,
  ValueTooLargeError: VectorQuotaError,
  CollectionNotFoundError: VectorQueryError,
  ScopeNotFoundError: VectorQueryError,
  BucketNotFoundError: VectorQueryError,
  ParsingFailureError: VectorQueryError,
  PlanningFailureError: VectorQueryError,
  CompilationFailureError: VectorQueryError,
  IndexFailureError: VectorQueryError,
  IndexNotFoundError: VectorQueryError,
  InvalidArgumentError: VectorQueryError,
  FeatureNotAvailableError: VectorQueryError,
};

/** What a collection keeps in `leyyo_vector_collections`. */
interface CollectionMeta {
  readonly dimension: number;
  readonly metric: VectorMetric;
}

/** A document of a vector collection. */
interface VectorDocument {
  readonly embedding: number[];
  readonly metadata: VectorMetadata;
}

/** A row of a query. */
interface Row {
  readonly id: string;
  readonly metadata?: VectorMetadata;
  readonly embedding?: number[];
  readonly distance: number;
}

/** A name, quoted for SQL++: `` `docs` ``. */
function quote(name: string): string {
  return `\`${name.replaceAll('`', '``')}\``;
}

/**
 * Collections in Couchbase 8 with SQL++'s `VECTOR_DISTANCE`, over a store of
 * `@leyyo/document-couchbase`: `CouchbaseVectorStore.create('docs').store('main').attach()`. A
 * collection is a Couchbase collection of the store's scope, with a primary index; a record is
 * the document `{ embedding, metadata }` under its id, and `leyyo_vector_collections` keeps the
 * dimension and metric of every collection. Queries are exact (every document is compared, with
 * `request_plus` consistency); the vector indexes of Couchbase 8 are a later phase. The cluster
 * belongs to the store's own host: closing this store leaves it open.
 */
export class CouchbaseVectorStore extends VectorStore<CouchbaseVectorNative> {
  private readonly _store: string | Token<CouchbaseStore> | CouchbaseStore | undefined;
  private readonly _metas = new Map<string, CollectionMeta>();

  /** The setup of a Couchbase vector store. */
  static create(name?: string): CouchbaseVectorSetup {
    return new CouchbaseVectorSetup(name, (o, n) => new CouchbaseVectorStore(n, o), []);
  }

  protected constructor(name: string | undefined, options: Readonly<CouchbaseVectorSetupOptions>) {
    super('couchbase', name, options.vector?.timeoutMs);
    this._store = options.store;
  }

  /**
   * Resolves the store and opens it when it is not.
   * @throws {DeveloperError} `leyyo.document.not-found`,
   * `leyyo.vector.couchbase.not-a-couchbase-store` for a store of another driver.
   */
  protected async open(): Promise<CouchbaseVectorNative> {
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
    return store.connected;
  }

  protected shut(): Promise<void> {
    this._metas.clear();
    return Promise.resolve();
  }

  protected async check(native: CouchbaseVectorNative): Promise<void> {
    await native.cluster.ping();
  }

  protected async existsCollection(
    native: CouchbaseVectorNative,
    collection: string,
  ): Promise<boolean> {
    return (await this._findMeta(native, collection)) !== undefined;
  }

  protected async makeCollection(
    native: CouchbaseVectorNative,
    collection: string,
    shape: VectorCollectionShape,
  ): Promise<void> {
    await this._ensureCollection(native, COLLECTIONS);
    await this._ensureCollection(native, collection);
    await native.scope.query(`CREATE PRIMARY INDEX IF NOT EXISTS ON ${quote(collection)}`);
    const meta: CollectionMeta = { dimension: shape.dimension, metric: shape.metric };
    await native.scope.collection(COLLECTIONS).upsert(collection, meta);
    this._metas.set(collection, meta);
  }

  protected async removeCollection(
    native: CouchbaseVectorNative,
    collection: string,
  ): Promise<void> {
    this._metas.delete(collection);
    const scopeName = native.scope.name;
    try {
      await native.bucket.collections().dropCollection(collection, scopeName);
    } catch (e) {
      if (!(e instanceof couchbase.CollectionNotFoundError)) {
        throw e;
      }
    }
    await native.scope.collection(COLLECTIONS).remove(collection);
  }

  protected async upsertRecords(
    native: CouchbaseVectorNative,
    collection: string,
    records: readonly VectorRecord[],
  ): Promise<void> {
    const meta = await this._metaOf(native, collection, 'upsert');
    const wrong = records.find((r) => r.vector.length !== meta.dimension);
    if (wrong !== undefined) {
      throw this._queryError(collection, 'upsert', 'wrong-dimension');
    }
    const target = native.scope.collection(collection);
    await Promise.all(
      records.map((r) =>
        target.upsert(r.id, { embedding: [...r.vector], metadata: { ...r.metadata } }),
      ),
    );
  }

  protected async fetchRecords(
    native: CouchbaseVectorNative,
    collection: string,
    ids: readonly string[],
  ): Promise<VectorRecord[]> {
    await this._metaOf(native, collection, 'get');
    const target = native.scope.collection(collection);
    const found = await Promise.all(
      ids.map(async (id): Promise<VectorRecord | undefined> => {
        try {
          const { content } = (await target.get(id)) as { content: VectorDocument };
          return { id, vector: content.embedding, metadata: content.metadata };
        } catch (e) {
          if (e instanceof couchbase.DocumentNotFoundError) {
            return undefined;
          }
          throw e;
        }
      }),
    );
    return found.filter((r) => r !== undefined);
  }

  protected async deleteRecords(
    native: CouchbaseVectorNative,
    collection: string,
    ids: readonly string[],
  ): Promise<void> {
    await this._metaOf(native, collection, 'delete');
    const target = native.scope.collection(collection);
    await Promise.all(
      ids.map(async (id) => {
        try {
          await target.remove(id);
        } catch (e) {
          if (!(e instanceof couchbase.DocumentNotFoundError)) {
            throw e;
          }
        }
      }),
    );
  }

  protected async searchRecords(
    native: CouchbaseVectorNative,
    collection: string,
    search: VectorSearch,
  ): Promise<VectorMatch[]> {
    const meta = await this._metaOf(native, collection, 'query');
    if (search.vector.length !== meta.dimension) {
      throw this._queryError(collection, 'query', 'wrong-dimension');
    }
    const parameters: Record<string, unknown> = {
      vector: [...search.vector],
      limit: search.limit,
    };
    const where = search.filter.map((c, index) => this._conditionOf(c, index, parameters));
    const result = await native.scope.query<Row>(
      `SELECT META(d).id AS id, d.metadata, VECTOR_DISTANCE(d.embedding, $vector, "${METRICS[meta.metric]}") AS distance${
        search.includeVectors ? ', d.embedding' : ''
      } FROM ${quote(collection)} AS d${where.length === 0 ? '' : ` WHERE ${where.join(' AND ')}`} ORDER BY distance LIMIT $limit`,
      { parameters, scanConsistency: couchbase.QueryScanConsistency.RequestPlus },
    );
    return result.rows.map((r) => ({
      id: r.id,
      distance: r.distance,
      metadata: r.metadata ?? {},
      ...(search.includeVectors ? { vector: r.embedding ?? [] } : {}),
    }));
  }

  protected async countRecords(native: CouchbaseVectorNative, collection: string): Promise<number> {
    await this._metaOf(native, collection, 'count');
    const result = await native.scope.query<number>(
      `SELECT RAW COUNT(*) FROM ${quote(collection)}`,
      { scanConsistency: couchbase.QueryScanConsistency.RequestPlus },
    );
    return result.rows[0] ?? 0;
  }

  protected errorClassOf(e: unknown): VectorErrorClass | undefined {
    return e instanceof Error ? ERRORS[e.constructor.name] : undefined;
  }

  /** Creates a collection of the scope; nothing when it exists. */
  private async _ensureCollection(native: CouchbaseVectorNative, name: string): Promise<void> {
    try {
      await native.bucket.collections().createCollection(name, native.scope.name);
    } catch (e) {
      if (!(e instanceof couchbase.CollectionExistsError)) {
        throw e;
      }
    }
  }

  /** The dimension and metric of a collection, or `undefined` when it is not one. */
  private async _findMeta(
    native: CouchbaseVectorNative,
    collection: string,
  ): Promise<CollectionMeta | undefined> {
    const known = this._metas.get(collection);
    if (known !== undefined) {
      return known;
    }
    try {
      const { content } = (await native.scope.collection(COLLECTIONS).get(collection)) as {
        content: CollectionMeta;
      };
      this._metas.set(collection, content);
      return content;
    } catch (e) {
      if (
        e instanceof couchbase.DocumentNotFoundError ||
        e instanceof couchbase.CollectionNotFoundError
      ) {
        return undefined;
      }
      throw e;
    }
  }

  /**
   * The dimension and metric of a collection.
   * @throws {VectorQueryError} when it does not exist.
   */
  private async _metaOf(
    native: CouchbaseVectorNative,
    collection: string,
    op: string,
  ): Promise<CollectionMeta> {
    const meta = await this._findMeta(native, collection);
    if (meta === undefined) {
      throw this._queryError(collection, op, 'no-collection');
    }
    return meta;
  }

  private _queryError(collection: string, op: string, reason: string): VectorQueryError {
    return new VectorQueryError({ store: this.name, op, collection, reason });
  }

  /** One condition on the metadata in SQL++; its values go to `parameters`. */
  private _conditionOf(
    condition: VectorCondition,
    index: number,
    parameters: Record<string, unknown>,
  ): string {
    const { name, op, values } = condition;
    const field = `d.metadata.${quote(name)}`;
    const param = `$p${String(index)}`;
    parameters[`p${String(index)}`] = op === 'in' || op === 'not-in' ? [...values] : values[0];
    switch (op) {
      case 'eq':
        return `${field} = ${param}`;
      case 'not-eq':
        return `(${field} IS NOT VALUED OR ${field} != ${param})`;
      case 'in':
        return `${field} IN ${param}`;
      case 'not-in':
        return `(${field} IS NOT VALUED OR ${field} NOT IN ${param})`;
      case 'gt':
      case 'gte':
      case 'lt':
      case 'lte':
        return `(ISNUMBER(${field}) AND ${field} ${RANGES[op]} ${param})`;
    }
  }

  private _resolve(): CouchbaseStore {
    const given = this._store;
    const value: unknown =
      given === undefined || typeof given === 'string'
        ? documents.get(given)
        : given instanceof Token
          ? container.get(given)
          : given;
    if (!(value instanceof CouchbaseStore)) {
      throw new DeveloperError(
        'leyyo.vector.couchbase.not-a-couchbase-store',
        'Only a store of @leyyo/document-couchbase can carry the vector collections',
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
