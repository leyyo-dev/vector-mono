import {
  CreateIndexCommand,
  DeleteIndexCommand,
  DeleteVectorsCommand,
  GetIndexCommand,
  GetVectorsCommand,
  ListIndexesCommand,
  ListVectorsCommand,
  PutVectorsCommand,
  QueryVectorsCommand,
  S3VectorsClient,
  type QueryVectorsCommandInput,
  type S3VectorsClientConfig,
} from '@aws-sdk/client-s3vectors';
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

/** The options of `.s3vectors(...)`. */
export interface AwsVectorOptions {
  /** The vector bucket that holds the collections; it must exist. */
  readonly vectorBucketName: string;
  /** The options of the AWS SDK's `S3VectorsClient` (region, credentials, ...), passed through. */
  readonly client?: S3VectorsClientConfig;
}

/** Options an S3 Vectors setup collects, by setup method. */
export interface AwsVectorSetupOptions extends VectorSetupOptions {
  readonly s3vectors?: AwsVectorOptions;
}

/** The setup of `AwsVectorStore`: `.vector(...)`, `.s3vectors({ vectorBucketName })`, `.attach()`. */
export class AwsVectorSetup extends VectorSetup<AwsVectorStore, AwsVectorSetupOptions> {
  /** The vector bucket and the options of the AWS SDK's client; required. */
  s3vectors(options: AwsVectorOptions): this {
    return this.set('s3vectors', options);
  }
}

/** A filter of a query, the SDK's document type. */
type AwsFilter = NonNullable<QueryVectorsCommandInput['filter']>;

/** The distance metrics of S3 Vectors. */
type AwsMetric = 'cosine' | 'euclidean';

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

/** How many vectors one call of S3 Vectors takes: put and delete, get. */
const WRITE_BATCH = 500;
const READ_BATCH = 100;

const ERRORS: Readonly<Record<string, VectorErrorClass>> = {
  AccessDeniedException: VectorAuthenticationError,
  UnrecognizedClientException: VectorAuthenticationError,
  InvalidSignatureException: VectorAuthenticationError,
  ExpiredTokenException: VectorAuthenticationError,
  CredentialsProviderError: VectorAuthenticationError,
  TooManyRequestsException: VectorQuotaError,
  ServiceQuotaExceededException: VectorQuotaError,
  ServiceUnavailableException: VectorUnavailableError,
  InternalServerException: VectorUnavailableError,
  RequestTimeoutException: VectorUnavailableError,
  TimeoutError: VectorUnavailableError,
  NotFoundException: VectorQueryError,
  ValidationException: VectorQueryError,
  ConflictException: VectorQueryError,
};

/** Splits a list into parts of at most `size`. */
function chunksOf<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    chunks.push(items.slice(start, start + size));
  }
  return chunks;
}

/**
 * Collections in Amazon S3 Vectors, on the AWS SDK:
 * `AwsVectorStore.create('docs').s3vectors({ vectorBucketName: 'my-vectors', client: { region }
 * }).attach()`. A collection is a vector index of the bucket (`my_docs` is `my-docs`); every
 * metadata field is filterable. S3 Vectors has no dot product: collections are `cosine` or
 * `euclidean`. A query gives no vectors, so `includeVectors` reads them with a second call.
 */
export class AwsVectorStore extends VectorStore<S3VectorsClient> {
  override readonly metrics: readonly VectorMetric[] = ['cosine', 'euclidean'];
  private readonly _bucket: string;
  private readonly _client: S3VectorsClientConfig;

  /** The setup of an S3 Vectors store. */
  static create(name?: string): AwsVectorSetup {
    return new AwsVectorSetup(name, (o, n) => new AwsVectorStore(n, o), ['s3vectors']);
  }

  protected constructor(name: string | undefined, options: Readonly<AwsVectorSetupOptions>) {
    super('aws', name, options.vector?.timeoutMs);
    // attach() checks that .s3vectors(...) was called.
    this._bucket = options.s3vectors?.vectorBucketName ?? '';
    this._client = options.s3vectors?.client ?? {};
  }

  protected async open(): Promise<S3VectorsClient> {
    const client = new S3VectorsClient(this._client);
    try {
      await this.check(client);
      return client;
    } catch (e) {
      client.destroy();
      throw e;
    }
  }

  protected shut(native: S3VectorsClient): Promise<void> {
    native.destroy();
    return Promise.resolve();
  }

  protected async check(native: S3VectorsClient): Promise<void> {
    await native.send(new ListIndexesCommand({ vectorBucketName: this._bucket, maxResults: 1 }));
  }

  protected async existsCollection(native: S3VectorsClient, collection: string): Promise<boolean> {
    try {
      await native.send(new GetIndexCommand(this._index(collection)));
      return true;
    } catch (e) {
      if (e instanceof Error && e.name === 'NotFoundException') {
        return false;
      }
      throw e;
    }
  }

  protected async makeCollection(
    native: S3VectorsClient,
    collection: string,
    shape: VectorCollectionShape,
  ): Promise<void> {
    await native.send(
      new CreateIndexCommand({
        ...this._index(collection),
        dataType: 'float32',
        dimension: shape.dimension,
        distanceMetric: shape.metric as AwsMetric,
      }),
    );
  }

  protected async removeCollection(native: S3VectorsClient, collection: string): Promise<void> {
    await native.send(new DeleteIndexCommand(this._index(collection)));
  }

  protected async upsertRecords(
    native: S3VectorsClient,
    collection: string,
    records: readonly VectorRecord[],
  ): Promise<void> {
    for (const chunk of chunksOf(records, WRITE_BATCH)) {
      await native.send(
        new PutVectorsCommand({
          ...this._index(collection),
          vectors: chunk.map((r) => ({
            key: r.id,
            data: { float32: [...r.vector] },
            metadata: { ...r.metadata },
          })),
        }),
      );
    }
  }

  protected async fetchRecords(
    native: S3VectorsClient,
    collection: string,
    ids: readonly string[],
  ): Promise<VectorRecord[]> {
    const found: VectorRecord[] = [];
    for (const chunk of chunksOf(ids, READ_BATCH)) {
      const result = await native.send(
        new GetVectorsCommand({
          ...this._index(collection),
          keys: chunk,
          returnData: true,
          returnMetadata: true,
        }),
      );
      for (const v of result.vectors ?? []) {
        found.push({
          id: v.key ?? '',
          vector: v.data?.float32 ?? [],
          metadata: (v.metadata ?? {}) as VectorMetadata,
        });
      }
    }
    return found;
  }

  protected async deleteRecords(
    native: S3VectorsClient,
    collection: string,
    ids: readonly string[],
  ): Promise<void> {
    for (const chunk of chunksOf(ids, WRITE_BATCH)) {
      await native.send(new DeleteVectorsCommand({ ...this._index(collection), keys: chunk }));
    }
  }

  protected async searchRecords(
    native: S3VectorsClient,
    collection: string,
    search: VectorSearch,
  ): Promise<VectorMatch[]> {
    const result = await native.send(
      new QueryVectorsCommand({
        ...this._index(collection),
        topK: search.limit,
        queryVector: { float32: [...search.vector] },
        returnMetadata: true,
        returnDistance: true,
        ...(search.filter.length === 0 ? {} : { filter: this._filterOf(search.filter) }),
      }),
    );
    const matches = (result.vectors ?? []).map((v): VectorMatch => ({
      id: v.key ?? '',
      distance: v.distance ?? 0,
      metadata: (v.metadata ?? {}) as VectorMetadata,
    }));
    if (!search.includeVectors || matches.length === 0) {
      return matches;
    }
    const records = await this.fetchRecords(
      native,
      collection,
      matches.map((m) => m.id),
    );
    const vectors = new Map(records.map((r) => [r.id, r.vector]));
    return matches.map((m) => ({ ...m, vector: vectors.get(m.id) ?? [] }));
  }

  protected async countRecords(native: S3VectorsClient, collection: string): Promise<number> {
    let count = 0;
    let nextToken: string | undefined;
    do {
      const page = await native.send(
        new ListVectorsCommand({
          ...this._index(collection),
          maxResults: 1000,
          ...(nextToken === undefined ? {} : { nextToken }),
        }),
      );
      count += page.vectors?.length ?? 0;
      nextToken = page.nextToken;
    } while (nextToken !== undefined);
    return count;
  }

  protected errorClassOf(e: unknown): VectorErrorClass | undefined {
    if (!(e instanceof Error)) {
      return undefined;
    }
    const code = (e as { code?: unknown }).code;
    return (
      ERRORS[e.name] ??
      (typeof code === 'string' && /^(ECONN|ENOTFOUND|ETIMEDOUT|EAI_AGAIN)/.test(code)
        ? VectorUnavailableError
        : undefined)
    );
  }

  /** The bucket and the index of a collection, for every command. */
  private _index(collection: string): { vectorBucketName: string; indexName: string } {
    return { vectorBucketName: this._bucket, indexName: collection.replaceAll('_', '-') };
  }

  /** The conditions in S3 Vectors' form, joined with `$and` when there are several. */
  private _filterOf(filter: readonly VectorCondition[]): AwsFilter {
    const parts = filter.map(({ name, op, values }): AwsFilter => ({
      [name]: {
        [OPERATORS[op]]: op === 'in' || op === 'not-in' ? [...values] : (values[0] ?? null),
      },
    }));
    const [first] = parts;
    return parts.length === 1 && first !== undefined ? first : { $and: parts };
  }
}
