import {
  Pinecone,
  type Index,
  type IndexDeploymentRequest,
  type IndexModel,
  type PineconeConfiguration,
} from '@pinecone-database/pinecone';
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
  type VectorSearch,
  type VectorSetupOptions,
} from '@leyyo/vector';

/** The options of `.pinecone(...)`. */
export interface PineconeVectorOptions extends PineconeConfiguration {
  /** Where new indexes run; managed on AWS `us-east-1` when missing. */
  readonly deployment?: IndexDeploymentRequest;
}

/** Options a Pinecone setup collects, by setup method. */
export interface PineconeVectorSetupOptions extends VectorSetupOptions {
  readonly pinecone?: PineconeVectorOptions;
}

/** The setup of `PineconeVectorStore`: `.vector(...)`, `.pinecone({ apiKey })`, `.attach()`. */
export class PineconeVectorSetup extends VectorSetup<
  PineconeVectorStore,
  PineconeVectorSetupOptions
> {
  /** The options of Pinecone's client, passed through, and where new indexes run; required. */
  pinecone(options: PineconeVectorOptions): this {
    return this.set('pinecone', options);
  }
}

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

const DEFAULT_DEPLOYMENT: IndexDeploymentRequest = {
  deploymentType: 'managed',
  cloud: 'aws',
  region: 'us-east-1',
};

/** The dense vector field of every index. */
const VECTOR_FIELD = 'values';

const ERRORS: Readonly<Record<string, VectorErrorClass>> = {
  PineconeConnectionError: VectorUnavailableError,
  PineconeRequestError: VectorUnavailableError,
  PineconeInternalServerError: VectorUnavailableError,
  PineconeUnavailableError: VectorUnavailableError,
  PineconeTimeoutError: VectorUnavailableError,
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
 * A Pinecone store: `PineconeVectorStore.create('docs').pinecone({ apiKey }).attach()`. A
 * collection is a Pinecone index (its name with `-` for `_`: `my_docs` is `my-docs`), created
 * managed and waited for until it is ready. Pinecone is eventually consistent: a written
 * record may take a moment to show in reads and queries.
 */
export class PineconeVectorStore extends VectorStore<Pinecone> {
  private readonly _options: PineconeConfiguration;
  private readonly _deployment: IndexDeploymentRequest;
  private readonly _indexes = new Map<string, KnownIndex>();

  /** The setup of a Pinecone store. */
  static create(name?: string): PineconeVectorSetup {
    return new PineconeVectorSetup(name, (o, n) => new PineconeVectorStore(n, o), ['pinecone']);
  }

  protected constructor(name: string | undefined, options: Readonly<PineconeVectorSetupOptions>) {
    super('pinecone', name, options.vector?.timeoutMs);
    // attach() checks that .pinecone(...) was called.
    const { deployment, ...client } = options.pinecone ?? { apiKey: '' };
    this._options = client;
    this._deployment = deployment ?? DEFAULT_DEPLOYMENT;
  }

  protected async open(): Promise<Pinecone> {
    const client = new Pinecone(this._options);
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
      deployment: this._deployment,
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
    return ERRORS[e.name] ?? (e instanceof TypeError ? VectorUnavailableError : undefined);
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
}
