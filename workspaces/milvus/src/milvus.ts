import {
  ConsistencyLevelEnum,
  DataType,
  MilvusClient,
  type ClientConfig,
  type ResStatus,
} from '@zilliz/milvus2-sdk-node';
import {
  VectorAuthenticationError,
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
  type VectorScalar,
  type VectorSearch,
  type VectorSetupOptions,
} from '@leyyo/vector';

/** Options a Milvus setup collects, by setup method. */
export interface MilvusVectorSetupOptions extends VectorSetupOptions {
  readonly milvus?: ClientConfig;
}

/** The setup of `MilvusVectorStore`: `.vector(...)`, `.milvus({ address, token })`, `.attach()`. */
export class MilvusVectorSetup extends VectorSetup<MilvusVectorStore, MilvusVectorSetupOptions> {
  /** The options of Milvus's `MilvusClient`, passed through; required. */
  milvus(options: ClientConfig): this {
    return this.set('milvus', options);
  }
}

/** The metric types of Milvus. */
type MilvusMetric = 'COSINE' | 'L2' | 'IP';

const METRICS: Readonly<Record<VectorMetric, MilvusMetric>> = {
  cosine: 'COSINE',
  euclidean: 'L2',
  dot: 'IP',
};

const COMPARISONS = { eq: '==', gt: '>', gte: '>=', lt: '<', lte: '<=' } as const;

/** gRPC status codes: unavailable, deadline exceeded, resource exhausted, auth. */
const GRPC_UNAVAILABLE = new Set([4, 14]);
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
 * A Milvus store: `MilvusVectorStore.create('docs').milvus({ address, token }).attach()`; Zilliz
 * Cloud too. A collection has the fields `id` (VarChar), `embedding` (float vector) and `metadata`
 * (JSON), an index of its metric, and is loaded when it is created; reads and queries run with
 * strong consistency.
 */
export class MilvusVectorStore extends VectorStore<MilvusClient> {
  private readonly _options: ClientConfig;
  private readonly _metrics = new Map<string, MilvusMetric>();

  /** The setup of a Milvus store. */
  static create(name?: string): MilvusVectorSetup {
    return new MilvusVectorSetup(name, (o, n) => new MilvusVectorStore(n, o), ['milvus']);
  }

  protected constructor(name: string | undefined, options: Readonly<MilvusVectorSetupOptions>) {
    super('milvus', name, options.vector?.timeoutMs);
    // attach() checks that .milvus(...) was called.
    this._options = options.milvus ?? { address: '' };
  }

  protected async open(): Promise<MilvusClient> {
    const client = new MilvusClient({ logLevel: 'error', ...this._options });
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
      throw new VectorUnavailableError({ store: this.name, op: 'ping', reason: 'not-healthy' });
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
    const result = await native.get({
      collection_name: collection,
      ids: [...ids],
      output_fields: ['id', 'embedding', 'metadata'],
      consistency_level: ConsistencyLevelEnum.Strong,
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
    const result = await native.delete({ collection_name: collection, ids: [...ids] });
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
      output_fields: search.includeVectors ? ['metadata', 'embedding'] : ['metadata'],
      consistency_level: ConsistencyLevelEnum.Strong,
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
      consistency_level: ConsistencyLevelEnum.Strong,
    });
    this._ok(result.status, 'count');
    return Number((result.data[0] as Record<string, unknown> | undefined)?.['count(*)'] ?? 0);
  }

  protected errorClassOf(e: unknown): VectorErrorClass | undefined {
    if (!(e instanceof Error)) {
      return undefined;
    }
    const code = (e as { code?: unknown }).code;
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
    return /ECONNREFUSED|UNAVAILABLE|DEADLINE_EXCEEDED|Failed to connect/i.test(e.message)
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
      store: this.name,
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
