import type {
  Collection,
  ConnectToCustomOptions,
  FilterValue,
  WeaviateClient,
} from 'weaviate-client';
import { type HookSet, logger, transportPolicy } from '@leyyo/core';
import {
  VectorAuthenticationError,
  VectorBase,
  VectorDatabaseError,
  type VectorCollectionShape,
  type VectorCondition,
  type VectorErrorClass,
  type VectorHook,
  type VectorMatch,
  type VectorMetadata,
  type VectorMetric,
  VectorQueryError,
  VectorQuotaError,
  type VectorRecord,
  type VectorScalar,
  type VectorSearch,
  type VectorSettings,
  VectorSetup,
  VectorTimeoutError,
  VectorUnavailableError,
  vectorDriverTool,
} from '@leyyo/vector';
import { VectorWeaviateConfig, type VectorWeaviateOptions } from './config/weaviate.config.ts';
import { weaviateLibrary } from './weaviate-library.ts';

/** The keys of `connectToCustom` that the options of the store set. */
const ADDRESS_KEYS = [
  'httpHost',
  'httpPort',
  'httpPath',
  'httpSecure',
  'grpcHost',
  'grpcPort',
  'grpcSecure',
] as const;

/**
 * The library's own options of `.native(...)`: other credentials, headers, proxies, the client's
 * timeouts, `skipInitChecks`. The addresses are the options'; the `apiKey` of the options wins
 * over `authCredentials`.
 */
export type VectorWeaviateNative = Omit<ConnectToCustomOptions, (typeof ADDRESS_KEYS)[number]>;

/**
 * The setup of `VectorWeaviate`: `.configure(...)`, `.native(...)` with the options of
 * `connectToCustom`, `.attach()`.
 */
export class VectorWeaviateSetup extends VectorSetup<
  VectorWeaviate,
  VectorWeaviateOptions,
  VectorWeaviateOptions,
  VectorWeaviateNative
> {}

const log = logger.named('leyyo.vector.VectorWeaviate');

/** The property that keeps the id of a record; a metadata field never starts with `_`. */
const ID_KEY = '_leyyoId';

/** The most ids one delete filter takes; far below the server's QUERY_MAXIMUM_RESULTS. */
/** What the description of a collection holds, with its dimension after it. */
const DIMENSION_TEXT = 'leyyo:dimension=';
const DELETE_CHUNK = 1000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The distance metrics of Weaviate. */
type WeaviateDistance = 'cosine' | 'l2-squared' | 'dot';

const DISTANCES: Readonly<Record<VectorMetric, WeaviateDistance>> = {
  cosine: 'cosine',
  euclidean: 'l2-squared',
  dot: 'dot',
};

/**
 * How Weaviate indexes the texts: whole and in their case. Its default, `word`, takes a text apart
 * and lowers it, so `eq 'acme'` finds `Acme` and `acme-eu` too.
 */
const EXACT = 'field' as const;

const DATA_TYPES = { string: 'text', number: 'number', boolean: 'boolean' } as const;

const ERRORS: Readonly<Record<string, VectorErrorClass>> = {
  WeaviateGRPCUnavailableError: VectorUnavailableError,
  WeaviateRequestTimeoutError: VectorTimeoutError,
  WeaviateStartUpError: VectorUnavailableError,
  WeaviateUnauthenticatedError: VectorAuthenticationError,
  WeaviateInsufficientPermissionsError: VectorAuthenticationError,
  WeaviateInvalidInputError: VectorQueryError,
  WeaviateQueryError: VectorQueryError,
  WeaviateDeleteManyError: VectorQueryError,
  WeaviateBatchError: VectorQueryError,
};

/** A record as Weaviate gives it. */
interface WeaviateObject {
  readonly properties: Record<string, unknown>;
  readonly vectors: Record<string, number[] | number[][] | undefined>;
  readonly metadata?: { readonly distance?: number | undefined } | undefined;
}

/**
 * A Weaviate store: `VectorWeaviate.create().configure(VECTOR_WEAVIATE_CONFIG).attach()` reads
 * `VECTOR_WEAVIATE_*`, `.configure({ httpHost, grpcPort, apiKey })` takes the options. A
 * collection is a Weaviate collection with a self-provided vector (its name starts with a capital
 * letter there: `docs` is `Docs`); the declared fields become properties. Weaviate takes UUIDs as
 * ids, so another id becomes a UUID v5 of it and is kept in the property `_leyyoId`.
 */
export class VectorWeaviate extends VectorBase<WeaviateClient, VectorWeaviateOptions> {
  private readonly _library: VectorWeaviateNative;

  /** The setup of a Weaviate store. */
  static create(name?: string): VectorWeaviateSetup {
    return new VectorWeaviateSetup(
      name,
      (settings, n, library, hooks) => new VectorWeaviate(n, settings, library, hooks),
      VectorWeaviateConfig,
    );
  }

  protected constructor(
    name: string,
    settings: VectorSettings<VectorWeaviateOptions, VectorWeaviateOptions>,
    library: VectorWeaviateNative | undefined,
    hooks?: HookSet<VectorHook>,
  ) {
    super('weaviate', name, settings, library, hooks);
    this._library = library ?? {};
    // Options given in code are checked at attach; a config section when it is read.
    if ('options' in settings) {
      this._checkTransport(settings.options);
    }
  }

  /**
   * The options of the config, checked by the transport policy when they are read (at start).
   * @throws {DeveloperError} `leyyo.core.transport.refused`, `leyyo.core.transport.no-reason`.
   */
  protected override toOptions(values: VectorWeaviateOptions): VectorWeaviateOptions {
    this._checkTransport(values);
    return values;
  }

  /**
   * Reports the connection to the transport policy of `@leyyo/core` (common-1660): off loopback the
   * REST and the gRPC APIs go with TLS, unless the store has an exception (`insecure`).
   * @throws {DeveloperError} `leyyo.core.transport.refused`, `leyyo.core.transport.no-reason`.
   */
  private _checkTransport(options: VectorWeaviateOptions): void {
    const secure = this._secureOf(options);
    const hasCredentials =
      options.apiKey !== undefined ||
      (this._library as ConnectToCustomOptions).authCredentials !== undefined;
    const grpcHost = options.grpcHost ?? options.httpHost;
    for (const [kind, address, isSecure] of [
      ['weaviate', `${options.httpHost}:${String(options.httpPort ?? 8080)}`, secure.http],
      ['weaviate-grpc', `${grpcHost}:${String(options.grpcPort ?? 50051)}`, secure.grpc],
    ] as const) {
      transportPolicy.check({
        kind,
        name: this.name,
        address,
        tls: isSecure ? 'verified' : 'none',
        hasCredentials,
        insecure: options.insecure,
        setting:
          'VECTOR_WEAVIATE_HTTP_SECURE and VECTOR_WEAVIATE_GRPC_SECURE, or VECTOR_WEAVIATE_INSECURE_REASON',
      });
    }
  }

  /**
   * Whether the REST and the gRPC APIs go over TLS: as the options say; when missing, on off
   * loopback and off on loopback (`grpcSecure` follows a given `httpSecure`).
   */
  private _secureOf(options: VectorWeaviateOptions): { http: boolean; grpc: boolean } {
    const grpcHost = options.grpcHost ?? options.httpHost;
    return {
      http: options.httpSecure ?? !transportPolicy.isLoopback(options.httpHost),
      grpc: options.grpcSecure ?? options.httpSecure ?? !transportPolicy.isLoopback(grpcHost),
    };
  }

  /**
   * Connects the client; the addresses and the API key of the options win over `.native(...)`.
   */
  protected async open(): Promise<WeaviateClient> {
    const options = this.resolved();
    const given = this._library as ConnectToCustomOptions;
    for (const key of ADDRESS_KEYS) {
      if (given[key] !== undefined) {
        log.warn('an option of .native(...) is overridden by the options', {
          option: key,
          store: this.name,
        });
      }
    }
    if (options.apiKey !== undefined && given.authCredentials !== undefined) {
      log.warn('authCredentials of .native(...) is overridden by the options', {
        store: this.name,
      });
    }
    const library = Object.fromEntries(
      Object.entries(given).filter(([k]) => !(ADDRESS_KEYS as readonly string[]).includes(k)),
    ) as VectorWeaviateNative;
    // Off loopback TLS is on unless the options say otherwise (common-1660).
    const secure = this._secureOf(options);
    // Loaded on the first open: an application whose store never opens never loads it.
    const { default: weaviate, ApiKey } = await weaviateLibrary.load();
    const client = await weaviate.connectToCustom({
      ...library,
      httpHost: options.httpHost,
      httpSecure: secure.http,
      grpcHost: options.grpcHost ?? options.httpHost,
      grpcSecure: secure.grpc,
      ...(options.httpPort === undefined ? {} : { httpPort: options.httpPort }),
      ...(options.httpPath === undefined ? {} : { httpPath: options.httpPath }),
      ...(options.grpcPort === undefined ? {} : { grpcPort: options.grpcPort }),
      ...(options.apiKey === undefined ? {} : { authCredentials: new ApiKey(options.apiKey) }),
    });
    try {
      await client.getMeta();
      return client;
    } catch (e) {
      await client.close();
      throw e;
    }
  }

  protected async shut(native: WeaviateClient): Promise<void> {
    await native.close();
  }

  protected async check(native: WeaviateClient): Promise<void> {
    await native.getMeta();
  }

  protected async existsCollection(native: WeaviateClient, collection: string): Promise<boolean> {
    return native.collections.exists(this._classOf(collection));
  }

  protected async makeCollection(
    native: WeaviateClient,
    collection: string,
    shape: VectorCollectionShape,
  ): Promise<void> {
    const { default: weaviate } = weaviateLibrary.module();
    await native.collections.create({
      name: this._classOf(collection),
      description: `${DIMENSION_TEXT}${String(shape.dimension)}`,
      vectorizers: weaviate.configure.vectors.selfProvided({
        vectorIndexConfig: weaviate.configure.vectorIndex.hnsw({
          distanceMetric: DISTANCES[shape.metric],
        }),
      }),
      properties: [
        { name: ID_KEY, dataType: 'text', tokenization: EXACT },
        ...Object.entries(shape.fields).map(([name, type]) => ({
          name,
          dataType: DATA_TYPES[type],
          ...(type === 'string' ? { tokenization: EXACT } : {}),
        })),
      ],
    });
  }

  /** The dimension the description of a collection gives; `undefined` for one made without it. */
  private _dimensionOf(description: string | undefined): number | undefined {
    const digits = description?.startsWith(DIMENSION_TEXT)
      ? Number(description.slice(DIMENSION_TEXT.length))
      : Number.NaN;
    return Number.isInteger(digits) ? digits : undefined;
  }

  /**
   * Refuses a vector of another dimension than the collection was made for: Weaviate takes the
   * dimension of the first vector it stores. A collection made before the driver wrote its dimension
   * is left to the server.
   * @throws {VectorQueryError} with the reason `wrong-dimension`.
   */
  private _assertDimension(
    collection: string,
    op: string,
    expected: number | undefined,
    vectors: readonly (readonly number[])[],
  ): void {
    const wrong = vectors.find((v) => expected !== undefined && v.length !== expected);
    if (wrong !== undefined) {
      throw this.queryError(collection, op, 'wrong-dimension', {
        dimension: wrong.length,
        expected,
      });
    }
  }

  protected async removeCollection(native: WeaviateClient, collection: string): Promise<void> {
    await native.collections.delete(this._classOf(collection));
  }

  protected async upsertRecords(
    native: WeaviateClient,
    collection: string,
    records: readonly VectorRecord[],
  ): Promise<void> {
    const target = await this._collectionOf(native, collection, 'upsert');
    const { description } = await target.config.get();
    this._assertDimension(
      collection,
      'upsert',
      this._dimensionOf(description),
      records.map((r) => r.vector),
    );
    // A batch replaces an object of the same UUID.
    const result = await target.data.insertMany(
      records.map((r) => ({
        id: this._uuidOf(r.id),
        properties: { ...r.metadata, [ID_KEY]: r.id },
        vectors: [...r.vector],
      })),
    );
    if (result.hasErrors) {
      const [first] = Object.values(result.errors);
      throw new VectorQueryError({
        connection: this.name,
        driver: this.tech,
        op: 'upsert',
        collection,
        reason: first?.message ?? 'batch-failed',
      });
    }
  }

  protected async fetchRecords(
    native: WeaviateClient,
    collection: string,
    ids: readonly string[],
  ): Promise<VectorRecord[]> {
    const target = await this._collectionOf(native, collection, 'get');
    const result = await target.query.fetchObjects({
      filters: target.filter.byId().containsAny(ids.map((i) => this._uuidOf(i))),
      includeVector: true,
      limit: ids.length,
    });
    return (result.objects as WeaviateObject[]).map((o) => {
      const { id, metadata } = this._recordOf(o.properties);
      return { id, vector: this._vectorOf(o), metadata };
    });
  }

  protected async deleteRecords(
    native: WeaviateClient,
    collection: string,
    ids: readonly string[],
  ): Promise<void> {
    const target = await this._collectionOf(native, collection, 'delete');
    // One filter deletes at most QUERY_MAXIMUM_RESULTS objects of the server (10,000 by default)
    // and leaves the rest without an error, so the ids go in chunks well below it.
    for (let start = 0; start < ids.length; start += DELETE_CHUNK) {
      const chunk = ids.slice(start, start + DELETE_CHUNK).map((i) => this._uuidOf(i));
      const result = await target.data.deleteMany(target.filter.byId().containsAny(chunk));
      if (result.failed > 0) {
        throw new VectorDatabaseError({
          connection: this.name,
          driver: this.tech,
          op: 'delete',
          collection,
          reason: 'delete-failed',
          failed: result.failed,
          matches: result.matches,
        });
      }
    }
  }

  protected async searchRecords(
    native: WeaviateClient,
    collection: string,
    search: VectorSearch,
  ): Promise<VectorMatch[]> {
    const target = await this._collectionOf(native, collection, 'query');
    const config = await target.config.get();
    this._assertExact(collection, config.properties, search.filter);
    this._assertDimension(collection, 'query', this._dimensionOf(config.description), [
      search.vector,
    ]);
    const index = config.vectorizers['default']?.indexConfig as
      { distance?: WeaviateDistance } | undefined;
    const distance = index?.distance ?? 'cosine';
    const filters = search.filter.map((c) => this._filterOf(target, c));
    const result = await target.query.nearVector([...search.vector], {
      limit: search.limit,
      returnMetadata: ['distance'],
      includeVector: search.includeVectors,
      ...(filters.length === 0
        ? {}
        : { filters: weaviateLibrary.module().Filters.and(...filters) }),
    });
    const matches = (result.objects as WeaviateObject[]).map((o) => {
      const { id, metadata } = this._recordOf(o.properties);
      return {
        id,
        distance: this._distanceOf(distance, o.metadata?.distance ?? 0),
        metadata,
        ...(search.includeVectors ? { vector: this._vectorOf(o) } : {}),
      };
    });
    // Weaviate trims a text before it indexes it, so `acme` finds ` acme` too: those go here.
    const equals = search.filter.filter((c) => c.op === 'eq' || c.op === 'in');
    return matches.filter((m) =>
      equals.every((c) => {
        const value = m.metadata[c.name];
        return typeof value !== 'string' || c.values.includes(value);
      }),
    );
  }

  protected async countRecords(native: WeaviateClient, collection: string): Promise<number> {
    const target = await this._collectionOf(native, collection, 'count');
    return (await target.aggregate.overAll()).totalCount;
  }

  protected errorClassOf(e: unknown): VectorErrorClass | undefined {
    if (!(e instanceof Error)) {
      return undefined;
    }
    if (e.name === 'WeaviateUnexpectedStatusCodeError') {
      const code = (e as { code?: unknown }).code;
      if (code === 401 || code === 403) {
        return VectorAuthenticationError;
      }
      if (code === 429) {
        return VectorQuotaError;
      }
      if (code === 408 || code === 504) {
        return VectorTimeoutError;
      }
      if (code === 502 || code === 503) {
        return VectorUnavailableError;
      }
      // Any other 5xx is an answer of the server: VectorDatabaseError, the connection stays up.
      return typeof code === 'number' && code >= 500 ? undefined : VectorQueryError;
    }
    // fetch failed: the server could not be reached. Any other TypeError is a mistake.
    return (
      ERRORS[e.name] ?? (vectorDriverTool.isFetchFailure(e) ? VectorUnavailableError : undefined)
    );
  }

  /** The Weaviate collection of a name. */
  private _classOf(collection: string): string {
    return `${collection.charAt(0).toUpperCase()}${collection.slice(1)}`;
  }

  /**
   * The handle of an existing collection.
   * @throws {VectorQueryError} when it does not exist.
   */
  private async _collectionOf(
    native: WeaviateClient,
    collection: string,
    op: string,
  ): Promise<Collection> {
    const name = this._classOf(collection);
    if (!(await native.collections.exists(name))) {
      throw new VectorQueryError({
        connection: this.name,
        driver: this.tech,
        op,
        collection,
        reason: 'no-collection',
      });
    }
    return native.collections.use(name);
  }

  /**
   * Every text a filter compares is indexed whole. A field of a collection made before the driver
   * asked for it, or one Weaviate added on its own for undeclared metadata, is indexed by word: a
   * filter on it would answer with the records of others, so it is refused.
   * @throws {VectorQueryError} with the reason `inexact-field`.
   */
  private _assertExact(
    collection: string,
    properties: readonly { readonly name: string; readonly tokenization: string }[],
    filter: readonly VectorCondition[],
  ): void {
    for (const { name, values } of filter) {
      const property = properties.find((p) => p.name === name);
      if (
        property !== undefined &&
        property.tokenization !== EXACT &&
        values.some((v) => typeof v === 'string')
      ) {
        throw this.queryError(collection, 'query', 'inexact-field', { field: name });
      }
    }
  }

  /** One condition in Weaviate's form. */
  private _filterOf(target: Collection, condition: VectorCondition): FilterValue {
    const { name, op, values } = condition;
    const property = target.filter.byProperty(name);
    const { Filters } = weaviateLibrary.module();
    const [first] = values as [VectorScalar];
    const equal = (v: VectorScalar): FilterValue => property.equal(v);
    const notEqual = (v: VectorScalar): FilterValue => property.notEqual(v);
    switch (op) {
      case 'eq':
        return equal(first);
      case 'not-eq':
        return notEqual(first);
      case 'gt':
        return property.greaterThan(first as never);
      case 'gte':
        return property.greaterOrEqual(first as never);
      case 'lt':
        return property.lessThan(first as never);
      case 'lte':
        return property.lessOrEqual(first as never);
      case 'in':
        return values.length === 1 ? equal(first) : Filters.or(...values.map(equal));
      case 'not-in':
        return values.length === 1 ? notEqual(first) : Filters.and(...values.map(notEqual));
    }
  }

  /** The distance in the form of the metric: Weaviate gives the squared L2. */
  private _distanceOf(distance: WeaviateDistance, value: number): number {
    return distance === 'l2-squared' ? Math.sqrt(Math.max(value, 0)) : value;
  }

  /** The id of the record and its metadata, from the properties; unset properties are left out. */
  private _recordOf(properties: Record<string, unknown>): {
    id: string;
    metadata: VectorMetadata;
  } {
    const { [ID_KEY]: id, ...rest } = properties;
    const metadata = Object.fromEntries(
      Object.entries(rest).filter(([, v]) => v !== null && v !== undefined),
    ) as VectorMetadata;
    return { id: String(id), metadata };
  }

  /** The vector of an object. */
  private _vectorOf(object: WeaviateObject): number[] {
    const vector = object.vectors['default'];
    return Array.isArray(vector) ? (vector as number[]) : [];
  }

  /** The UUID of a record id: itself for a UUID, a UUID v5 of it otherwise. */
  private _uuidOf(id: string): string {
    return UUID.test(id) ? id.toLowerCase() : weaviateLibrary.module().generateUuid5(id);
  }
}
