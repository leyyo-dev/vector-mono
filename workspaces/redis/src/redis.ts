import { logger } from '@leyyo/core';
import { createClient, type RedisSetupOptions } from '@leyyo/cache-redis';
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

/** The options of node-redis's `createClient`. */
export type RedisClientOptions = NonNullable<RedisSetupOptions['redis']>;

/** The node-redis client of a Redis vector store. */
export type RedisVectorClient = ReturnType<typeof createClient>;

/** The options of `.redis(...)`. */
export interface RedisVectorOptions extends RedisClientOptions {
  /** The start of every key and index of the store; `vector:` when missing. */
  readonly keyPrefix?: string;
}

/** Options a Redis vector setup collects, by setup method. */
export interface RedisVectorSetupOptions extends VectorSetupOptions {
  readonly redis?: RedisVectorOptions;
}

/** The setup of `RedisVectorStore`: `.vector(...)`, `.redis({ url })`, `.attach()`. */
export class RedisVectorSetup extends VectorSetup<RedisVectorStore, RedisVectorSetupOptions> {
  /**
   * The options of node-redis's `createClient`, passed through, and the key prefix; required.
   * Leyyo sets `disableOfflineQueue`.
   */
  redis(options: RedisVectorOptions): this {
    return this.set('redis', options);
  }
}

/** What the meta hash of a collection holds. */
interface CollectionMeta {
  readonly dimension: number;
  readonly metric: VectorMetric;
  readonly fields: Readonly<Record<string, string>>;
}

const METRICS: Readonly<Record<VectorMetric, string>> = {
  cosine: 'COSINE',
  euclidean: 'L2',
  dot: 'IP',
};

const FIELD_TYPES = { string: 'TAG', number: 'NUMERIC', boolean: 'TAG' } as const;

/** The characters a TAG value escapes in a query. */
const TAG_SPECIALS = /[,.<>{}[\]"':;!@#$%^&*()\-+=~|/\\ ]/g;

/** A reply of FT.SEARCH (RESP3). */
interface SearchReply {
  readonly total_results: number;
  readonly results: { readonly extra_attributes: Record<string, Buffer | string | undefined> }[];
}

/** RESP's blob string type, mapped to `Buffer` so vectors come back as bytes. */
const BLOB_STRING = 36;

const log = logger.named('leyyo.vector.redis');

/**
 * Collections in Redis with its query engine (Redis 8, or Redis Stack), on the node-redis of
 * `@leyyo/cache-redis`: `RedisVectorStore.create('docs').redis({ url }).attach()`. A record is the
 * hash `vector:<collection>:<id>` with its vector as 32-bit floats and its metadata as JSON; the
 * declared fields are indexed too, and filters use them only. The collection is the index
 * `vector:<collection>` with the hash of the same name keeping its dimension and metric. Redis
 * keeps data in memory: use a Redis kept for it, with persistence, never the cache one.
 */
export class RedisVectorStore extends VectorStore<RedisVectorClient> {
  private readonly _options: RedisClientOptions;
  private readonly _prefix: string;
  private readonly _metas = new Map<string, CollectionMeta>();

  /** The setup of a Redis vector store. */
  static create(name?: string): RedisVectorSetup {
    return new RedisVectorSetup(name, (o, n) => new RedisVectorStore(n, o), ['redis']);
  }

  protected constructor(name: string | undefined, options: Readonly<RedisVectorSetupOptions>) {
    super('redis', name, options.vector?.timeoutMs);
    // attach() checks that .redis(...) was called.
    const { keyPrefix, ...client } = options.redis ?? {};
    this._options = client;
    this._prefix = keyPrefix ?? 'vector:';
  }

  protected async open(): Promise<RedisVectorClient> {
    const client = createClient({ ...this._options, disableOfflineQueue: true });
    client.on('error', (e: unknown) => {
      log.warn('redis connection failed', e instanceof Error ? e : undefined, {
        store: this.name,
      });
    });
    try {
      await client.connect();
      await client.ping();
      return client;
    } catch (e) {
      client.destroy();
      throw e;
    }
  }

  protected async shut(native: RedisVectorClient): Promise<void> {
    this._metas.clear();
    await native.close();
  }

  protected async check(native: RedisVectorClient): Promise<void> {
    await native.ping();
  }

  protected async existsCollection(
    native: RedisVectorClient,
    collection: string,
  ): Promise<boolean> {
    return (await native.exists(this._indexOf(collection))) === 1;
  }

  protected async makeCollection(
    native: RedisVectorClient,
    collection: string,
    shape: VectorCollectionShape,
  ): Promise<void> {
    const index = this._indexOf(collection);
    // A TAG keeps a text whole: the unit separator never shows in metadata.
    const fields = Object.entries(shape.fields).flatMap(([name, type]) =>
      FIELD_TYPES[type] === 'TAG' ? [name, 'TAG', 'SEPARATOR', '\u001f'] : [name, 'NUMERIC'],
    );
    await native.sendCommand([
      'FT.CREATE',
      index,
      'ON',
      'HASH',
      'PREFIX',
      '1',
      `${index}:`,
      'SCHEMA',
      'id',
      'TAG',
      'embedding',
      'VECTOR',
      'HNSW',
      '6',
      'TYPE',
      'FLOAT32',
      'DIM',
      String(shape.dimension),
      'DISTANCE_METRIC',
      METRICS[shape.metric],
      ...fields,
    ]);
    await native.hSet(index, {
      dimension: String(shape.dimension),
      metric: shape.metric,
      fields: JSON.stringify(shape.fields),
    });
    this._metas.set(collection, {
      dimension: shape.dimension,
      metric: shape.metric,
      fields: shape.fields,
    });
  }

  protected async removeCollection(native: RedisVectorClient, collection: string): Promise<void> {
    const index = this._indexOf(collection);
    this._metas.delete(collection);
    await native.sendCommand(['FT.DROPINDEX', index, 'DD']);
    await native.del(index);
  }

  protected async upsertRecords(
    native: RedisVectorClient,
    collection: string,
    records: readonly VectorRecord[],
  ): Promise<void> {
    const meta = await this._metaOf(native, collection, 'upsert');
    const wrong = records.find((r) => r.vector.length !== meta.dimension);
    if (wrong !== undefined) {
      throw this._wrongDimension(collection, 'upsert', wrong.vector.length);
    }
    const multi = native.multi();
    for (const record of records) {
      const key = this._keyOf(collection, record.id);
      const metadata = record.metadata ?? {};
      multi.del(key);
      multi.hSet(key, {
        id: record.id,
        embedding: Buffer.from(new Float32Array(record.vector).buffer),
        metadata: JSON.stringify(metadata),
        ...Object.fromEntries(Object.entries(metadata).map(([k, v]) => [k, String(v)])),
      });
    }
    await multi.exec();
  }

  protected async fetchRecords(
    native: RedisVectorClient,
    collection: string,
    ids: readonly string[],
  ): Promise<VectorRecord[]> {
    await this._metaOf(native, collection, 'get');
    const binary = native.withTypeMapping({ [BLOB_STRING]: Buffer });
    const found: VectorRecord[] = [];
    for (const id of ids) {
      const values = await binary.hmGet(this._keyOf(collection, id), ['embedding', 'metadata']);
      const [embedding, metadata] = values;
      if (embedding !== null && embedding !== undefined) {
        found.push({
          id,
          vector: this._vectorOf(embedding),
          metadata: JSON.parse(metadata?.toString() ?? '{}') as VectorMetadata,
        });
      }
    }
    return found;
  }

  protected async deleteRecords(
    native: RedisVectorClient,
    collection: string,
    ids: readonly string[],
  ): Promise<void> {
    await this._metaOf(native, collection, 'delete');
    await native.del(ids.map((i) => this._keyOf(collection, i)));
  }

  protected async searchRecords(
    native: RedisVectorClient,
    collection: string,
    search: VectorSearch,
  ): Promise<VectorMatch[]> {
    const meta = await this._metaOf(native, collection, 'query');
    if (search.vector.length !== meta.dimension) {
      throw this._wrongDimension(collection, 'query', search.vector.length);
    }
    // Redis finds nothing for a field it does not index; the base's rule is an error.
    const undeclared = search.filter.find((c) => meta.fields[c.name] === undefined);
    if (undeclared !== undefined) {
      throw new VectorQueryError({
        store: this.name,
        op: 'query',
        collection,
        field: undeclared.name,
        reason: 'undeclared-field',
      });
    }
    const where =
      search.filter.length === 0 ? '*' : search.filter.map((c) => this._conditionOf(c)).join(' ');
    const fields = search.includeVectors
      ? ['id', 'metadata', '__distance', 'embedding']
      : ['id', 'metadata', '__distance'];
    const binary = native.withTypeMapping({ [BLOB_STRING]: Buffer });
    const reply = await binary.sendCommand<SearchReply>([
      'FT.SEARCH',
      this._indexOf(collection),
      `(${where})=>[KNN ${String(search.limit)} @embedding $vector AS __distance]`,
      'PARAMS',
      '2',
      'vector',
      Buffer.from(new Float32Array(search.vector).buffer),
      'SORTBY',
      '__distance',
      'RETURN',
      String(fields.length),
      ...fields,
      'LIMIT',
      '0',
      String(search.limit),
      'DIALECT',
      '2',
    ]);
    return reply.results.map((r) => {
      const values = r.extra_attributes;
      const embedding = values['embedding'];
      return {
        id: values['id']?.toString() ?? '',
        distance: this._distanceOf(meta.metric, Number(values['__distance']?.toString())),
        metadata: JSON.parse(values['metadata']?.toString() ?? '{}') as VectorMetadata,
        ...(search.includeVectors && embedding !== undefined
          ? { vector: this._vectorOf(embedding) }
          : {}),
      };
    });
  }

  protected async countRecords(native: RedisVectorClient, collection: string): Promise<number> {
    await this._metaOf(native, collection, 'count');
    const reply = await native.sendCommand<SearchReply>([
      'FT.SEARCH',
      this._indexOf(collection),
      '*',
      'LIMIT',
      '0',
      '0',
    ]);
    return reply.total_results;
  }

  protected errorClassOf(e: unknown): VectorErrorClass | undefined {
    if (!(e instanceof Error)) {
      return undefined;
    }
    if (/^(WRONGPASS|NOAUTH|NOPERM)/.test(e.message)) {
      return VectorAuthenticationError;
    }
    if (e.message.startsWith('OOM')) {
      return VectorQuotaError;
    }
    if (e.name === 'ErrorReply' || e.name === 'SimpleError' || e.name === 'BlobError') {
      return VectorQueryError;
    }
    const code = (e as { code?: unknown }).code;
    return e.name.includes('Socket') ||
      e.name.includes('Timeout') ||
      e.name === 'ClientClosedError' ||
      e.name === 'ClientOfflineError' ||
      (typeof code === 'string' && code.startsWith('E'))
      ? VectorUnavailableError
      : undefined;
  }

  /** The index of a collection, also the key of its meta hash. */
  private _indexOf(collection: string): string {
    return `${this._prefix}${collection}`;
  }

  /** The key of a record. */
  private _keyOf(collection: string, id: string): string {
    return `${this._indexOf(collection)}:${id}`;
  }

  /**
   * The dimension and the metric of a collection.
   * @throws {VectorQueryError} when it does not exist.
   */
  private async _metaOf(
    native: RedisVectorClient,
    collection: string,
    op: string,
  ): Promise<CollectionMeta> {
    const known = this._metas.get(collection);
    if (known !== undefined) {
      return known;
    }
    const values = await native.hGetAll(this._indexOf(collection));
    const dimension = Number(values['dimension']);
    const metric = values['metric'] as VectorMetric | undefined;
    if (!Number.isInteger(dimension) || metric === undefined) {
      throw new VectorQueryError({ store: this.name, op, collection, reason: 'no-collection' });
    }
    const meta = {
      dimension,
      metric,
      fields: JSON.parse(values['fields'] ?? '{}') as Record<string, string>,
    };
    this._metas.set(collection, meta);
    return meta;
  }

  private _wrongDimension(collection: string, op: string, dimension: number): VectorQueryError {
    return new VectorQueryError({
      store: this.name,
      op,
      collection,
      dimension,
      reason: 'wrong-dimension',
    });
  }

  /** One condition in the query syntax of Redis. */
  private _conditionOf(condition: VectorCondition): string {
    const { name, op, values } = condition;
    const [first] = values as [VectorScalar];
    const field = `@${name}`;
    const one = (v: VectorScalar): string =>
      typeof v === 'number'
        ? `${field}:[${String(v)} ${String(v)}]`
        : `${field}:{${this._tagOf(v)}}`;
    const any = (): string =>
      values.every((v) => typeof v !== 'number')
        ? `${field}:{${values.map((v) => this._tagOf(v)).join(' | ')}}`
        : `(${values.map(one).join(' | ')})`;
    switch (op) {
      case 'eq':
        return one(first);
      case 'not-eq':
        return `-${one(first)}`;
      case 'in':
        return any();
      case 'not-in':
        return `-${any()}`;
      case 'gt':
        return `${field}:[(${String(first)} +inf]`;
      case 'gte':
        return `${field}:[${String(first)} +inf]`;
      case 'lt':
        return `${field}:[-inf (${String(first)}]`;
      case 'lte':
        return `${field}:[-inf ${String(first)}]`;
    }
  }

  /** A text or a boolean as a TAG value of a query, its special characters escaped. */
  private _tagOf(value: VectorScalar): string {
    return String(value).replace(TAG_SPECIALS, (c) => `\\${c}`);
  }

  /** A vector of the bytes of 32-bit floats. */
  private _vectorOf(bytes: Buffer | string): number[] {
    const buffer = typeof bytes === 'string' ? Buffer.from(bytes, 'binary') : bytes;
    const copy = new Uint8Array(buffer).buffer;
    return [...new Float32Array(copy)];
  }

  /** The distance in the form of the metric: Redis gives `1 - dot` and the squared L2. */
  private _distanceOf(metric: VectorMetric, distance: number): number {
    switch (metric) {
      case 'cosine':
        return distance;
      case 'euclidean':
        return Math.sqrt(Math.max(distance, 0));
      case 'dot':
        return distance - 1;
    }
  }
}
