import type { QdrantClient, QdrantClientParams, Schemas } from '@qdrant/js-client-rest';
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
  type VectorSearch,
  type VectorSettings,
  VectorSetup,
  VectorTimeoutError,
  VectorUnavailableError,
  vectorDriverTool,
} from '@leyyo/vector';
import { VectorQdrantConfig, type VectorQdrantOptions } from './config/qdrant.config.ts';
import { qdrantLibrary } from './qdrant-library.ts';
import { uuidV5 } from './uuid-v5.ts';

/**
 * The library's own options of `.native(...)`: the client's request timeout, headers, connections,
 * the version check. The address and the API key are the options'.
 */
export type VectorQdrantNative = Omit<
  QdrantClientParams,
  'url' | 'host' | 'port' | 'https' | 'prefix' | 'apiKey'
>;

/**
 * The setup of `VectorQdrant`: `.configure(...)`, `.native(...)` with the options of the client,
 * `.attach()`.
 */
export class VectorQdrantSetup extends VectorSetup<
  VectorQdrant,
  VectorQdrantOptions,
  VectorQdrantOptions,
  VectorQdrantNative
> {}

const log = logger.named('leyyo.vector.VectorQdrant');

/** The keys of the client's options that the options of the store set. */
const OWN_KEYS = ['url', 'host', 'port', 'https', 'prefix', 'apiKey'] as const;

/** The payload key that keeps the id of a record; a metadata field never starts with `_`. */
const ID_KEY = '_id';

/** The namespace of the UUIDs made from ids that are not UUIDs (UUID v5). */
const NAMESPACE = '6f1c2a4e-8b3d-4f5a-9c7e-1d2b3a4c5d6e';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DISTANCES: Readonly<Record<VectorMetric, Schemas['Distance']>> = {
  cosine: 'Cosine',
  euclidean: 'Euclid',
  dot: 'Dot',
};

const INDEXES = { string: 'keyword', number: 'float', boolean: 'bool' } as const;

const MESSAGE_STATUS = /^Unexpected Response: (\d{3})/;

/**
 * A Qdrant store: `VectorQdrant.create().configure(VECTOR_QDRANT_CONFIG).attach()` reads
 * `VECTOR_QDRANT_*`, `.configure({ url, apiKey })` takes the options. A collection is a Qdrant
 * collection; the declared fields get payload indexes. Qdrant takes UUIDs or numbers as ids, so
 * another id becomes a UUID v5 of it and is kept in the payload; a `cosine` collection keeps its
 * vectors at unit length, so they come back normalized.
 */
export class VectorQdrant extends VectorBase<QdrantClient, VectorQdrantOptions> {
  private readonly _library: VectorQdrantNative;

  /** The setup of a Qdrant store. */
  static create(name?: string): VectorQdrantSetup {
    return new VectorQdrantSetup(
      name,
      (settings, n, library, hooks) => new VectorQdrant(n, settings, library, hooks),
      VectorQdrantConfig,
    );
  }

  protected constructor(
    name: string,
    settings: VectorSettings<VectorQdrantOptions, VectorQdrantOptions>,
    library: VectorQdrantNative | undefined,
    hooks?: HookSet<VectorHook>,
  ) {
    super('qdrant', name, settings, library, hooks);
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
  protected override toOptions(values: VectorQdrantOptions): VectorQdrantOptions {
    this._checkTransport(values);
    return values;
  }

  /**
   * Reports the connection to the transport policy of `@leyyo/core` (common-1660): off loopback the
   * `url` is `https://`, unless the store has an exception (`insecure`).
   * @throws {DeveloperError} `leyyo.core.transport.refused`, `leyyo.core.transport.no-reason`.
   */
  private _checkTransport(options: VectorQdrantOptions): void {
    transportPolicy.check({
      kind: 'qdrant',
      name: this.name,
      address: options.url,
      tls: /^https:/i.test(options.url) ? 'verified' : 'none',
      hasCredentials: options.apiKey !== undefined,
      insecure: options.insecure,
      setting: 'VECTOR_QDRANT_URL (https://), or VECTOR_QDRANT_INSECURE_REASON',
    });
  }

  /** Creates the client; the url and the API key of the options win over `.native(...)`. */
  protected async open(): Promise<QdrantClient> {
    const { url, apiKey } = this.resolved();
    for (const key of OWN_KEYS) {
      if ((this._library as QdrantClientParams)[key] !== undefined) {
        log.warn('an option of .native(...) is overridden by the options', {
          option: key,
          store: this.name,
        });
      }
    }
    // Only the url of the options gives the address: the client refuses a url with a host.
    const library = Object.fromEntries(
      Object.entries(this._library).filter(([k]) => !(OWN_KEYS as readonly string[]).includes(k)),
    ) as VectorQdrantNative;
    // The request is aborted when the call gives up, so the client never waits on past the limit
    // (the client's own default is 5 minutes); `.native(...)` may set its own.
    const timeout = this.callTimeoutMs;
    // Loaded on the first open: an application whose store never opens never loads it.
    const { QdrantClient } = await qdrantLibrary.load();
    const client = new QdrantClient({
      checkCompatibility: false,
      ...(timeout === undefined ? {} : { timeout }),
      ...library,
      url,
      ...(apiKey === undefined ? {} : { apiKey }),
    });
    await client.getCollections();
    return client;
  }

  protected shut(): Promise<void> {
    return Promise.resolve();
  }

  protected async check(native: QdrantClient): Promise<void> {
    await native.getCollections();
  }

  protected async existsCollection(native: QdrantClient, collection: string): Promise<boolean> {
    return (await native.collectionExists(collection)).exists;
  }

  protected async makeCollection(
    native: QdrantClient,
    collection: string,
    shape: VectorCollectionShape,
  ): Promise<void> {
    await native.createCollection(collection, {
      vectors: { size: shape.dimension, distance: DISTANCES[shape.metric] },
    });
    for (const [field, type] of Object.entries(shape.fields)) {
      await native.createPayloadIndex(collection, {
        field_name: field,
        field_schema: INDEXES[type],
        wait: true,
      });
    }
  }

  protected async removeCollection(native: QdrantClient, collection: string): Promise<void> {
    await native.deleteCollection(collection);
  }

  protected async upsertRecords(
    native: QdrantClient,
    collection: string,
    records: readonly VectorRecord[],
  ): Promise<void> {
    await native.upsert(collection, {
      wait: true,
      points: records.map((r) => ({
        id: this._pointIdOf(r.id),
        vector: [...r.vector],
        payload: { ...r.metadata, [ID_KEY]: r.id },
      })),
    });
  }

  protected async fetchRecords(
    native: QdrantClient,
    collection: string,
    ids: readonly string[],
  ): Promise<VectorRecord[]> {
    const points = await native.retrieve(collection, {
      ids: ids.map((i) => this._pointIdOf(i)),
      with_payload: true,
      with_vector: true,
    });
    return points.map((p) => {
      const { id, metadata } = this._recordOf(p.payload);
      return { id, vector: this._vectorOf(p.vector), metadata };
    });
  }

  protected async deleteRecords(
    native: QdrantClient,
    collection: string,
    ids: readonly string[],
  ): Promise<void> {
    await native.delete(collection, { wait: true, points: ids.map((i) => this._pointIdOf(i)) });
  }

  protected async searchRecords(
    native: QdrantClient,
    collection: string,
    search: VectorSearch,
  ): Promise<VectorMatch[]> {
    const info = await native.getCollection(collection);
    const params = info.config.params.vectors;
    const distance =
      params !== undefined && 'distance' in params
        ? (params.distance as Schemas['Distance'])
        : 'Cosine';
    const result = await native.query(collection, {
      query: [...search.vector],
      limit: search.limit,
      with_payload: true,
      with_vector: search.includeVectors,
      ...(search.filter.length === 0 ? {} : { filter: this._filterOf(search.filter) }),
    });
    return result.points.map((p) => {
      const { id, metadata } = this._recordOf(p.payload);
      return {
        id,
        distance: this._distanceOf(distance, p.score),
        metadata,
        ...(search.includeVectors ? { vector: this._vectorOf(p.vector) } : {}),
      };
    });
  }

  protected async countRecords(native: QdrantClient, collection: string): Promise<number> {
    return (await native.count(collection, { exact: true })).count;
  }

  protected errorClassOf(e: unknown): VectorErrorClass | undefined {
    if (!(e instanceof Error)) {
      return undefined;
    }
    if (e.name === 'QdrantClientTimeoutError' || e.name === 'TimeoutError') {
      return VectorTimeoutError;
    }
    if (e.name === 'QdrantClientResourceExhaustedError') {
      return VectorQuotaError;
    }
    const status = this._statusOf(e);
    if (status === undefined) {
      // fetch failed: the server could not be reached. Any other TypeError is a mistake.
      return vectorDriverTool.isFetchFailure(e) ? VectorUnavailableError : undefined;
    }
    if (status === 401 || status === 403) {
      return VectorAuthenticationError;
    }
    if (status === 408 || status === 504) {
      return VectorTimeoutError;
    }
    if (status === 429) {
      return VectorQuotaError;
    }
    if (status >= 400 && status < 500) {
      return VectorQueryError;
    }
    // A gateway that cannot reach Qdrant (502) or a node that is not ready (503) is down; any other
    // 5xx is an answer of the server, a VectorDatabaseError that leaves the connection up.
    return status === 502 || status === 503 ? VectorUnavailableError : undefined;
  }

  /** The HTTP status of an error of the client. */
  private _statusOf(e: Error): number | undefined {
    const status = (e as { status?: unknown }).status;
    if (typeof status === 'number') {
      return status;
    }
    const found = MESSAGE_STATUS.exec(e.message)?.[1];
    return found === undefined ? undefined : Number(found);
  }

  /** The conditions in Qdrant's form. */
  private _filterOf(filter: readonly VectorCondition[]): Schemas['Filter'] {
    const must: Schemas['Condition'][] = [];
    const mustNot: Schemas['Condition'][] = [];
    for (const { name, op, values } of filter) {
      const matches = values.map((v) => ({ key: name, match: { value: v } }));
      const [first] = values;
      switch (op) {
        case 'eq':
          must.push(...matches);
          break;
        case 'not-eq':
        case 'not-in':
          mustNot.push(...matches);
          break;
        case 'in':
          must.push({ should: matches });
          break;
        case 'gt':
        case 'gte':
        case 'lt':
        case 'lte':
          must.push({ key: name, range: { [op]: first as number } });
          break;
      }
    }
    return { must, must_not: mustNot };
  }

  /** The distance of a score, lower is closer. */
  private _distanceOf(distance: Schemas['Distance'], score: number): number {
    switch (distance) {
      case 'Cosine':
        return 1 - score;
      case 'Dot':
        return -score;
      case 'Euclid':
      case 'Manhattan':
        return score;
    }
  }

  /** The id of the record and its metadata, from a payload. */
  private _recordOf(payload: Schemas['Payload'] | null | undefined): {
    id: string;
    metadata: VectorMetadata;
  } {
    const { [ID_KEY]: id, ...metadata } = payload ?? {};
    return { id: String(id), metadata: metadata as VectorMetadata };
  }

  /** A plain vector of what Qdrant gives. */
  private _vectorOf(vector: unknown): number[] {
    return Array.isArray(vector) ? (vector as number[]) : [];
  }

  /** The point id of a record id: itself for a UUID, a UUID v5 of it otherwise. */
  private _pointIdOf(id: string): string {
    if (UUID.test(id)) {
      return id.toLowerCase();
    }
    return uuidV5.of(NAMESPACE, id);
  }
}
