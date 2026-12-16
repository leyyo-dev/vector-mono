import { type HookSet, logger, transportPolicy } from '@leyyo/core';
import type { Connection, ConnectionOptions, Table } from '@lancedb/lancedb';
import type { Bool, FixedSizeList, Float64, Schema, Utf8 } from 'apache-arrow';
import {
  VectorAuthenticationError,
  VectorQueryError,
  VectorSetup,
  VectorBase,
  VectorTimeoutError,
  VectorUnavailableError,
  type VectorCollectionShape,
  type VectorCondition,
  type VectorErrorClass,
  type VectorFieldType,
  type VectorMatch,
  type VectorMetadata,
  type VectorMetric,
  type VectorRecord,
  type VectorScalar,
  type VectorSearch,
  type VectorSettings,
  type VectorHook,
} from '@leyyo/vector';
import { VectorLanceConfig, type VectorLanceOptions } from './config/lance.config.ts';
import { lanceLibrary } from './lance-library.ts';

/**
 * The library's own options of `.native(...)`: the options of LanceDB's `connect` that no
 * environment variable carries (storage options, the read consistency interval, the session, the
 * client config of LanceDB Cloud).
 */
export type VectorLanceNative = Omit<
  Partial<ConnectionOptions>,
  'apiKey' | 'region' | 'hostOverride'
>;

/**
 * The setup of `VectorLance`: `.configure(...)`, `.native(...)` with the options of LanceDB's
 * `connect`, `.attach()`.
 */
export class VectorLanceSetup extends VectorSetup<
  VectorLance,
  VectorLanceOptions,
  VectorLanceOptions,
  VectorLanceNative
> {}

const log = logger.named('leyyo.vector.VectorLance');

/** The options of `connect` the options of the store set. */
const OWN_KEYS = ['apiKey', 'region', 'hostOverride'] as const;

/** The distance types of LanceDB. */
type LanceDistance = 'cosine' | 'l2' | 'dot';

const DISTANCES: Readonly<Record<VectorMetric, LanceDistance>> = {
  cosine: 'cosine',
  euclidean: 'l2',
  dot: 'dot',
};

const COMPARISONS = { eq: '=', gt: '>', gte: '>=', lt: '<', lte: '<=' } as const;

/** The key of the schema metadata that keeps the metric of a table. */
const METRIC_KEY = 'leyyo.vector.metric';

/** A row of a table. */
interface Row {
  readonly id: string;
  readonly vector?: ArrayLike<number> | null;
  readonly metadata?: string | null;
  readonly _distance?: number;
}

/**
 * A LanceDB store, in the process, on a folder, in memory or in object storage:
 * `VectorLance.create().configure(VECTOR_LANCE_CONFIG).attach()` reads `VECTOR_LANCE_*`,
 * `.configure({ uri: './data/vectors' })` takes the options. A collection is a
 * table (`id`, `vector`, `metadata` as JSON, a column per declared field, which filters use); its
 * schema keeps the metric.
 */
export class VectorLance extends VectorBase<Connection, VectorLanceOptions> {
  private readonly _library: VectorLanceNative;
  private readonly _distances = new Map<string, LanceDistance>();

  /** The setup of a LanceDB store. */
  static create(name?: string): VectorLanceSetup {
    return new VectorLanceSetup(
      name,
      (settings, n, library, hooks) => new VectorLance(n, settings, library, hooks),
      VectorLanceConfig,
    );
  }

  protected constructor(
    name: string,
    settings: VectorSettings<VectorLanceOptions, VectorLanceOptions>,
    library: VectorLanceNative | undefined,
    hooks?: HookSet<VectorHook>,
  ) {
    super('lance', name, settings, library, hooks);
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
  protected override toOptions(values: VectorLanceOptions): VectorLanceOptions {
    this._checkTransport(values);
    return values;
  }

  /**
   * Reports the connection to the transport policy of `@leyyo/core` (common-1660): off loopback a
   * LanceDB Cloud database (`db://`) is reached over `https://` with the certificate verified,
   * unless the store has an exception (`insecure`).
   * @throws {DeveloperError} `leyyo.core.transport.refused`, `leyyo.core.transport.no-reason`.
   */
  private _checkTransport(options: VectorLanceOptions): void {
    if (!/^db:\/\//i.test(options.uri)) {
      // A local folder, or an object store reached through its cloud SDK: no server of LanceDB.
      return;
    }
    // LanceDB Cloud is reached over https:// unless `hostOverride` names another server.
    const address = options.hostOverride ?? options.uri;
    const isTls = options.hostOverride === undefined || /^https:/i.test(options.hostOverride);
    const isUnverified =
      (this._library as Partial<ConnectionOptions>).clientConfig?.tlsConfig?.assertHostname ===
      false;
    transportPolicy.check({
      kind: 'lance',
      name: this.name,
      address,
      tls: !isTls ? 'none' : isUnverified ? 'unverified' : 'verified',
      hasCredentials: options.apiKey !== undefined,
      insecure: options.insecure,
      setting: 'VECTOR_LANCE_HOST_OVERRIDE (https://), or VECTOR_LANCE_INSECURE_REASON',
    });
  }

  protected async open(): Promise<Connection> {
    const { uri, apiKey, region, hostOverride } = this.resolved();
    const own = { apiKey, region, hostOverride };
    for (const key of OWN_KEYS) {
      if (
        own[key] !== undefined &&
        (this._library as Partial<ConnectionOptions>)[key] !== undefined
      ) {
        log.warn('an option of .native(...) is overridden by the options', {
          option: key,
          store: this.name,
        });
      }
    }
    // Loaded on the first open: an application whose store never opens never loads them.
    const { lancedb } = await lanceLibrary.load();
    const connection = await lancedb.connect(uri, {
      ...this._library,
      ...Object.fromEntries(Object.entries(own).filter(([, v]) => v !== undefined)),
    });
    await this._tablesOf(connection);
    return connection;
  }

  protected shut(native: Connection): Promise<void> {
    this._distances.clear();
    native.close();
    return Promise.resolve();
  }

  protected async check(native: Connection): Promise<void> {
    await this._tablesOf(native);
  }

  protected async existsCollection(native: Connection, collection: string): Promise<boolean> {
    return (await this._tablesOf(native)).includes(collection);
  }

  protected async makeCollection(
    native: Connection,
    collection: string,
    shape: VectorCollectionShape,
  ): Promise<void> {
    const { Field, FixedSizeList, Float32, Schema, Utf8 } = lanceLibrary.modules().arrow;
    const schema = new Schema(
      [
        new Field('id', new Utf8(), false),
        new Field(
          'vector',
          new FixedSizeList(shape.dimension, new Field('item', new Float32(), true)),
          false,
        ),
        new Field('metadata', new Utf8(), false),
        ...Object.entries(shape.fields).map(
          ([name, type]) => new Field(name, this._arrowTypeOf(type), true),
        ),
      ],
      new Map([[METRIC_KEY, DISTANCES[shape.metric]]]),
    );
    await native.createEmptyTable(collection, schema);
    this._distances.set(collection, DISTANCES[shape.metric]);
  }

  protected async removeCollection(native: Connection, collection: string): Promise<void> {
    this._distances.delete(collection);
    await native.dropTable(collection);
  }

  protected async upsertRecords(
    native: Connection,
    collection: string,
    records: readonly VectorRecord[],
  ): Promise<void> {
    await this._withTable(native, collection, async (table) => {
      const fields = (await table.schema()).fields
        .map((f) => f.name)
        .filter((f) => f !== 'id' && f !== 'vector' && f !== 'metadata');
      const dimension = this._dimensionOf(await table.schema());
      const wrong = records.find((r) => r.vector.length !== dimension);
      if (wrong !== undefined) {
        throw new VectorQueryError({
          connection: this.name,
          driver: this.tech,
          op: 'upsert',
          collection,
          dimension: wrong.vector.length,
          reason: 'wrong-dimension',
        });
      }
      const rows = records.map((r) => ({
        id: r.id,
        vector: [...r.vector],
        metadata: JSON.stringify(r.metadata ?? {}),
        ...Object.fromEntries(fields.map((f) => [f, r.metadata?.[f] ?? null])),
      }));
      await table.mergeInsert('id').whenMatchedUpdateAll().whenNotMatchedInsertAll().execute(rows);
    });
  }

  protected async fetchRecords(
    native: Connection,
    collection: string,
    ids: readonly string[],
  ): Promise<VectorRecord[]> {
    return this._withTable(native, collection, async (table) => {
      const rows = (await table
        .query()
        .where(`id IN (${ids.map((i) => this._literalOf(i)).join(', ')})`)
        .select(['id', 'vector', 'metadata'])
        // Every id at most once, so the read is never cut by a default limit.
        .limit(ids.length)
        .toArray()) as Row[];
      return rows.map((r) => this._recordOf(r));
    });
  }

  protected async deleteRecords(
    native: Connection,
    collection: string,
    ids: readonly string[],
  ): Promise<void> {
    await this._withTable(native, collection, (table) =>
      table.delete(`id IN (${ids.map((i) => this._literalOf(i)).join(', ')})`),
    );
  }

  protected async searchRecords(
    native: Connection,
    collection: string,
    search: VectorSearch,
  ): Promise<VectorMatch[]> {
    return this._withTable(native, collection, async (table) => {
      const distance = await this._distanceTypeOf(table, collection);
      let query = table
        .vectorSearch([...search.vector])
        .distanceType(distance)
        .limit(search.limit)
        .select(search.includeVectors ? ['id', 'metadata', 'vector'] : ['id', 'metadata']);
      if (search.filter.length > 0) {
        query = query.where(search.filter.map((c) => this._conditionOf(c)).join(' AND '));
      }
      const rows = (await query.toArray()) as Row[];
      return rows.map((r) => {
        const { id, vector, metadata } = this._recordOf(r);
        return {
          id,
          distance: this._distanceOf(distance, r._distance ?? 0),
          metadata: metadata ?? {},
          ...(search.includeVectors ? { vector } : {}),
        };
      });
    });
  }

  protected async countRecords(native: Connection, collection: string): Promise<number> {
    return this._withTable(native, collection, (table) => table.countRows());
  }

  /**
   * Runs `work` on the table of a collection and closes the table after it, so its native
   * resources are freed at once instead of whenever it is collected.
   */
  private async _withTable<T>(
    native: Connection,
    collection: string,
    work: (table: Table) => Promise<T>,
  ): Promise<T> {
    const table = await native.openTable(collection);
    try {
      return await work(table);
    } finally {
      if (table.isOpen()) {
        table.close();
      }
    }
  }

  protected errorClassOf(e: unknown): VectorErrorClass | undefined {
    if (!(e instanceof Error)) {
      return undefined;
    }
    if (
      /not found|does not exist|No field named|Schema error|Invalid|dimension|parse/i.test(
        e.message,
      )
    ) {
      return VectorQueryError;
    }
    if (/permission|access denied|unauthori[sz]ed|forbidden/i.test(e.message)) {
      return VectorAuthenticationError;
    }
    // A remote call that ran out of time fails the call only; the connection stays up.
    if (/timed? ?out|deadline/i.test(e.message)) {
      return VectorTimeoutError;
    }
    return /connect|unavailable|No such file|IO error/i.test(e.message)
      ? VectorUnavailableError
      : undefined;
  }

  /** The names of every table, all pages of the listing. */
  private async _tablesOf(native: Connection): Promise<string[]> {
    const names: string[] = [];
    for await (const name of native.listTables()) {
      names.push(name);
    }
    return names;
  }

  private _arrowTypeOf(type: VectorFieldType): Utf8 | Float64 | Bool {
    const { Bool, Float64, Utf8 } = lanceLibrary.modules().arrow;
    switch (type) {
      case 'string':
        return new Utf8();
      case 'number':
        return new Float64();
      case 'boolean':
        return new Bool();
    }
  }

  /** The dimension of a table's vector column. */
  private _dimensionOf(schema: Schema): number {
    const type = schema.fields.find((f) => f.name === 'vector')?.type as FixedSizeList | undefined;
    return type?.listSize ?? 0;
  }

  /** The distance type of a table, from its schema. */
  private async _distanceTypeOf(table: Table, collection: string): Promise<LanceDistance> {
    const known = this._distances.get(collection);
    if (known !== undefined) {
      return known;
    }
    const found = ((await table.schema()).metadata.get(METRIC_KEY) ?? 'l2') as LanceDistance;
    this._distances.set(collection, found);
    return found;
  }

  /** A record of a row. */
  private _recordOf(row: Row): VectorRecord {
    return {
      id: row.id,
      vector: row.vector === null || row.vector === undefined ? [] : Array.from(row.vector),
      metadata: JSON.parse(row.metadata ?? '{}') as VectorMetadata,
    };
  }

  /** A value as an SQL literal of DataFusion. */
  private _literalOf(value: VectorScalar): string {
    return typeof value === 'string' ? `'${value.replaceAll("'", "''")}'` : String(value);
  }

  /** One condition on a declared column, in DataFusion's SQL. */
  private _conditionOf(condition: VectorCondition): string {
    const { name, op, values } = condition;
    const column = `\`${name}\``;
    const list = values.map((v) => this._literalOf(v)).join(', ');
    const first = this._literalOf(values[0] ?? '');
    switch (op) {
      case 'not-eq':
        return `(${column} IS NULL OR ${column} <> ${first})`;
      case 'in':
        return `${column} IN (${list})`;
      case 'not-in':
        return `(${column} IS NULL OR ${column} NOT IN (${list}))`;
      case 'eq':
      case 'gt':
      case 'gte':
      case 'lt':
      case 'lte':
        return `${column} ${COMPARISONS[op]} ${first}`;
    }
  }

  /** The distance in the form of the metric: LanceDB gives the squared L2 and `1 - dot`. */
  private _distanceOf(distance: LanceDistance, value: number): number {
    switch (distance) {
      case 'cosine':
        return value;
      case 'l2':
        return Math.sqrt(Math.max(value, 0));
      case 'dot':
        return value - 1;
    }
  }
}
