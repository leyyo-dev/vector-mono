import type { ClientConfig, MilvusClient, ResStatus } from '@zilliz/milvus2-sdk-node';
import { type HookSet, logger, transportPolicy } from '@leyyo/core';
import {
  VectorAuthenticationError,
  VectorBase,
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
} from '@leyyo/vector';
import { VectorMilvusConfig, type VectorMilvusOptions } from './config/milvus.config.ts';
import { milvusLibrary } from './milvus-library.ts';

/** The keys of the client's options that the options of the store set. */
const OWN_KEYS = ['address', 'token', 'username', 'password', 'database', 'ssl'] as const;

/**
 * The library's own options of `.native(...)`: TLS files, the gRPC channel, retries, the client's
 * own timeout, logging (`error` when missing). The address, the credentials, the database and
 * `ssl` are the options'.
 */
export type VectorMilvusNative = Omit<ClientConfig, (typeof OWN_KEYS)[number]>;

/**
 * The setup of `VectorMilvus`: `.configure(...)`, `.native(...)` with the options of the client,
 * `.attach()`.
 */
export class VectorMilvusSetup extends VectorSetup<
  VectorMilvus,
  VectorMilvusOptions,
  VectorMilvusOptions,
  VectorMilvusNative
> {}

const log = logger.named('leyyo.vector.VectorMilvus');

/** The metric types of Milvus. */
type MilvusMetric = 'COSINE' | 'L2' | 'IP';

const METRICS: Readonly<Record<VectorMetric, MilvusMetric>> = {
  cosine: 'COSINE',
  euclidean: 'L2',
  dot: 'IP',
};

const COMPARISONS = { eq: '==', gt: '>', gte: '>=', lt: '<', lte: '<=' } as const;

/**
 * The expression of reads and deletes by id: the ids go as a template value, never into the text,
 * so an id with `"` or `\` cannot change the expression (the SDK's own `ids` joins them unquoted).
 */
const IDS_FILTER = 'id in {ids}';

/** The longest deadline of a request, for `timeoutMs: 0`: the longest timer of Node. */
const NO_LIMIT_MS = 2_147_483_647;

/** gRPC status codes: unavailable, deadline exceeded, resource exhausted, auth. */
const GRPC_UNAVAILABLE = new Set([14]);
const GRPC_DEADLINE_EXCEEDED = 4;
const GRPC_AUTH = new Set([7, 16]);
const GRPC_QUOTA = 8;

/** Milvus status codes (`error_code` or `code`) by meaning. */
const AUTH_STATUSES = new Set(['PermissionDenied', 'NotReadyServe', 1800, 2]);
const QUOTA_STATUSES = new Set(['RateLimit', 'ForceDeny', 8, 9]);

/** A row of a collection, as Milvus gives it. */
interface Row {
  readonly id: string;
  readonly embedding?: number[];
  readonly metadata?: VectorMetadata | null;
  readonly score?: number;
}

/**
 * A Milvus store: `VectorMilvus.create().configure(VECTOR_MILVUS_CONFIG).attach()` reads
 * `VECTOR_MILVUS_*`, `.configure({ address, token })` takes the options; Zilliz Cloud too. A
 * collection has the fields `id` (VarChar), `embedding` (float vector) and `metadata` (JSON), an
 * index of its metric, and is loaded when it is created; reads and queries run with strong
 * consistency. Reads and deletes by id pass the ids as a template value of `id in {ids}`, never in
 * the text of the expression.
 */
export class VectorMilvus extends VectorBase<MilvusClient, VectorMilvusOptions> {
  private readonly _library: VectorMilvusNative;
  private readonly _metrics = new Map<string, MilvusMetric>();

  /** The setup of a Milvus store. */
  static create(name?: string): VectorMilvusSetup {
    return new VectorMilvusSetup(
      name,
      (settings, n, library, hooks) => new VectorMilvus(n, settings, library, hooks),
      VectorMilvusConfig,
    );
  }

  protected constructor(
    name: string,
    settings: VectorSettings<VectorMilvusOptions, VectorMilvusOptions>,
    library: VectorMilvusNative | undefined,
    hooks?: HookSet<VectorHook>,
  ) {
    super('milvus', name, settings, library, hooks);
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
  protected override toOptions(values: VectorMilvusOptions): VectorMilvusOptions {
    this._checkTransport(values);
    return values;
  }

  /**
   * Reports the connection to the transport policy of `@leyyo/core` (common-1660): off loopback the
   * connection goes with TLS and the certificate verified, unless the store has an exception
   * (`insecure`).
   * @throws {DeveloperError} `leyyo.core.transport.refused`, `leyyo.core.transport.no-reason`.
   */
  private _checkTransport(options: VectorMilvusOptions): void {
    const { tls } = this._library;
    // The SDK turns TLS on for `ssl`, an `https://` address or a CA or client key of `tls`.
    const isTls =
      this._sslOf(options) === true ||
      /^https:/i.test(options.address) ||
      tls?.rootCert !== undefined ||
      tls?.rootCertPath !== undefined ||
      tls?.privateKey !== undefined ||
      tls?.privateKeyPath !== undefined;
    const isUnverified =
      tls?.skipCertCheck === true || tls?.verifyOptions?.['rejectUnauthorized'] === false;
    transportPolicy.check({
      kind: 'milvus',
      name: this.name,
      address: options.address,
      tls: !isTls ? 'none' : isUnverified ? 'unverified' : 'verified',
      hasCredentials: options.token !== undefined || options.username !== undefined,
      insecure: options.insecure,
      setting:
        'VECTOR_MILVUS_SSL, the tls of .native(...) (a private CA: tls: { rootCertPath }), or VECTOR_MILVUS_INSECURE_REASON',
    });
  }

  /** `ssl` of the options; when missing, on off loopback and the SDK's own (from the address) on loopback. */
  private _sslOf(options: VectorMilvusOptions): boolean | undefined {
    return options.ssl ?? (transportPolicy.isLoopback(options.address) ? undefined : true);
  }

  /** Creates the client; the options win over `.native(...)`. */
  protected async open(): Promise<MilvusClient> {
    const options = this.resolved();
    const given = this._library as Partial<ClientConfig>;
    const own: Partial<ClientConfig> = {};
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
    // Loaded on the first open: an application whose store never opens never loads it.
    const { MilvusClient } = await milvusLibrary.load();
    const client = new MilvusClient({
      logLevel: 'error',
      // The gRPC deadline of every request is the limit of the call, so Milvus cancels the work
      // when the call gives up; without it the SDK cuts every request after 15 s. `0` (no limit)
      // is the longest deadline, since the SDK reads 0 as its default. `.native(...)` may set its own.
      timeout: this.callTimeoutMs ?? NO_LIMIT_MS,
      ...this._library,
      ...own,
      address: options.address,
    });
    try {
      await client.connectPromise;
      await this.check(client);
      return client;
    } catch (e) {
      await client.closeConnection();
      throw e;
    }
  }

  protected async shut(native: MilvusClient): Promise<void> {
    this._metrics.clear();
    await native.closeConnection();
  }

  protected async check(native: MilvusClient): Promise<void> {
    const health = await native.checkHealth();
    if (!health.isHealthy) {
      throw new VectorUnavailableError({
        connection: this.name,
        driver: this.tech,
        op: 'ping',
        reason: 'not-healthy',
      });
    }
  }

  protected async existsCollection(native: MilvusClient, collection: string): Promise<boolean> {
    const result = await native.hasCollection({ collection_name: collection });
    this._ok(result.status, 'has-collection');
    return result.value === true;
  }

  protected async makeCollection(
    native: MilvusClient,
    collection: string,
    shape: VectorCollectionShape,
  ): Promise<void> {
    const { DataType } = milvusLibrary.module();
    this._ok(
      await native.createCollection({
        collection_name: collection,
        fields: [
          { name: 'id', data_type: DataType.VarChar, is_primary_key: true, max_length: 200 },
          { name: 'embedding', data_type: DataType.FloatVector, dim: shape.dimension },
          { name: 'metadata', data_type: DataType.JSON },
        ],
        index_params: [
          { field_name: 'embedding', index_type: 'HNSW', metric_type: METRICS[shape.metric] },
        ],
        consistency_level: 'Strong',
      }),
      'create-collection',
    );
    this._ok(await native.loadCollection({ collection_name: collection }), 'create-collection');
    this._metrics.set(collection, METRICS[shape.metric]);
  }

  protected async removeCollection(native: MilvusClient, collection: string): Promise<void> {
    this._metrics.delete(collection);
    this._ok(await native.dropCollection({ collection_name: collection }), 'drop-collection');
  }

  protected async upsertRecords(
    native: MilvusClient,
    collection: string,
    records: readonly VectorRecord[],
  ): Promise<void> {
    const result = await native.upsert({
      collection_name: collection,
      data: records.map((r) => ({
        id: r.id,
        embedding: [...r.vector],
        metadata: { ...r.metadata },
      })),
    });
    this._ok(result.status, 'upsert');
  }

  protected async fetchRecords(
    native: MilvusClient,
    collection: string,
    ids: readonly string[],
  ): Promise<VectorRecord[]> {
    const result = await native.query({
      collection_name: collection,
      filter: IDS_FILTER,
      exprValues: { ids: [...ids] },
      output_fields: ['id', 'embedding', 'metadata'],
      consistency_level: milvusLibrary.module().ConsistencyLevelEnum.Strong,
    });
    this._ok(result.status, 'get');
    return (result.data as Row[]).map((r) => ({
      id: r.id,
      vector: r.embedding ?? [],
      metadata: r.metadata ?? {},
    }));
  }

  protected async deleteRecords(
    native: MilvusClient,
    collection: string,
    ids: readonly string[],
  ): Promise<void> {
    const result = await native.delete({
      collection_name: collection,
      filter: IDS_FILTER,
      exprValues: { ids: [...ids] },
    });
    this._ok(result.status, 'delete');
  }

  protected async searchRecords(
    native: MilvusClient,
    collection: string,
    search: VectorSearch,
  ): Promise<VectorMatch[]> {
    const metric = await this._metricOf(native, collection);
    const result = await native.search({
      collection_name: collection,
      data: [...search.vector],
      limit: search.limit,
      output_fields: search.includeVectors ? ['id', 'metadata', 'embedding'] : ['id', 'metadata'],
      consistency_level: milvusLibrary.module().ConsistencyLevelEnum.Strong,
      ...(search.filter.length === 0
        ? {}
        : { filter: search.filter.map((c) => this._conditionOf(c)).join(' and ') }),
    });
    this._ok(result.status, 'query');
    return (result.results as Row[]).map((r) => ({
      id: r.id,
      distance: this._distanceOf(metric, r.score ?? 0),
      metadata: r.metadata ?? {},
      ...(search.includeVectors ? { vector: r.embedding ?? [] } : {}),
    }));
  }

  protected async countRecords(native: MilvusClient, collection: string): Promise<number> {
    const result = await native.query({
      collection_name: collection,
      output_fields: ['count(*)'],
      consistency_level: milvusLibrary.module().ConsistencyLevelEnum.Strong,
    });
    this._ok(result.status, 'count');
    return Number((result.data[0] as Record<string, unknown> | undefined)?.['count(*)'] ?? 0);
  }

  protected errorClassOf(e: unknown): VectorErrorClass | undefined {
    if (!(e instanceof Error)) {
      // The SDK throws the answer of a failed call, e.g. of an unknown collection on upsert.
      const status = (e as { status?: Partial<ResStatus> } | null)?.status;
      if (status?.error_code === undefined) {
        return undefined;
      }
      if (AUTH_STATUSES.has(status.error_code) || AUTH_STATUSES.has(status.code ?? -1)) {
        return VectorAuthenticationError;
      }
      if (QUOTA_STATUSES.has(status.error_code) || QUOTA_STATUSES.has(status.code ?? -1)) {
        return VectorQuotaError;
      }
      return VectorQueryError;
    }
    const code = (e as { code?: unknown }).code;
    if (code === GRPC_DEADLINE_EXCEEDED || /DEADLINE_EXCEEDED/i.test(e.message)) {
      return VectorTimeoutError;
    }
    if (typeof code === 'number') {
      if (GRPC_UNAVAILABLE.has(code)) {
        return VectorUnavailableError;
      }
      if (GRPC_AUTH.has(code)) {
        return VectorAuthenticationError;
      }
      if (code === GRPC_QUOTA) {
        return VectorQuotaError;
      }
    }
    return /ECONNREFUSED|UNAVAILABLE|Failed to connect/i.test(e.message)
      ? VectorUnavailableError
      : undefined;
  }

  /**
   * Throws the error class of a status that is not a success.
   * @throws {VectorQueryError} and the other classes of the status.
   */
  private _ok(status: ResStatus, op: string): void {
    if (status.error_code === 'Success' || status.error_code === 0) {
      return;
    }
    const params = {
      connection: this.name,
      driver: this.tech,
      op,
      reason: status.reason,
      status: String(status.error_code),
    };
    if (AUTH_STATUSES.has(status.error_code) || AUTH_STATUSES.has(status.code ?? -1)) {
      throw new VectorAuthenticationError(params);
    }
    if (QUOTA_STATUSES.has(status.error_code) || QUOTA_STATUSES.has(status.code ?? -1)) {
      throw new VectorQuotaError(params);
    }
    throw new VectorQueryError(params);
  }

  /** The metric of a collection, from its index. */
  private async _metricOf(native: MilvusClient, collection: string): Promise<MilvusMetric> {
    const known = this._metrics.get(collection);
    if (known !== undefined) {
      return known;
    }
    const result = await native.describeIndex({ collection_name: collection });
    this._ok(result.status, 'query');
    const params = result.index_descriptions[0]?.params ?? [];
    const metric = params.find((p) => p.key === 'metric_type')?.value as MilvusMetric | undefined;
    const found = metric ?? 'COSINE';
    this._metrics.set(collection, found);
    return found;
  }

  /** One condition on the JSON of the metadata, in Milvus's expressions. */
  private _conditionOf(condition: VectorCondition): string {
    const { name, op, values } = condition;
    const field = `metadata[${JSON.stringify(name)}]`;
    const literal = (v: VectorScalar): string =>
      typeof v === 'string' ? JSON.stringify(v) : String(v);
    switch (op) {
      case 'in':
        return `(${values.map((v) => `${field} == ${literal(v)}`).join(' or ')})`;
      case 'not-in':
        return `not (${values.map((v) => `${field} == ${literal(v)}`).join(' or ')})`;
      case 'not-eq':
        return `not (${field} == ${literal(values[0] ?? '')})`;
      case 'eq':
      case 'gt':
      case 'gte':
      case 'lt':
      case 'lte':
        return `${field} ${COMPARISONS[op]} ${literal(values[0] ?? '')}`;
    }
  }

  /** The distance of a score: Milvus gives the similarity, or the squared L2. */
  private _distanceOf(metric: MilvusMetric, score: number): number {
    switch (metric) {
      case 'COSINE':
        return 1 - score;
      case 'IP':
        return -score;
      case 'L2':
        return Math.sqrt(Math.max(score, 0));
    }
  }
}
