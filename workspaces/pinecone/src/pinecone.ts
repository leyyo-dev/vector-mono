import {
  Pinecone,
  type Index,
  type IndexDeploymentRequest,
  type IndexModel,
  type PineconeConfiguration,
} from '@pinecone-database/pinecone';
import { logger, type HookSet } from '@leyyo/core';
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
  type VectorSearch,
  type VectorSettings,
  VectorSetup,
  VectorTimeoutError,
  VectorUnavailableError,
  vectorDriverTool,
} from '@leyyo/vector';
import { VectorPineconeConfig, type VectorPineconeOptions } from './config/pinecone.config.ts';

/** The keys of the client's options that the options of the store set. */
const OWN_KEYS = ['apiKey', 'controllerHostUrl'] as const;

/**
 * The library's own options of `.native(...)`: headers, retries, a fetch of its own, the source
 * tag. The API key and the control plane are the options'.
 */
export type VectorPineconeNative = Omit<PineconeConfiguration, (typeof OWN_KEYS)[number]>;

/**
 * The setup of `VectorPinecone`: `.configure(...)`, `.native(...)` with the options of the
 * client, `.attach()`.
 */
export class VectorPineconeSetup extends VectorSetup<
  VectorPinecone,
  VectorPineconeOptions,
  VectorPineconeOptions,
  VectorPineconeNative
> {}

const log = logger.named('leyyo.vector.pinecone');

/** The metrics of Pinecone. */
type PineconeMetric = 'cosine' | 'euclidean' | 'dotproduct';

const METRICS: Readonly<Record<VectorMetric, PineconeMetric>> = {
  cosine: 'cosine',
  euclidean: 'euclidean',
  dot: 'dotproduct',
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

/** The dense vector field of every index. */
const VECTOR_FIELD = 'values';

const ERRORS: Readonly<Record<string, VectorErrorClass>> = {
  PineconeConnectionError: VectorUnavailableError,
  PineconeRequestError: VectorUnavailableError,
  PineconeInternalServerError: VectorUnavailableError,
  PineconeUnavailableError: VectorUnavailableError,
  PineconeTimeoutError: VectorTimeoutError,
  PineconeMaxRetriesExceededError: VectorUnavailableError,
  PineconeUnableToResolveHostError: VectorUnavailableError,
  PineconeAuthorizationError: VectorAuthenticationError,
  PineconePaymentRequiredError: VectorQuotaError,
  PineconePayloadTooLargeError: VectorQuotaError,
  PineconeBadRequestError: VectorQueryError,
  PineconeNotFoundError: VectorQueryError,
  PineconeConflictError: VectorQueryError,
  PineconeUnprocessableEntityError: VectorQueryError,
  PineconeFailedPreconditionError: VectorQueryError,
  PineconeArgumentError: VectorQueryError,
};

/** An index of the store: its handle and its metric. */
interface KnownIndex {
  readonly index: Index;
  readonly metric: PineconeMetric;
}

/**
 * A Pinecone store: `VectorPinecone.create().configure(VECTOR_PINECONE_CONFIG).attach()` reads
 * `VECTOR_PINECONE_*`, `.configure({ apiKey })` takes the options. A collection is a Pinecone
 * index (its name with `-` for `_`: `my_docs` is `my-docs`), created managed (on AWS `us-east-1`
 * unless `cloud` and `region` say otherwise, or in a BYOC `environment`) and waited for until it
 * is ready. Pinecone is eventually consistent: a written record may take a moment to show in reads
 * and queries.
 */
export class VectorPinecone extends VectorBase<Pinecone, VectorPineconeOptions> {
  private readonly _library: VectorPineconeNative;
  private readonly _indexes = new Map<string, KnownIndex>();

  /** The setup of a Pinecone store. */
  static create(name?: string): VectorPineconeSetup {
    return new VectorPineconeSetup(
      name,
      (settings, n, library, hooks) => new VectorPinecone(n, settings, library, hooks),
      VectorPineconeConfig,
    );
  }

  protected constructor(
    name: string,
    settings: VectorSettings<VectorPineconeOptions, VectorPineconeOptions>,
    library: VectorPineconeNative | undefined,
    hooks?: HookSet<VectorHook>,
  ) {
    super('pinecone', name, settings, library, hooks);
    this._library = library ?? {};
  }

  /** Creates the client; the API key and the control plane of the options win over `.native(...)`. */
  protected async open(): Promise<Pinecone> {
    const { apiKey, controllerHostUrl } = this.resolved();
    for (const key of OWN_KEYS) {
      if ((this._library as Partial<PineconeConfiguration>)[key] !== undefined) {
        log.warn(`${key} of .native(...) is overridden by the options`, { store: this.name });
      }
    }
    const client = new Pinecone({
      ...this._library,
      apiKey,
      ...(controllerHostUrl === undefined ? {} : { controllerHostUrl }),
    });
    await client.indexes.list();
    return client;
  }

  protected shut(): Promise<void> {
    this._indexes.clear();
    return Promise.resolve();
  }

  protected async check(native: Pinecone): Promise<void> {
    await native.indexes.list();
  }

  protected async existsCollection(native: Pinecone, collection: string): Promise<boolean> {
    const { indexes = [] } = await native.indexes.list();
    return indexes.some((i) => i.name === this._nameOf(collection));
  }

  protected async makeCollection(
    native: Pinecone,
    collection: string,
    shape: VectorCollectionShape,
  ): Promise<void> {
    await native.indexes.create({
      name: this._nameOf(collection),
      schema: {
        fields: {
          [VECTOR_FIELD]: {
            type: 'dense_vector',
            dimension: shape.dimension,
            metric: METRICS[shape.metric],
          },
        },
      },
      deployment: this._deploymentOf(),
      waitUntilReady: true,
    });
  }

  protected async removeCollection(native: Pinecone, collection: string): Promise<void> {
    this._indexes.delete(collection);
    await native.indexes.delete(this._nameOf(collection));
  }

  protected async upsertRecords(
    native: Pinecone,
    collection: string,
    records: readonly VectorRecord[],
  ): Promise<void> {
    const { index } = await this._indexOf(native, collection);
    await index.upsert({
      records: records.map((r) => ({
        id: r.id,
        values: [...r.vector],
        ...(Object.keys(r.metadata ?? {}).length === 0 ? {} : { metadata: { ...r.metadata } }),
      })),
    });
  }

  protected async fetchRecords(
    native: Pinecone,
    collection: string,
    ids: readonly string[],
  ): Promise<VectorRecord[]> {
    const { index } = await this._indexOf(native, collection);
    const { records } = await index.fetch({ ids: [...ids] });
    return Object.values(records).map((r) => ({
      id: r.id,
      vector: r.values ?? [],
      metadata: (r.metadata ?? {}) as VectorMetadata,
    }));
  }

  protected async deleteRecords(
    native: Pinecone,
    collection: string,
    ids: readonly string[],
  ): Promise<void> {
    const { index } = await this._indexOf(native, collection);
    await index.deleteMany({ ids: [...ids] });
  }

  protected async searchRecords(
    native: Pinecone,
    collection: string,
    search: VectorSearch,
  ): Promise<VectorMatch[]> {
    const { index, metric } = await this._indexOf(native, collection);
    const result = await index.query({
      vector: [...search.vector],
      topK: search.limit,
      includeMetadata: true,
      includeValues: search.includeVectors,
      ...(search.filter.length === 0 ? {} : { filter: this._filterOf(search.filter) }),
    });
    return result.matches.map((m) => ({
      id: m.id,
      distance: this._distanceOf(metric, m.score ?? 0),
      metadata: (m.metadata ?? {}) as VectorMetadata,
      ...(search.includeVectors ? { vector: m.values ?? [] } : {}),
    }));
  }

  protected async countRecords(native: Pinecone, collection: string): Promise<number> {
    const { index } = await this._indexOf(native, collection);
    return (await index.describeIndexStats()).totalRecordCount ?? 0;
  }

  protected errorClassOf(e: unknown): VectorErrorClass | undefined {
    if (!(e instanceof Error)) {
      return undefined;
    }
    // fetch failed: the server could not be reached. Any other TypeError is a mistake.
    return (
      ERRORS[e.name] ?? (vectorDriverTool.isFetchFailure(e) ? VectorUnavailableError : undefined)
    );
  }

  /** The Pinecone index of a collection. */
  private _nameOf(collection: string): string {
    return collection.replaceAll('_', '-');
  }

  /** The handle and the metric of an index; an unknown one fails with `PineconeNotFoundError`. */
  private async _indexOf(native: Pinecone, collection: string): Promise<KnownIndex> {
    const known = this._indexes.get(collection);
    if (known !== undefined) {
      return known;
    }
    const model = await native.indexes.describe(this._nameOf(collection));
    const found: KnownIndex = {
      index: native.index({ name: model.name, host: model.host }),
      metric: this._metricOf(model),
    };
    this._indexes.set(collection, found);
    return found;
  }

  /** The metric of the dense vector field of an index; `cosine` when it tells none. */
  private _metricOf(model: IndexModel): PineconeMetric {
    const field = Object.values(model.schema.fields).find(
      (f) => (f as { type?: string }).type === 'dense_vector',
    ) as { metric?: PineconeMetric } | undefined;
    return field?.metric ?? 'cosine';
  }

  /** The conditions in Pinecone's form, joined with `$and` when there are several. */
  private _filterOf(filter: readonly VectorCondition[]): object {
    const parts = filter.map(({ name, op, values }) => ({
      [name]: { [OPERATORS[op]]: op === 'in' || op === 'not-in' ? [...values] : values[0] },
    }));
    return parts.length === 1 ? (parts[0] ?? {}) : { $and: parts };
  }

  /** The distance of a score: Pinecone gives the similarity, or the squared L2. */
  private _distanceOf(metric: PineconeMetric, score: number): number {
    switch (metric) {
      case 'cosine':
        return 1 - score;
      case 'dotproduct':
        return -score;
      case 'euclidean':
        return Math.sqrt(Math.max(score, 0));
    }
  }

  /** Where new indexes run: a BYOC environment, or managed in a cloud and a region. */
  private _deploymentOf(): IndexDeploymentRequest {
    const { cloud, region, environment } = this.resolved();
    if (environment !== undefined) {
      return { deploymentType: 'byoc', environment };
    }
    return { deploymentType: 'managed', cloud: cloud ?? 'aws', region: region ?? 'us-east-1' };
  }
}
