import { DeveloperError, type HookSet } from '@leyyo/core';
import { DocumentUnavailableError, documents } from '@leyyo/document';
import {
  DocumentCouchbase,
  type DocumentCouchbaseNative,
  type DocumentCouchbaseOptions,
} from '@leyyo/document-couchbase';
import { couchbase } from '@leyyo/document-couchbase/sdk';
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
  VectorQuotaError,
  type VectorRecord,
  type VectorSearch,
  type VectorSettings,
  VectorSetup,
  VectorTimeoutError,
  VectorUnavailableError,
} from '@leyyo/vector';
import { VectorCouchbaseConfig, type VectorCouchbaseOptions } from './config/couchbase.config.ts';

/** The cluster, bucket and scope of a Couchbase store; the `native` of `VectorCouchbase`. */
export type VectorCouchbaseConnection = DocumentCouchbase['connected'];

/**
 * The library's own options of `.native(...)`: the SDK's connect options and the durability of
 * transactions, as `@leyyo/document-couchbase` takes them.
 */
export type VectorCouchbaseNative = DocumentCouchbaseNative;

/**
 * The setup of `VectorCouchbase`: `.configure(...)`, `.native(...)` with the SDK's connect options
 * for a store of its own, `.attach()`.
 */
export class VectorCouchbaseSetup extends VectorSetup<
  VectorCouchbase,
  VectorCouchbaseOptions,
  VectorCouchbaseOptions,
  VectorCouchbaseNative
> {}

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
  TimeoutError: VectorTimeoutError,
  AmbiguousTimeoutError: VectorTimeoutError,
  UnambiguousTimeoutError: VectorTimeoutError,
  RequestCanceledError: VectorUnavailableError,
  ServiceNotAvailableError: VectorUnavailableError,
  ConnectionClosedError: VectorUnavailableError,
  ClusterClosedError: VectorUnavailableError,
  AuthenticationFailureError: VectorAuthenticationError,
  RateLimitedError: VectorQuotaError,
  QuotaLimitedError: VectorQuotaError,
  // The server is busy for now (KV tmpfail): a throttle, never a sign the cluster is down.
  TemporaryFailureError: VectorQuotaError,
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

/** How often, and how far apart, a call on a new collection is tried until the services know it. */
const READY_TRIES = 40;
const READY_WAIT_MS = 250;

/** The errors of the SDK while a new collection is not known yet. */
const NOT_READY = [
  couchbase.CollectionNotFoundError,
  couchbase.BucketNotFoundError,
  couchbase.IndexFailureError,
  couchbase.UnambiguousTimeoutError,
];

/** The collection of the markers in the store's scope, beside the vector collections. */
const MARKERS = 'leyyo_vector_markers';

/** A document of the markers. */
interface StoredMarker {
  readonly value: string;
}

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
 * `@leyyo/document-couchbase`: `VectorCouchbase.create().configure(VECTOR_COUCHBASE_CONFIG).attach()`
 * reads `VECTOR_COUCHBASE_*`, `.configure({ url, username, password, bucket })` takes the options.
 * At bootstrap it shares an attached `DocumentCouchbase` with the same parameters (and no
 * `.native(...)`), or opens one of its own, which it closes with itself. A collection is a
 * Couchbase collection of the store's scope, with a primary index; a record is the document
 * `{ embedding, metadata }` under its id, and `leyyo_vector_collections` keeps the dimension and
 * metric of every collection. Queries are exact (every document is compared, with `request_plus`
 * consistency); the vector indexes of Couchbase 8 are a later phase.
 */
export class VectorCouchbase extends VectorBase<VectorCouchbaseConnection, VectorCouchbaseOptions> {
  private readonly _library: VectorCouchbaseNative | undefined;
  private readonly _metas = new Map<string, CollectionMeta>();
  /**
   * The store of `@leyyo/document-couchbase` behind each client it opened, its own or a shared one. A client that opened after
   * the timeout of connect stays here until `shut` closes it, so it never takes the live one's place.
   */
  private readonly _opened = new Map<
    VectorCouchbaseConnection,
    { readonly store: DocumentCouchbase; readonly isOwned: boolean }
  >();

  /** The setup of a Couchbase vector store. */
  static create(name?: string): VectorCouchbaseSetup {
    return new VectorCouchbaseSetup(
      name,
      (settings, n, library, hooks) => new VectorCouchbase(n, settings, library, hooks),
      VectorCouchbaseConfig,
    );
  }

  protected constructor(
    name: string,
    settings: VectorSettings<VectorCouchbaseOptions, VectorCouchbaseOptions>,
    library: VectorCouchbaseNative | undefined,
    hooks?: HookSet<VectorHook>,
  ) {
    super('couchbase', name, settings, library, hooks);
    this._library = library;
  }

  /** The store of `@leyyo/document-couchbase` it works on, its own or a shared one, once it is open. */
  get store(): DocumentCouchbase | undefined {
    return this.isConnected ? this._opened.get(this.native)?.store : undefined;
  }

  /**
   * Shares an attached Couchbase store with the same parameters, or opens one of its own, and
   * creates `leyyo_vector_collections` when it is missing.
   * @throws {DeveloperError} `leyyo.vector.ambiguous-share` when several attached stores match.
   */
  protected async open(): Promise<VectorCouchbaseConnection> {
    const setup = DocumentCouchbase.create(this.name).configure(this._serverOf());
    const own = (this._library === undefined ? setup : setup.native(this._library)).$leyyo.build();
    const attached = documents
      .list()
      .filter((d): d is DocumentCouchbase => d instanceof DocumentCouchbase);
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
    try {
      // A read of a missing collection waits for the SDK's timeout, so the collection of the metas
      // is made at once, like the table of `@leyyo/vector-sqlite`.
      await this._ensureCollection(store.connected, COLLECTIONS);
    } catch (e) {
      if (shared === undefined) {
        await own.close();
      }
      throw e;
    }
    this._opened.set(store.connected, { store, isOwned: shared === undefined });
    return store.connected;
  }

  protected async shut(native: VectorCouchbaseConnection): Promise<void> {
    // A late client of a shared store is the live one's client too: it stays open.
    if (this.isConnected && this.native === native) {
      return;
    }
    const opened = this._opened.get(native);
    this._opened.delete(native);
    if (!this.isConnected) {
      this._metas.clear();
    }
    if (opened?.isOwned === true) {
      await opened.store.close();
    }
  }

  protected async check(native: VectorCouchbaseConnection): Promise<void> {
    await native.cluster.ping();
  }

  protected async existsCollection(
    native: VectorCouchbaseConnection,
    collection: string,
  ): Promise<boolean> {
    return (await this._findMeta(native, collection)) !== undefined;
  }

  protected async makeCollection(
    native: VectorCouchbaseConnection,
    collection: string,
    shape: VectorCollectionShape,
  ): Promise<void> {
    await this._ensureCollection(native, COLLECTIONS);
    const metas = native.scope.collection(COLLECTIONS);
    // The list says whose a collection is: one of the application is never taken over, so the entry
    // is written before the collection is made. The collection is looked up first: one that another
    // process makes meanwhile has its entry already.
    if (await this._hasName(native, collection)) {
      const { exists } = await metas.exists(collection);
      if (!exists) {
        throw this.queryError(collection, 'create-collection', 'not-a-collection');
      }
    }
    const meta: CollectionMeta = { dimension: shape.dimension, metric: shape.metric };
    try {
      await metas.insert(collection, { ...meta, isMaking: true });
    } catch (e) {
      if (!(e instanceof couchbase.DocumentExistsError)) {
        throw e;
      }
    }
    await this._ensureCollection(native, collection);
    await this._untilReady(() =>
      native.scope.query(`CREATE PRIMARY INDEX IF NOT EXISTS ON ${quote(collection)}`),
    );
    await metas.upsert(collection, meta);
    this._metas.set(collection, meta);
  }

  protected async removeCollection(
    native: VectorCouchbaseConnection,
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
    native: VectorCouchbaseConnection,
    collection: string,
    records: readonly VectorRecord[],
  ): Promise<void> {
    const meta = await this._metaOf(native, collection, 'upsert');
    const wrong = records.find((r) => r.vector.length !== meta.dimension);
    if (wrong !== undefined) {
      throw this.queryError(collection, 'upsert', 'wrong-dimension');
    }
    const target = native.scope.collection(collection);
    await Promise.all(
      records.map((r) =>
        target.upsert(r.id, { embedding: [...r.vector], metadata: { ...r.metadata } }),
      ),
    );
  }

  protected async fetchRecords(
    native: VectorCouchbaseConnection,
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
    native: VectorCouchbaseConnection,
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
    native: VectorCouchbaseConnection,
    collection: string,
    search: VectorSearch,
  ): Promise<VectorMatch[]> {
    const meta = await this._metaOf(native, collection, 'query');
    if (search.vector.length !== meta.dimension) {
      throw this.queryError(collection, 'query', 'wrong-dimension');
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

  protected async countRecords(
    native: VectorCouchbaseConnection,
    collection: string,
  ): Promise<number> {
    await this._metaOf(native, collection, 'count');
    const result = await native.scope.query<number>(
      // Without a condition Couchbase answers from the collection's stats, which lag behind
      // writes; the condition makes it scan the primary index with `request_plus`.
      `SELECT RAW COUNT(*) FROM ${quote(collection)} WHERE META().id IS NOT MISSING`,
      { scanConsistency: couchbase.QueryScanConsistency.RequestPlus },
    );
    return result.rows[0] ?? 0;
  }

  /** Makes the collection of the markers in the scope when it is missing, as a vector one is made. */
  protected override async prepareMarkers(native: VectorCouchbaseConnection): Promise<void> {
    await this._ensureCollection(native, MARKERS);
  }

  /** Reads the marker by its key from the data service, which always has the latest write. */
  protected override async readMarker(
    native: VectorCouchbaseConnection,
    key: string,
  ): Promise<string | undefined> {
    try {
      return ((await native.scope.collection(MARKERS).get(key)).content as StoredMarker).value;
    } catch (e) {
      if (e instanceof couchbase.DocumentNotFoundError) {
        return undefined;
      }
      throw e;
    }
  }

  /**
   * Writes a marker with the atomic operations of the data service: a create is `insert`, which
   * only one taker of a key wins (the others get `DocumentExistsError`); a change or a removal reads
   * the document with its CAS and `replace`s or `remove`s it with that CAS, which the server
   * refuses (`CasMismatchError`, `DocumentNotFoundError`) when another write came in between.
   */
  protected override async writeMarkerIf(
    native: VectorCouchbaseConnection,
    key: string,
    expected: string | undefined,
    next: string | undefined,
  ): Promise<boolean> {
    const collection = native.scope.collection(MARKERS);
    try {
      if (expected === undefined) {
        if (next === undefined) {
          return !(await collection.exists(key)).exists;
        }
        await collection.insert(key, { value: next } satisfies StoredMarker);
        return true;
      }
      const current = await collection.get(key);
      if ((current.content as StoredMarker).value !== expected) {
        return false;
      }
      if (next === undefined) {
        await collection.remove(key, { cas: current.cas });
      } else {
        await collection.replace(key, { value: next } satisfies StoredMarker, { cas: current.cas });
      }
      return true;
    } catch (e) {
      if (
        e instanceof couchbase.DocumentExistsError ||
        e instanceof couchbase.CasMismatchError ||
        e instanceof couchbase.DocumentNotFoundError
      ) {
        return false;
      }
      throw e;
    }
  }

  protected errorClassOf(e: unknown): VectorErrorClass | undefined {
    return e instanceof Error ? ERRORS[e.constructor.name] : undefined;
  }

  /** Whether the scope has a collection of the name, whoever made it. */
  private async _hasName(native: VectorCouchbaseConnection, name: string): Promise<boolean> {
    const scopes = await native.bucket.collections().getAllScopes();
    return (
      scopes.find((s) => s.name === native.scope.name)?.collections.some((c) => c.name === name) ===
      true
    );
  }

  /** Creates a collection of the scope; nothing when it exists. */
  private async _ensureCollection(native: VectorCouchbaseConnection, name: string): Promise<void> {
    try {
      await native.bucket.collections().createCollection(name, native.scope.name);
    } catch (e) {
      if (!(e instanceof couchbase.CollectionExistsError)) {
        throw e;
      }
    }
    // A new collection needs a moment before it takes requests.
    await this._untilReady(() => native.scope.collection(name).exists('leyyo_probe'));
  }

  /**
   * Runs a call until the services know a new collection: again while it fails with a not-found or
   * timeout error of the SDK, at most `READY_TRIES` times.
   */
  private async _untilReady(call: () => Promise<unknown>): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await call();
        return;
      } catch (e) {
        if (attempt >= READY_TRIES || !NOT_READY.some((c) => e instanceof c)) {
          throw e;
        }
        await new Promise<void>((resolve) => {
          setTimeout(resolve, READY_WAIT_MS);
        });
      }
    }
  }

  /** The dimension and metric of a collection, or `undefined` when it is not one. */
  private async _findMeta(
    native: VectorCouchbaseConnection,
    collection: string,
  ): Promise<CollectionMeta | undefined> {
    const known = this._metas.get(collection);
    if (known !== undefined) {
      return known;
    }
    try {
      const { content } = (await native.scope.collection(COLLECTIONS).get(collection)) as {
        content: CollectionMeta & { readonly isMaking?: true };
      };
      if (content.isMaking === true) {
        // Its create runs, or broke off: createCollection makes it to its end.
        return undefined;
      }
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
    native: VectorCouchbaseConnection,
    collection: string,
    op: string,
  ): Promise<CollectionMeta> {
    const meta = await this._findMeta(native, collection);
    if (meta === undefined) {
      throw this.queryError(collection, op, 'no-collection');
    }
    return meta;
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

  /** The connection parameters of the options: those of `@leyyo/document-couchbase` (`dsr.5.5`). */
  private _serverOf(): DocumentCouchbaseOptions {
    const o = this.resolved();
    return {
      url: o.url,
      username: o.username,
      password: o.password,
      bucket: o.bucket,
      scope: o.scope,
      scanLimit: o.scanLimit,
    };
  }
}
