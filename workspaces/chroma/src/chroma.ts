import type { ChromaClient, ChromaClientArgs, Collection, Metadata, Where } from 'chromadb';
import { type HookSet, logger, transportPolicy } from '@leyyo/core';
import {
  VectorAuthenticationError,
  VectorQueryError,
  VectorQuotaError,
  VectorSetup,
  VectorBase,
  VectorTimeoutError,
  VectorUnavailableError,
  type VectorCollectionShape,
  type VectorCondition,
  type VectorErrorClass,
  type VectorMatch,
  type VectorMetadata,
  type VectorMetric,
  type VectorRecord,
  type VectorSearch,
  type VectorSettings,
  type VectorHook,
  vectorDriverTool,
} from '@leyyo/vector';
import { chromaLibrary } from './chroma-library.ts';
import { VectorChromaConfig, type VectorChromaOptions } from './config/chroma.config.ts';

/** The keys of the client's options that the options of the store set. */
const OWN_KEYS = ['host', 'port', 'ssl', 'tenant', 'database'] as const;

/** The header that carries the token of the options. */
const TOKEN_HEADER = 'x-chroma-token';

/**
 * The library's own options of `.native(...)`: headers and fetch options. The address, the tenant,
 * the database and the token are the options'.
 */
export type VectorChromaNative = Omit<ChromaClientArgs, (typeof OWN_KEYS)[number] | 'path'>;

/**
 * The setup of `VectorChroma`: `.configure(...)`, `.native(...)` with the options of the client,
 * `.attach()`.
 */
export class VectorChromaSetup extends VectorSetup<
  VectorChroma,
  VectorChromaOptions,
  VectorChromaOptions,
  VectorChromaNative
> {}

/**
 * The value of a metadata key to remove. The server removes a key sent as `null`, but the client
 * (chromadb 3.5) leaves every `null` out of the request; `NaN` passes it and is `null` in JSON.
 */
const REMOVED = Number.NaN;
/** The key of the dimension in the metadata of a collection. */
const DIMENSION_KEY = 'leyyo:dimension';

const log = logger.named('leyyo.vector.VectorChroma');

/** The distance spaces of Chroma. */
type ChromaSpace = 'cosine' | 'l2' | 'ip';

const SPACES: Readonly<Record<VectorMetric, ChromaSpace>> = {
  cosine: 'cosine',
  euclidean: 'l2',
  dot: 'ip',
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

/** The client's error classes; `ChromaServerError` (any other status) is read by its status. */
const ERRORS: Readonly<Record<string, VectorErrorClass>> = {
  ChromaConnectionError: VectorUnavailableError,
  ChromaUnauthorizedError: VectorAuthenticationError,
  ChromaForbiddenError: VectorAuthenticationError,
  ChromaQuotaExceededError: VectorQuotaError,
  ChromaRateLimitError: VectorQuotaError,
  ChromaNotFoundError: VectorQueryError,
  ChromaValueError: VectorQueryError,
  ChromaClientError: VectorQueryError,
  ChromaUniqueError: VectorQueryError,
  InvalidArgumentError: VectorQueryError,
  InvalidCollectionError: VectorQueryError,
};

/**
 * A Chroma store: `VectorChroma.create().configure(VECTOR_CHROMA_CONFIG).attach()` reads
 * `VECTOR_CHROMA_*`, `.configure({ host, port })` takes the options. A collection is a Chroma
 * collection without an embedding function; the vectors come from the application.
 *
 * A call that runs out of `timeoutMs` is not cancelled on the wire: the Chroma client takes no
 * abort signal and no fetch of its own per request (`fetchOptions` is fixed when it is made), so
 * the request runs on until Chroma answers.
 */
export class VectorChroma extends VectorBase<ChromaClient, VectorChromaOptions> {
  private readonly _library: VectorChromaNative;

  /** The setup of a Chroma store. */
  static create(name?: string): VectorChromaSetup {
    return new VectorChromaSetup(
      name,
      (settings, n, library, hooks) => new VectorChroma(n, settings, library, hooks),
      VectorChromaConfig,
    );
  }

  protected constructor(
    name: string,
    settings: VectorSettings<VectorChromaOptions, VectorChromaOptions>,
    library: VectorChromaNative | undefined,
    hooks?: HookSet<VectorHook>,
  ) {
    super('chroma', name, settings, library, hooks);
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
  protected override toOptions(values: VectorChromaOptions): VectorChromaOptions {
    this._checkTransport(values);
    return values;
  }

  /**
   * Reports the connection to the transport policy of `@leyyo/core` (common-1660): off loopback the
   * connection goes over HTTPS, unless the store has an exception (`insecure`).
   * @throws {DeveloperError} `leyyo.core.transport.refused`, `leyyo.core.transport.no-reason`.
   */
  private _checkTransport(options: VectorChromaOptions): void {
    transportPolicy.check({
      kind: 'chroma',
      name: this.name,
      address:
        options.port === undefined ? options.host : `${options.host}:${String(options.port)}`,
      tls: this._sslOf(options) === true ? 'verified' : 'none',
      hasCredentials:
        options.apiKey !== undefined ||
        (this._library as ChromaClientArgs).headers?.[TOKEN_HEADER] !== undefined,
      insecure: options.insecure,
      setting: 'VECTOR_CHROMA_SSL, or VECTOR_CHROMA_INSECURE_REASON',
    });
  }

  /** `ssl` of the options; when missing, on off loopback and the client's own (off) on loopback. */
  private _sslOf(options: VectorChromaOptions): boolean | undefined {
    return options.ssl ?? (transportPolicy.isLoopback(options.host) ? undefined : true);
  }

  /** Creates the client; the options win over `.native(...)`. */
  protected async open(): Promise<ChromaClient> {
    const options = this.resolved();
    const given = this._library as ChromaClientArgs;
    const own: ChromaClientArgs = {};
    for (const key of OWN_KEYS) {
      const value = options[key];
      if (value === undefined) {
        continue;
      }
      if (given[key] !== undefined) {
        log.warn('an option of .native(...) is overridden by the options', {
          option: key,
          store: this.name,
        });
      }
      Object.assign(own, { [key]: value });
    }
    // Off loopback TLS is on unless the options say otherwise (common-1660).
    const ssl = this._sslOf(options);
    if (ssl !== undefined) {
      Object.assign(own, { ssl });
    }
    let headers = given.headers;
    if (options.apiKey !== undefined) {
      if (headers?.[TOKEN_HEADER] !== undefined) {
        log.warn('the x-chroma-token header of .native(...) is overridden by the options', {
          store: this.name,
        });
      }
      headers = { ...headers, [TOKEN_HEADER]: options.apiKey };
    }
    // Loaded on the first open: an application whose store never opens never loads it.
    const { ChromaClient } = await chromaLibrary.load();
    const client = new ChromaClient({
      ...given,
      ...own,
      host: options.host,
      ...(headers === undefined ? {} : { headers }),
    });
    await client.heartbeat();
    return client;
  }

  protected shut(): Promise<void> {
    return Promise.resolve();
  }

  protected async check(native: ChromaClient): Promise<void> {
    await native.heartbeat();
  }

  protected async existsCollection(native: ChromaClient, collection: string): Promise<boolean> {
    try {
      await native.getCollection({ name: collection });
      return true;
    } catch (e) {
      if (e instanceof Error && e.name === 'ChromaNotFoundError') {
        return false;
      }
      throw e;
    }
  }

  protected async makeCollection(
    native: ChromaClient,
    collection: string,
    shape: VectorCollectionShape,
  ): Promise<void> {
    await native.createCollection({
      name: collection,
      embeddingFunction: null,
      configuration: { hnsw: { space: SPACES[shape.metric] } },
      metadata: { [DIMENSION_KEY]: shape.dimension },
    });
  }

  /**
   * Refuses a vector of another dimension than the collection was made for. Chroma takes the
   * dimension of the first vector it stores, and keeps it when that record is deleted. A collection
   * made before the driver wrote its dimension is left to the server.
   * @throws {VectorQueryError} with the reason `wrong-dimension`.
   */
  private _assertDimension(
    target: Collection,
    op: string,
    vectors: readonly (readonly number[])[],
  ): void {
    const dimension = target.metadata?.[DIMENSION_KEY];
    const wrong = vectors.find((v) => typeof dimension === 'number' && v.length !== dimension);
    if (wrong !== undefined) {
      throw this.queryError(target.name, op, 'wrong-dimension', {
        dimension: wrong.length,
        expected: dimension,
      });
    }
  }

  protected async removeCollection(native: ChromaClient, collection: string): Promise<void> {
    await native.deleteCollection({ name: collection });
  }

  protected async upsertRecords(
    native: ChromaClient,
    collection: string,
    records: readonly VectorRecord[],
  ): Promise<void> {
    const target = await native.getCollection({ name: collection });
    this._assertDimension(
      target,
      'upsert',
      records.map((r) => r.vector),
    );
    const ids = records.map((r) => r.id);
    // Chroma merges the metadata of a known id; the server removes a key sent as `null`. So the keys
    // a known record loses are sent with the upsert, which writes every record or none: the stored
    // record is never deleted on the way.
    const known = await target.get({ ids, include: ['metadatas'] });
    const before = new Map(known.ids.map((id, index) => [id, known.metadatas[index] ?? {}]));
    await target.upsert({
      ids,
      embeddings: records.map((r) => [...r.vector]),
      metadatas: records.map((r) => this._metadataOf(before.get(r.id), r.metadata)) as Metadata[],
    });
  }

  /**
   * The metadata of a record as the server takes it: its own keys, and `REMOVED` for those of the
   * stored record it lacks. `null` for a record with neither: Chroma refuses an empty object.
   */
  private _metadataOf(
    before: Readonly<Record<string, unknown>> | undefined,
    after: VectorMetadata | undefined,
  ): Record<string, unknown> | null {
    const metadata: Record<string, unknown> = { ...after };
    for (const key of Object.keys(before ?? {})) {
      if (after?.[key] === undefined) {
        metadata[key] = REMOVED;
      }
    }
    return Object.keys(metadata).length === 0 ? null : metadata;
  }

  protected async fetchRecords(
    native: ChromaClient,
    collection: string,
    ids: readonly string[],
  ): Promise<VectorRecord[]> {
    const target = await native.getCollection({ name: collection });
    const result = await target.get({ ids: [...ids], include: ['embeddings', 'metadatas'] });
    return result.ids.map((id, index) => ({
      id,
      vector: result.embeddings[index] ?? [],
      metadata: (result.metadatas[index] ?? {}) as VectorMetadata,
    }));
  }

  protected async deleteRecords(
    native: ChromaClient,
    collection: string,
    ids: readonly string[],
  ): Promise<void> {
    const target = await native.getCollection({ name: collection });
    await target.delete({ ids: [...ids] });
  }

  protected async searchRecords(
    native: ChromaClient,
    collection: string,
    search: VectorSearch,
  ): Promise<VectorMatch[]> {
    const target = await native.getCollection({ name: collection });
    this._assertDimension(target, 'query', [search.vector]);
    const result = await target.query({
      queryEmbeddings: [[...search.vector]],
      nResults: search.limit,
      include: search.includeVectors
        ? ['distances', 'metadatas', 'embeddings']
        : ['distances', 'metadatas'],
      ...(search.filter.length === 0 ? {} : { where: this._whereOf(search.filter) }),
    });
    const space = this._spaceOf(target);
    const ids = result.ids[0] ?? [];
    return ids.map((id, index) => {
      const vector = result.embeddings[0]?.[index];
      return {
        id,
        distance: this._distanceOf(space, result.distances[0]?.[index] ?? 0),
        metadata: (result.metadatas[0]?.[index] ?? {}) as VectorMetadata,
        ...(search.includeVectors ? { vector: vector ?? [] } : {}),
      };
    });
  }

  protected async countRecords(native: ChromaClient, collection: string): Promise<number> {
    return (await native.getCollection({ name: collection })).count();
  }

  protected errorClassOf(e: unknown): VectorErrorClass | undefined {
    if (!(e instanceof Error)) {
      return undefined;
    }
    if (e.name === 'ChromaServerError') {
      // Every status the client does not name (5xx): a proxy without Chroma behind it answers
      // `502: Bad Gateway` or `503: ...` and is down, `504: ...` ran out of time; any other answer of
      // the server is a VectorDatabaseError that leaves the connection up.
      const status = /^(\d{3}): /.exec(e.message)?.[1];
      if (status === '502' || status === '503') {
        return VectorUnavailableError;
      }
      return status === '504' ? VectorTimeoutError : undefined;
    }
    // fetch failed: the server could not be reached. Any other TypeError is a mistake.
    return (
      ERRORS[e.name] ?? (vectorDriverTool.isFetchFailure(e) ? VectorUnavailableError : undefined)
    );
  }

  /** The conditions in Chroma's form, joined with `$and` when there are several. */
  private _whereOf(filter: readonly VectorCondition[]): Where {
    const parts = filter.map(({ name, op, values }): Where => {
      const operator = OPERATORS[op];
      const value = op === 'in' || op === 'not-in' ? [...values] : values[0];
      return { [name]: { [operator]: value } } as Where;
    });
    const [first] = parts;
    return parts.length === 1 && first !== undefined ? first : { $and: parts };
  }

  /** The distance space of a collection. */
  private _spaceOf(collection: Collection): ChromaSpace {
    const hnsw = collection.configuration.hnsw as { space?: ChromaSpace } | null | undefined;
    return hnsw?.space ?? 'l2';
  }

  /** The distance in the form of the metric: Chroma gives the squared L2 and `1 - dot`. */
  private _distanceOf(space: ChromaSpace, distance: number): number {
    switch (space) {
      case 'cosine':
        return distance;
      case 'l2':
        return Math.sqrt(Math.max(distance, 0));
      case 'ip':
        return distance - 1;
    }
  }
}
