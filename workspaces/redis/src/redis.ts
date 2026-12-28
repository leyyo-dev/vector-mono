import { DeveloperError, type HookSet } from '@leyyo/core';
import { cache, CacheQuotaError, CacheServerError, CacheUnavailableError } from '@leyyo/cache';
import {
  CacheRedis,
  redisSingleServer,
  type CacheRedisSetup,
  type RedisClient,
} from '@leyyo/cache-redis';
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
import { VectorRedisConfig, type VectorRedisOptions } from './config/redis.config.ts';
import { redisErrors } from '@leyyo/util-redis';

/** The options of node-redis's `createClient`, as `@leyyo/cache-redis` takes them. */
export type RedisClientOptions = Parameters<CacheRedisSetup['native']>[0];

/** The node-redis client of a Redis vector store. */
export type RedisVectorClient = RedisClient;

/** The default of `timeoutMs`. */
const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * The setup of `VectorRedis`: `.configure(...)`, `.native(...)` with the options of node-redis for
 * a connection of its own, `.attach()`.
 */
export class VectorRedisSetup extends VectorSetup<
  VectorRedis,
  VectorRedisOptions,
  VectorRedisOptions,
  RedisClientOptions
> {}

/** The key segment of the markers, after the key prefix: `vector:leyyo_vector_markers:<key>`. */
const MARKERS = 'leyyo_vector_markers';

/**
 * Changes or removes a marker only while it holds the value expected (`ARGV[1]`): `ARGV[2]` is the
 * new value, none removes it. Redis runs a script as one command, so nothing comes in between.
 */
const COMPARE_AND_SET = `if redis.call('GET', KEYS[1]) ~= ARGV[1] then
  return 0
end
if #ARGV == 1 then
  redis.call('DEL', KEYS[1])
else
  redis.call('SET', KEYS[1], ARGV[2])
end
return 1`;

/** What the meta hash of a collection holds. */
interface CollectionMeta {
  readonly dimension: number;
  readonly metric: VectorMetric;
  readonly fields: Readonly<Record<string, string>>;
  /** Whether its texts are indexed in their case; not so in a collection of an older driver. */
  readonly isExact: boolean;
}

/** The fields of the hash of a record that the driver writes itself. */
const OWN_FIELDS: readonly string[] = ['id', 'embedding', 'metadata'];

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

/**
 * Collections in Redis with its query engine (Redis 8, or Redis Stack), on a connection of
 * `@leyyo/cache-redis`: `VectorRedis.create().configure(VECTOR_REDIS_CONFIG).attach()` reads
 * `VECTOR_REDIS_*`, `.configure({ url })` takes the options. At bootstrap it shares an attached
 * `CacheRedis` with the same `url` and `prefix` (and no `.native(...)`), or opens one of its own,
 * which it closes with itself. It runs on one Redis server only: a cluster or a proxy, shared or
 * its own, is the developer error `leyyo.cache.redis.not-single-server` at the start. A record is the hash `vector:<collection>:<id>` with its vector as
 * 32-bit floats and its metadata as JSON; the declared fields are indexed too, and filters use them
 * only. The collection is the index `vector:<collection>` with the hash of the same name keeping its
 * dimension and metric. Redis keeps data in memory: use a Redis kept for it, with persistence.
 */
export class VectorRedis extends VectorBase<RedisVectorClient, VectorRedisOptions> {
  private readonly _library: RedisClientOptions | undefined;
  private readonly _metas = new Map<string, CollectionMeta>();
  /**
   * The connection of `@leyyo/cache-redis` behind each client it opened, its own or a shared one. A client that opened after
   * the timeout of connect stays here until `shut` closes it, so it never takes the live one's place.
   */
  private readonly _opened = new Map<
    RedisVectorClient,
    { readonly connection: CacheRedis; readonly isOwned: boolean }
  >();

  /** The setup of a Redis vector store. */
  static create(name?: string): VectorRedisSetup {
    return new VectorRedisSetup(
      name,
      (settings, n, library, hooks) => new VectorRedis(n, settings, library, hooks),
      VectorRedisConfig,
    );
  }

  protected constructor(
    name: string,
    settings: VectorSettings<VectorRedisOptions, VectorRedisOptions>,
    library: RedisClientOptions | undefined,
    hooks?: HookSet<VectorHook>,
  ) {
    super('redis', name, settings, library, hooks);
    this._library = library;
  }

  /** The connection of `@leyyo/cache-redis` it works on, its own or a shared one, once it is open. */
  get connection(): CacheRedis | undefined {
    if (!this.isConnected) {
      return undefined;
    }
    const live = this.native;
    for (const [opened, entry] of this._opened) {
      if (this.clientOf(opened) === live) {
        return entry.connection;
      }
    }
    return undefined;
  }

  /**
   * Shares an attached cache connection with the same parameters, or opens one of its own, and
   * checks that it runs on one Redis server: the Query Engine does not span the shards of a Redis
   * Cluster, and a proxy does not pass its commands.
   * @throws {DeveloperError} `leyyo.vector.ambiguous-share` when several attached connections
   * match.
   * @throws {DeveloperError} `leyyo.cache.redis.not-single-server` when the shared connection is
   * set up with `.cluster()` or `.proxy()`, or the server is a cluster node or a proxy.
   */
  protected async open(): Promise<RedisVectorClient> {
    const { url, prefix, insecure, commandTimeoutMs } = this.resolved();
    const user = { area: 'vector', name: this.name };
    // Its own connection asks the server what it is before it opens (`@leyyo/cache-redis`).
    const setup = CacheRedis.create(this.name)
      .configure({ url, prefix, insecure, commandTimeoutMs })
      .singleServer(user);
    const own = (this._library === undefined ? setup : setup.native(this._library)).$leyyo.build();
    const attached = cache.list().filter((c): c is CacheRedis => c instanceof CacheRedis);
    const shared = this.shareOf(own, attached, 'cache');
    if (shared !== undefined) {
      // What the setup says comes first, before anything connects.
      redisSingleServer.assertShareable(shared, user);
      // A shared connection may not be open yet when this store starts first; opening it again is
      // nothing, and its own host closes it.
      await shared.connect();
      // Then what the server answers. The connection is set up as a single server (checked
      // above), so its client is a single one.
      await redisSingleServer.verify(shared.native as RedisClient, user);
    } else {
      try {
        await own.connect();
        await own.native.ping();
      } catch (e) {
        await own.close();
        throw e;
      }
    }
    const connection = shared ?? own;
    // Both checks above guarantee a single server, so the client is a single one.
    const native = connection.native as RedisClient;
    this._opened.set(native, { connection, isOwned: shared === undefined });
    return native;
  }

  /** A single Redis answers one command at a time: a longer call has lost its connection. */
  protected override get callTimeoutMs(): number | undefined {
    const timeoutMs = this.resolved().timeoutMs ?? DEFAULT_TIMEOUT_MS;
    return timeoutMs > 0 ? timeoutMs : undefined;
  }

  /**
   * node-redis waits for the answer of a sent command for good, and the time limit of
   * `@leyyo/cache-redis` holds for its own commands only: a ping of it that gets no answer either
   * makes it replace the client.
   */
  protected override callTimedOut(op: string): void {
    if (op !== 'connect') {
      void this.connection?.ping().catch(() => undefined);
    }
  }

  protected async shut(native: RedisVectorClient): Promise<void> {
    // A late client of a shared connection is the live one's connection too: it stays open.
    if (this.isConnected && this._opened.get(native)?.connection === this.connection) {
      return;
    }
    const opened = this._opened.get(native);
    this._opened.delete(native);
    if (!this.isConnected) {
      this._metas.clear();
    }
    if (opened?.isOwned === true) {
      await opened.connection.close();
    }
  }

  /**
   * The current client of the connection behind `native`: `@leyyo/cache-redis` replaces the client
   * of a connection whose command ran out of time and closes the old one, so the client `open`
   * gave is never kept; every call reads it from the connection. The one `open` gave once the
   * connection is closed.
   */
  protected override clientOf(native: RedisVectorClient): RedisVectorClient {
    const connection = this._opened.get(native)?.connection;
    if (connection === undefined) {
      return native;
    }
    try {
      // Opened as a single server (checked in open), so its client is a single one.
      return connection.native as RedisClient;
    } catch (e) {
      // `leyyo.cache.not-open`: the connection was closed; its old client answers with its error.
      if (e instanceof DeveloperError) {
        return native;
      }
      throw e;
    }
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
    const reserved = Object.keys(shape.fields).find((name) => OWN_FIELDS.includes(name));
    if (reserved !== undefined) {
      throw new DeveloperError(
        'leyyo.vector.redis.reserved-field',
        `The field ${reserved} is the driver's own`,
        {
          connection: this.name,
          driver: this.tech,
          collection,
          field: reserved,
          hint: 'A record is one Redis hash: the driver keeps its id, vector and metadata in the fields id, embedding and metadata, so a filter field cannot take one of these names.',
          fix: 'Give the filter field another name, such as doc_id for id. Metadata that no filter uses may keep the name.',
        },
      );
    }
    const index = this._indexOf(collection);
    // A TAG keeps a text whole: the unit separator never shows in metadata. Without CASESENSITIVE
    // Redis lowers it, and `eq 'acme'` finds `Acme` too.
    const fields = Object.entries(shape.fields).flatMap(([name, type]) =>
      FIELD_TYPES[type] === 'TAG'
        ? [name, 'TAG', 'SEPARATOR', '\u001f', 'CASESENSITIVE']
        : [name, 'NUMERIC'],
    );
    await native.sendCommand([
      'FT.CREATE',
      index,
      'ON',
      'HASH',
      'PREFIX',
      '1',
      `${index}:`,
      // A new collection has no records. The scan for them runs in the background, and a record
      // written meanwhile is indexed twice and is missing from the searches in between.
      'SKIPINITIALSCAN',
      'SCHEMA',
      'id',
      'TAG',
      'CASESENSITIVE',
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
      exact: '1',
    });
    this._metas.set(collection, {
      dimension: shape.dimension,
      metric: shape.metric,
      fields: shape.fields,
      isExact: true,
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
      throw this.queryError(collection, 'upsert', 'wrong-dimension', {
        dimension: wrong.vector.length,
      });
    }
    const multi = native.multi();
    for (const record of records) {
      const key = this._keyOf(collection, record.id);
      const metadata = record.metadata ?? {};
      multi.del(key);
      multi.hSet(key, {
        ...Object.fromEntries(Object.entries(metadata).map(([k, v]) => [k, String(v)])),
        // The driver's own fields last: metadata named as one of them stays in `metadata` only.
        id: record.id,
        embedding: Buffer.from(new Float32Array(record.vector).buffer),
        metadata: JSON.stringify(metadata),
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
      throw this.queryError(collection, 'query', 'wrong-dimension', {
        dimension: search.vector.length,
      });
    }
    // Redis finds nothing for a field it does not index; the base's rule is an error.
    const undeclared = search.filter.find((c) => meta.fields[c.name] === undefined);
    if (undeclared !== undefined) {
      throw new VectorQueryError({
        connection: this.name,
        driver: this.tech,
        op: 'query',
        collection,
        field: undeclared.name,
        reason: 'undeclared-field',
      });
    }
    // An index of an older driver lowers its texts: a filter on one would find the records of others.
    const inexact = meta.isExact
      ? undefined
      : search.filter.find((c) => c.values.some((v) => typeof v === 'string'));
    if (inexact !== undefined) {
      throw this.queryError(collection, 'query', 'inexact-field', { field: inexact.name });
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

  /**
   * Reads the marker's string key; Redis answers every read with the latest write. A marker is a
   * plain string, never a hash, so no vector index (`ON HASH`) takes it in.
   */
  protected override async readMarker(
    native: RedisVectorClient,
    key: string,
  ): Promise<string | undefined> {
    const value = await native.sendCommand<string | null>(['GET', this._markerKeyOf(key)]);
    return value ?? undefined;
  }

  /**
   * Writes a marker atomically: a create is `SET NX`, which only one taker of a key wins; a change
   * or a removal runs `COMPARE_AND_SET`, a Lua script Redis runs as one command, so no other write
   * comes between its read and its write.
   */
  protected override async writeMarkerIf(
    native: RedisVectorClient,
    key: string,
    expected: string | undefined,
    next: string | undefined,
  ): Promise<boolean> {
    const name = this._markerKeyOf(key);
    if (expected === undefined) {
      if (next === undefined) {
        return (await native.sendCommand<number>(['EXISTS', name])) === 0;
      }
      return (await native.sendCommand<string | null>(['SET', name, next, 'NX'])) !== null;
    }
    const written = await native.sendCommand<number>([
      'EVAL',
      COMPARE_AND_SET,
      '1',
      name,
      expected,
      ...(next === undefined ? [] : [next]),
    ]);
    return written === 1;
  }

  protected errorClassOf(e: unknown): VectorErrorClass | undefined {
    // The connection is one of `@leyyo/cache-redis`, whose connect fails with an error of the
    // cache; the error of node-redis below it says what happened.
    const isCache =
      e instanceof CacheUnavailableError ||
      e instanceof CacheServerError ||
      e instanceof CacheQuotaError;
    // One classification of node-redis's failures for every driver on Redis (@leyyo/util-redis).
    const cls = redisErrors.classOf<VectorErrorClass>(isCache ? (e.$causes[0] ?? e) : e, {
      authentication: VectorAuthenticationError,
      quota: VectorQuotaError,
      query: VectorQueryError,
      timeout: VectorTimeoutError,
      unavailable: VectorUnavailableError,
    });
    return cls ?? (isCache ? VectorUnavailableError : undefined);
  }

  /** The index of a collection, also the key of its meta hash. */
  private _indexOf(collection: string): string {
    return `${this.resolved().keyPrefix ?? 'vector:'}${collection}`;
  }

  /** The key of a marker. */
  private _markerKeyOf(key: string): string {
    return `${this.resolved().keyPrefix ?? 'vector:'}${MARKERS}:${key}`;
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
      throw new VectorQueryError({
        connection: this.name,
        driver: this.tech,
        op,
        collection,
        reason: 'no-collection',
      });
    }
    const meta = {
      dimension,
      metric,
      fields: JSON.parse(values['fields'] ?? '{}') as Record<string, string>,
      isExact: values['exact'] === '1',
    };
    this._metas.set(collection, meta);
    return meta;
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
