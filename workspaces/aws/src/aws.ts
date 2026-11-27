import type {
  QueryVectorsCommandInput,
  S3VectorsClient,
  S3VectorsClientConfig,
} from '@aws-sdk/client-s3vectors';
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
import { awsCredentials } from '@leyyo/cloud-aws';
import { awsLibrary } from './aws-library.ts';
import { VectorAwsConfig, type VectorAwsOptions } from './config/aws.config.ts';

/** The library's own options of `.native(...)`: credentials, retries, handlers of the client. */
export type VectorAwsNative = S3VectorsClientConfig;

/**
 * The setup of `VectorAws`: `.configure(...)`, `.native(...)` with the options of the S3 Vectors
 * client (the `region` and `endpoint` of the options win), `.attach()`.
 */
export class VectorAwsSetup extends VectorSetup<
  VectorAws,
  VectorAwsOptions,
  VectorAwsOptions,
  VectorAwsNative
> {}

const log = logger.named('leyyo.vector.VectorAws');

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

/**
 * The SDK's error names. A 500 of the service (`InternalServerException`) is an answer: a
 * VectorDatabaseError that leaves the connection up; only an unavailable service is down.
 */
const ERRORS: Readonly<Record<string, VectorErrorClass>> = {
  AccessDeniedException: VectorAuthenticationError,
  UnrecognizedClientException: VectorAuthenticationError,
  InvalidSignatureException: VectorAuthenticationError,
  ExpiredTokenException: VectorAuthenticationError,
  CredentialsProviderError: VectorAuthenticationError,
  TooManyRequestsException: VectorQuotaError,
  ServiceQuotaExceededException: VectorQuotaError,
  ServiceUnavailableException: VectorUnavailableError,
  RequestTimeoutException: VectorTimeoutError,
  TimeoutError: VectorTimeoutError,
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
 * `VectorAws.create().configure(VECTOR_AWS_CONFIG).attach()` reads `VECTOR_AWS_*`,
 * `.configure({ bucket: 'my-vectors', region: 'eu-central-1' })` takes the options; the credentials
 * come from the SDK's chain or `.native(...)`. A collection is a vector index of the bucket
 * (`my_docs` is `my-docs`); every metadata field is filterable. S3 Vectors has no dot product:
 * collections are `cosine` or `euclidean`. A query gives no vectors, so `includeVectors` reads
 * them with a second call.
 */
export class VectorAws extends VectorBase<S3VectorsClient, VectorAwsOptions> {
  override readonly metrics: readonly VectorMetric[] = ['cosine', 'euclidean'];
  private readonly _library: VectorAwsNative;

  /** The setup of an S3 Vectors store. */
  static create(name?: string): VectorAwsSetup {
    return new VectorAwsSetup(
      name,
      (settings, n, library, hooks) => new VectorAws(n, settings, library, hooks),
      VectorAwsConfig,
    );
  }

  protected constructor(
    name: string,
    settings: VectorSettings<VectorAwsOptions, VectorAwsOptions>,
    library: VectorAwsNative | undefined,
    hooks?: HookSet<VectorHook>,
  ) {
    super('aws', name, settings, library, hooks);
    this._library = library ?? {};
  }

  /**
   * Makes the client and lists an index of the bucket, so a wrong bucket or account fails at
   * start. The region, the endpoint and the credentials of the options win over those of
   * `.native(...)`.
   * @throws {DeveloperError} `leyyo.cloud.aws.*` when the credential options don't fit together.
   */
  protected async open(): Promise<S3VectorsClient> {
    const options = this.resolved();
    const { region, endpoint } = options;
    const credentials = awsCredentials.sdkProviderOf(options);
    for (const [key, value] of [
      ['region', region],
      ['endpoint', endpoint],
      ['credentials', credentials],
    ] as const) {
      if (value !== undefined && this._library[key] !== undefined) {
        log.warn('an option of .native(...) is overridden by the options', {
          option: key,
          store: this.name,
        });
      }
    }
    // Loaded on the first open: an application whose store never opens never loads it.
    const { S3VectorsClient } = await awsLibrary.load();
    const client = new S3VectorsClient({
      ...this._library,
      ...(region === undefined ? {} : { region }),
      ...(endpoint === undefined ? {} : { endpoint }),
      ...(credentials === undefined ? {} : { credentials }),
    });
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
    const { ListIndexesCommand } = awsLibrary.module();
    await native.send(
      new ListIndexesCommand({ vectorBucketName: this.resolved().bucket, maxResults: 1 }),
      this._sendOptions(),
    );
  }

  protected async existsCollection(native: S3VectorsClient, collection: string): Promise<boolean> {
    const { GetIndexCommand } = awsLibrary.module();
    try {
      await native.send(new GetIndexCommand(this._index(collection)), this._sendOptions());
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
    const { CreateIndexCommand } = awsLibrary.module();
    await native.send(
      new CreateIndexCommand({
        ...this._index(collection),
        dataType: 'float32',
        dimension: shape.dimension,
        distanceMetric: shape.metric as AwsMetric,
      }),
      this._sendOptions(),
    );
  }

  protected async removeCollection(native: S3VectorsClient, collection: string): Promise<void> {
    const { DeleteIndexCommand } = awsLibrary.module();
    await native.send(new DeleteIndexCommand(this._index(collection)), this._sendOptions());
  }

  protected async upsertRecords(
    native: S3VectorsClient,
    collection: string,
    records: readonly VectorRecord[],
  ): Promise<void> {
    const { PutVectorsCommand } = awsLibrary.module();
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
        this._sendOptions(),
      );
    }
  }

  protected async fetchRecords(
    native: S3VectorsClient,
    collection: string,
    ids: readonly string[],
  ): Promise<VectorRecord[]> {
    const { GetVectorsCommand } = awsLibrary.module();
    const found: VectorRecord[] = [];
    for (const chunk of chunksOf(ids, READ_BATCH)) {
      const result = await native.send(
        new GetVectorsCommand({
          ...this._index(collection),
          keys: chunk,
          returnData: true,
          returnMetadata: true,
        }),
        this._sendOptions(),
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
    const { DeleteVectorsCommand } = awsLibrary.module();
    for (const chunk of chunksOf(ids, WRITE_BATCH)) {
      await native.send(
        new DeleteVectorsCommand({ ...this._index(collection), keys: chunk }),
        this._sendOptions(),
      );
    }
  }

  protected async searchRecords(
    native: S3VectorsClient,
    collection: string,
    search: VectorSearch,
  ): Promise<VectorMatch[]> {
    const { QueryVectorsCommand } = awsLibrary.module();
    const result = await native.send(
      new QueryVectorsCommand({
        ...this._index(collection),
        topK: search.limit,
        queryVector: { float32: [...search.vector] },
        returnMetadata: true,
        returnDistance: true,
        ...(search.filter.length === 0 ? {} : { filter: this._filterOf(search.filter) }),
      }),
      this._sendOptions(),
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
    const { ListVectorsCommand } = awsLibrary.module();
    let count = 0;
    let nextToken: string | undefined;
    do {
      const page = await native.send(
        new ListVectorsCommand({
          ...this._index(collection),
          maxResults: 1000,
          ...(nextToken === undefined ? {} : { nextToken }),
        }),
        this._sendOptions(),
      );
      count += page.vectors?.length ?? 0;
      nextToken = page.nextToken;
    } while (nextToken !== undefined);
    return count;
  }

  /**
   * The options of every request: the abort signal of the call (`callSignal`), so a request the
   * caller gave up on (the call's `timeoutMs`) is cancelled instead of left running.
   */
  private _sendOptions(): { abortSignal?: AbortSignal } {
    const signal = this.callSignal;
    return signal === undefined ? {} : { abortSignal: signal };
  }

  protected errorClassOf(e: unknown): VectorErrorClass | undefined {
    if (!(e instanceof Error)) {
      return undefined;
    }
    const code = (e as { code?: unknown }).code;
    return (
      ERRORS[e.name] ?? (vectorDriverTool.isNetworkCode(code) ? VectorUnavailableError : undefined)
    );
  }

  /** The bucket and the index of a collection, for every command. */
  private _index(collection: string): { vectorBucketName: string; indexName: string } {
    return { vectorBucketName: this.resolved().bucket, indexName: collection.replaceAll('_', '-') };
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
