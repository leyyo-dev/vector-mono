import { DeveloperError, type HookSet } from '@leyyo/core';
import {
  SQL_TIMEOUT_DEFAULTS,
  SqlAuthenticationError,
  SqlDuplicateError,
  SqlIntegrityError,
  SqlQueryError,
  SqlUnavailableError,
  sqls,
} from '@leyyo/sql';
import { SqlPostgres, type SqlPostgresOptions } from '@leyyo/sql-postgres';
import {
  VectorAuthenticationError,
  VectorBase,
  type VectorCollectionShape,
  type VectorCondition,
  VectorDatabaseError,
  vectorDriverTool,
  type VectorErrorClass,
  type VectorHook,
  type VectorMatch,
  type VectorMetadata,
  type VectorMetric,
  VectorQueryError,
  type VectorRecord,
  type VectorSearch,
  type VectorSettings,
  VectorSetup,
  VectorTimeoutError,
  VectorUnavailableError,
} from '@leyyo/vector';
import { VectorPostgresConfig, type VectorPostgresOptions } from './config/postgres.config.ts';

/** The pg pool of a PostgreSQL database. */
type PgPool = SqlPostgres['native'];

/** The setup of `VectorPostgres`: `.configure(...)` and `.attach()`; it takes no `.native(...)`. */
export class VectorPostgresSetup extends VectorSetup<VectorPostgres, VectorPostgresOptions> {}

/**
 * SQLSTATEs of a statement that ran out of time: canceled by `statement_timeout` (57014), a lock
 * not available in time (55P03), a deadlock (40P01).
 */
const TIMEOUT_STATES = new Set(['57014', '55P03', '40P01']);

/** The error classes of `@leyyo/sql`, as the classes of this package. */
const SQL_CLASSES: readonly (readonly [unknown, VectorErrorClass])[] = [
  [SqlUnavailableError, VectorUnavailableError],
  [SqlAuthenticationError, VectorAuthenticationError],
  [SqlQueryError, VectorQueryError],
  // The package has no conflict class: a duplicate key and a failed integrity rule are both
  // faults of the statement.
  [SqlDuplicateError, VectorQueryError],
  [SqlIntegrityError, VectorQueryError],
];

/** The table of the markers, beside the collection tables in the schema. */
const MARKERS = 'leyyo_vector_markers';

/** SQLSTATE of a table made at the same time by another session: `duplicate_table`. */
const DUPLICATE_TABLE = '42P07';

/**
 * SQLSTATE `unique_violation`: two sessions running `CREATE TABLE IF NOT EXISTS` at once can both
 * pass the check, and the later one fails on the catalog's unique index of the type name.
 */
const UNIQUE_VIOLATION = '23505';

/** The distance operator and the index operator class of each metric. */
const METRICS: Readonly<Record<VectorMetric, { operator: string; ops: string }>> = {
  cosine: { operator: '<=>', ops: 'vector_cosine_ops' },
  euclidean: { operator: '<->', ops: 'vector_l2_ops' },
  dot: { operator: '<#>', ops: 'vector_ip_ops' },
};

const RANGES = { gt: '>', gte: '>=', lt: '<', lte: '<=' } as const;

/** The most dimensions of a `vector` column an HNSW index takes. */
const MAX_HNSW_DIMENSION = 2000;

/** The `hnsw.ef_search` of pgvector by default; a search sets it to its limit when that is more. */
const DEFAULT_EF_SEARCH = 40;

/** A client of the pool, for the statements of one transaction. */
type PgClient = Pick<PgPool, 'query'> & { release(): void };

/** What the comment of a collection table holds. */
interface TableComment {
  readonly leyyo: 'vector';
  readonly metric: VectorMetric;
}

/** A row of a collection table. */
interface Row {
  readonly id: string;
  readonly embedding?: string;
  readonly metadata: VectorMetadata;
  readonly distance?: number;
}

/** A vector in pgvector's text form: `[1,0,0]`. */
function vectorText(vector: readonly number[]): string {
  return `[${vector.join(',')}]`;
}

/**
 * Collections in PostgreSQL tables with pgvector, over a connection of `@leyyo/sql-postgres`:
 * `VectorPostgres.create().configure(VECTOR_POSTGRES_CONFIG).attach()` reads `VECTOR_POSTGRES_*`,
 * `.configure({ host, database, user, password, schema })` takes the options. At bootstrap it
 * shares an attached `SqlPostgres` with the same connection parameters (and no `.native(...)`), or
 * opens one of its own, which it closes with itself. A collection is a table (`id text`,
 * `embedding vector(n)`, `metadata jsonb`) with an HNSW index for its metric, which its comment
 * keeps; filters run on the JSON of the metadata. Creating a collection creates the `vector`
 * extension when it is missing, all in one transaction, and refuses more than 2000 dimensions (the
 * most an HNSW index takes). A search sets `hnsw.ef_search` to its limit (40 at least) and, with a
 * filter on pgvector 0.8 or later, `hnsw.iterative_scan`, so it finds as many records as it asks.
 */
export class VectorPostgres extends VectorBase<PgPool, VectorPostgresOptions> {
  private readonly _metrics = new Map<string, VectorMetric>();
  /**
   * The connection of `@leyyo/sql-postgres` behind each client it opened, its own or a shared one. A client that opened after
   * the timeout of connect stays here until `shut` closes it, so it never takes the live one's place.
   */
  private readonly _opened = new Map<
    PgPool,
    { readonly database: SqlPostgres; readonly isOwned: boolean }
  >();
  /** Whether the server's pgvector has iterative index scans (0.8 or later); asked once. */
  private _hasIterativeScan: boolean | undefined;

  /** The setup of a PostgreSQL vector store. */
  static create(name?: string): VectorPostgresSetup {
    return new VectorPostgresSetup(
      name,
      (settings, n, _library, hooks) => new VectorPostgres(n, settings, hooks),
      VectorPostgresConfig,
    );
  }

  protected constructor(
    name: string,
    settings: VectorSettings<VectorPostgresOptions, VectorPostgresOptions>,
    hooks?: HookSet<VectorHook>,
  ) {
    super('postgres', name, settings, undefined, hooks);
  }

  /** The connection of `@leyyo/sql-postgres` it works on, its own or a shared one, once it is open. */
  get database(): SqlPostgres | undefined {
    return this.isConnected ? this._opened.get(this.native)?.database : undefined;
  }

  /**
   * Shares an attached PostgreSQL connection with the same parameters, or opens one of its own.
   * @throws {DeveloperError} `leyyo.vector.ambiguous-share` when several attached connections
   * match.
   */
  protected async open(): Promise<PgPool> {
    const own = SqlPostgres.create(this.name).configure(this._serverOf()).$leyyo.build();
    const attached = sqls.list().filter((d): d is SqlPostgres => d instanceof SqlPostgres);
    const shared = this.shareOf(own, attached, 'sql');
    const database = shared ?? own;
    try {
      // A shared connection may not be open yet when this store starts first; opening it again is
      // nothing, and its own host closes it.
      await database.connect();
    } catch (e) {
      throw this._fromSql(e, 'connect');
    }
    this._opened.set(database.native, { database, isOwned: shared === undefined });
    return database.native;
  }

  protected async shut(native: PgPool): Promise<void> {
    // A late client of a shared connection is the live one's client too: it stays open.
    if (this.isConnected && this.native === native) {
      return;
    }
    const opened = this._opened.get(native);
    this._opened.delete(native);
    if (!this.isConnected) {
      this._hasIterativeScan = undefined;
      this._metrics.clear();
    }
    if (opened?.isOwned === true) {
      await opened.database.close();
    }
  }

  protected async check(native: PgPool): Promise<void> {
    await native.query('SELECT 1');
  }

  protected async existsCollection(native: PgPool, collection: string): Promise<boolean> {
    // Only a table with the store's own comment: the schema may hold tables of the application,
    // which a collection of the same name must never read, change or drop.
    return (await this._relationOf(native, collection)).metric !== undefined;
  }

  /** Whether a relation of the name exists, and the metric its comment keeps when it is a collection. */
  private async _relationOf(
    native: Pick<PgPool, 'query'>,
    collection: string,
  ): Promise<{ readonly isFound: boolean; readonly metric: VectorMetric | undefined }> {
    const result = await native.query<{ isFound: boolean; comment: string | null }>(
      'SELECT to_regclass($1) IS NOT NULL AS "isFound", obj_description(to_regclass($1), $2) AS comment',
      [this._table(collection), 'pg_class'],
    );
    const row = result.rows[0];
    return { isFound: row?.isFound === true, metric: this._parseMetric(row?.comment) };
  }

  protected async makeCollection(
    native: PgPool,
    collection: string,
    shape: VectorCollectionShape,
  ): Promise<void> {
    if (shape.dimension > MAX_HNSW_DIMENSION) {
      throw new DeveloperError(
        'leyyo.vector.postgres.dimension',
        `pgvector indexes vectors of up to ${String(MAX_HNSW_DIMENSION)} dimensions`,
        {
          connection: this.name,
          driver: this.tech,
          collection,
          dimension: shape.dimension,
          hint: `A collection is a table with an HNSW index on a vector column, and pgvector's HNSW index takes at most ${String(MAX_HNSW_DIMENSION)} dimensions.`,
          fix: `Create "${collection}" with ${String(MAX_HNSW_DIMENSION)} dimensions or fewer: use a smaller embedding model or ask the model for fewer dimensions.`,
        },
      );
    }
    const table = this._table(collection);
    const index = `${collection}_embedding`;
    const comment: TableComment = { leyyo: 'vector', metric: shape.metric };
    // All or nothing: a table is never left without its index or its comment.
    await this._inTransaction(native, async (client) => {
      const found = await this._relationOf(client, collection);
      if (found.isFound && found.metric === undefined) {
        // A table (or an index, a view) of the application: never taken over.
        throw this.queryError(collection, 'create-collection', 'not-a-collection');
      }
      await client.query('CREATE EXTENSION IF NOT EXISTS vector');
      await client.query(
        `CREATE TABLE IF NOT EXISTS ${table} (id text PRIMARY KEY, embedding vector(${String(shape.dimension)}) NOT NULL, metadata jsonb NOT NULL DEFAULT '{}')`,
      );
      await client.query(
        `CREATE INDEX IF NOT EXISTS ${vectorDriverTool.quote(index)} ON ${table} USING hnsw (embedding ${METRICS[shape.metric].ops})`,
      );
      // A relation of the application that has the index's name makes `IF NOT EXISTS` skip it.
      const indexed = await client.query(
        'SELECT 1 FROM pg_index WHERE indexrelid = to_regclass($1) AND indrelid = to_regclass($2)',
        [this._table(index), table],
      );
      if (indexed.rowCount !== 1) {
        throw this.queryError(collection, 'create-collection', 'index-name-taken', { index });
      }
      await client.query(
        `COMMENT ON TABLE ${table} IS '${JSON.stringify(comment).replaceAll("'", "''")}'`,
      );
    });
    this._metrics.set(collection, shape.metric);
  }

  protected async removeCollection(native: PgPool, collection: string): Promise<void> {
    this._metrics.delete(collection);
    await this._limited(native, (q) => q.query(`DROP TABLE ${this._table(collection)}`));
  }

  protected async upsertRecords(
    native: PgPool,
    collection: string,
    records: readonly VectorRecord[],
  ): Promise<void> {
    await this._metricOf(native, collection, 'upsert');
    const values: unknown[] = [];
    const tuples = records.map((r) => {
      values.push(r.id, vectorText(r.vector), JSON.stringify(r.metadata ?? {}));
      const at = values.length;
      return `($${String(at - 2)}, $${String(at - 1)}::vector, $${String(at)}::jsonb)`;
    });
    await this._limited(native, (q) =>
      q.query(
        `INSERT INTO ${this._table(collection)} (id, embedding, metadata) VALUES ${tuples.join(', ')} ON CONFLICT (id) DO UPDATE SET embedding = excluded.embedding, metadata = excluded.metadata`,
        values,
      ),
    );
  }

  protected async fetchRecords(
    native: PgPool,
    collection: string,
    ids: readonly string[],
  ): Promise<VectorRecord[]> {
    await this._metricOf(native, collection, 'get');
    const result = await this._limited(native, (q) =>
      q.query<Row>(
        `SELECT id, embedding::text AS embedding, metadata FROM ${this._table(collection)} WHERE id = ANY($1::text[])`,
        [[...ids]],
      ),
    );
    return result.rows.map((r) => ({
      id: r.id,
      vector: JSON.parse(r.embedding ?? '[]') as number[],
      metadata: r.metadata,
    }));
  }

  protected async deleteRecords(
    native: PgPool,
    collection: string,
    ids: readonly string[],
  ): Promise<void> {
    await this._metricOf(native, collection, 'delete');
    await this._limited(native, (q) =>
      q.query(`DELETE FROM ${this._table(collection)} WHERE id = ANY($1::text[])`, [[...ids]]),
    );
  }

  protected async searchRecords(
    native: PgPool,
    collection: string,
    search: VectorSearch,
  ): Promise<VectorMatch[]> {
    const metric = await this._metricOf(native, collection, 'query');
    const values: unknown[] = [vectorText(search.vector)];
    const where = search.filter.map((c) => this._conditionOf(c, values));
    values.push(search.limit);
    const distance = `embedding ${METRICS[metric].operator} $1::vector`;
    const result = await this._inTransaction(native, async (client) => {
      // The HNSW scan gives at most ef_search rows (40 by default): it has to cover the limit.
      await client.query(
        `SET LOCAL hnsw.ef_search = ${String(Math.max(DEFAULT_EF_SEARCH, search.limit))}`,
      );
      // A filter drops rows after the scan; an iterative scan goes on until the limit is reached.
      if (where.length > 0 && (await this._iterativeScanOf(client))) {
        await client.query("SET LOCAL hnsw.iterative_scan = 'strict_order'");
      }
      return client.query<Row>(
        `SELECT id, metadata, ${distance} AS distance${search.includeVectors ? ', embedding::text AS embedding' : ''} FROM ${this._table(collection)}${
          where.length === 0 ? '' : ` WHERE ${where.join(' AND ')}`
        } ORDER BY ${distance} LIMIT $${String(values.length)}`,
        values,
      );
    });
    return result.rows.map((r) => ({
      id: r.id,
      // `<#>` gives the negative inner product, the form of `dot` already.
      distance: Number(r.distance),
      metadata: r.metadata,
      ...(search.includeVectors ? { vector: JSON.parse(r.embedding ?? '[]') as number[] } : {}),
    }));
  }

  /** Runs `work` on one client of the pool in a transaction: committed, or rolled back on a failure. */
  private async _inTransaction<T>(
    native: PgPool,
    work: (client: PgClient) => Promise<T>,
  ): Promise<T> {
    const client: PgClient = await native.connect();
    try {
      await client.query('BEGIN');
      const limit = this._statementLimit();
      if (limit !== undefined) {
        await client.query(`SET LOCAL statement_timeout = ${String(limit)}`);
      }
      const value = await work(client);
      await client.query('COMMIT');
      return value;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  /**
   * Runs one statement of `work`. When the limit of the call is shorter than the pool's
   * `statement_timeout`, it runs in a transaction that sets the call's limit, so the server cancels
   * it when the call gives up instead of running it on; otherwise as it is, on the pool.
   */
  private _limited<T>(
    native: PgPool,
    work: (client: Pick<PgPool, 'query'>) => Promise<T>,
  ): Promise<T> {
    return this._statementLimit() === undefined
      ? work(native)
      : this._inTransaction(native, (client) => work(client));
  }

  /**
   * The `statement_timeout` a call sets for itself: its limit (`timeoutMs`) when that is shorter
   * than the pool's (`statementTimeoutMs`, 5 minutes by default); `undefined` when the pool's own
   * cancels the statement in time.
   */
  private _statementLimit(): number | undefined {
    const limit = this.callTimeoutMs;
    if (limit === undefined) {
      return undefined;
    }
    const pool = this.resolved().statementTimeoutMs ?? SQL_TIMEOUT_DEFAULTS.statementMs;
    return pool > 0 && pool <= limit ? undefined : limit;
  }

  /** Whether the server's pgvector is 0.8 or later, which has `hnsw.iterative_scan`. */
  private async _iterativeScanOf(client: PgClient): Promise<boolean> {
    if (this._hasIterativeScan === undefined) {
      const result = await client.query<{ version: string | null }>(
        "SELECT extversion AS version FROM pg_extension WHERE extname = 'vector'",
      );
      const [major = 0, minor = 0] = (result.rows[0]?.version ?? '0.0').split('.').map(Number);
      this._hasIterativeScan = major > 0 || minor >= 8;
    }
    return this._hasIterativeScan;
  }

  protected async countRecords(native: PgPool, collection: string): Promise<number> {
    await this._metricOf(native, collection, 'count');
    const result = await this._limited(native, (q) =>
      q.query<{ count: number }>(`SELECT count(*)::int AS count FROM ${this._table(collection)}`),
    );
    return result.rows[0]?.count ?? 0;
  }

  /** Makes the table of the markers when it is missing; another process making it too is fine. */
  protected override async prepareMarkers(native: PgPool): Promise<void> {
    try {
      await this._limited(native, (q) =>
        q.query(
          `CREATE TABLE IF NOT EXISTS ${this._table(MARKERS)} (key text PRIMARY KEY, value text NOT NULL)`,
        ),
      );
    } catch (e) {
      const code = this._codeOf(e);
      if (code !== DUPLICATE_TABLE && code !== UNIQUE_VIOLATION) {
        throw e;
      }
    }
  }

  /** Reads the marker's row by its primary key; a committed write is seen at once. */
  protected override async readMarker(native: PgPool, key: string): Promise<string | undefined> {
    const result = await this._limited(native, (q) =>
      q.query<{ value: string }>(`SELECT value FROM ${this._table(MARKERS)} WHERE key = $1`, [key]),
    );
    return result.rows[0]?.value;
  }

  /**
   * Writes a marker in one statement, by its row count: a create is `INSERT ... ON CONFLICT DO
   * NOTHING`, which the primary key lets only one taker win; a change or a removal is an `UPDATE` /
   * `DELETE` on the key and the value expected. Such a statement locks the row, and one that waited
   * for another's lock checks the value again on the row that one left, so it writes nothing when
   * the value changed meanwhile.
   */
  protected override async writeMarkerIf(
    native: PgPool,
    key: string,
    expected: string | undefined,
    next: string | undefined,
  ): Promise<boolean> {
    const table = this._table(MARKERS);
    if (expected === undefined) {
      if (next === undefined) {
        return (await this.readMarker(native, key)) === undefined;
      }
      const inserted = await this._limited(native, (q) =>
        q.query(`INSERT INTO ${table} (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING`, [
          key,
          next,
        ]),
      );
      return inserted.rowCount === 1;
    }
    const result = await this._limited(native, (q) =>
      next === undefined
        ? q.query(`DELETE FROM ${table} WHERE key = $1 AND value = $2`, [key, expected])
        : q.query(`UPDATE ${table} SET value = $3 WHERE key = $1 AND value = $2`, [
            key,
            expected,
            next,
          ]),
    );
    return result.rowCount === 1;
  }

  /** The SQLSTATE of a pg error, `undefined` for another value. */
  private _codeOf(e: unknown): string | undefined {
    const code = typeof e === 'object' && e !== null ? (e as { code?: unknown }).code : undefined;
    return typeof code === 'string' ? code : undefined;
  }

  /** The class of `@leyyo/sql-postgres`'s mapping, as a class of this package. */
  protected errorClassOf(e: unknown): VectorErrorClass | undefined {
    const code = this._codeOf(e);
    if (code !== undefined && TIMEOUT_STATES.has(code)) {
      return VectorTimeoutError;
    }
    const mapped = this.database?.mapError(e);
    return SQL_CLASSES.find(([sql]) => mapped instanceof (sql as typeof SqlQueryError))?.[1];
  }

  /** The quoted name of a collection table. */
  private _table(collection: string): string {
    return `${vectorDriverTool.quote(this.resolved().schema ?? 'public')}.${vectorDriverTool.quote(collection)}`;
  }

  /**
   * The metric of a collection, from the comment of its table.
   * @throws {VectorQueryError} when the table is missing or was not made by a vector store.
   */
  private async _metricOf(native: PgPool, collection: string, op: string): Promise<VectorMetric> {
    const known = this._metrics.get(collection);
    if (known !== undefined) {
      return known;
    }
    const { isFound, metric } = await this._relationOf(native, collection);
    if (metric === undefined) {
      throw this.queryError(collection, op, isFound ? 'not-a-collection' : 'no-collection');
    }
    this._metrics.set(collection, metric);
    return metric;
  }

  private _parseMetric(comment: string | null | undefined): VectorMetric | undefined {
    if (typeof comment !== 'string') {
      return undefined;
    }
    try {
      const parsed = JSON.parse(comment) as Partial<TableComment>;
      return parsed.leyyo === 'vector' ? parsed.metric : undefined;
    } catch {
      return undefined;
    }
  }

  /** One condition on the JSON of the metadata; its values go to `values`. */
  private _conditionOf(condition: VectorCondition, values: unknown[]): string {
    const { name, op, values: given } = condition;
    const key = `'${name}'`;
    const param = (value: unknown): string => {
      values.push(value);
      return `$${String(values.length)}`;
    };
    const contains = (): string =>
      `metadata @> ${param(JSON.stringify({ [name]: given[0] }))}::jsonb`;
    const anyOf = (): string =>
      `metadata->${key} = ANY(${param(given.map((v) => JSON.stringify(v)))}::jsonb[])`;
    switch (op) {
      case 'eq':
        return contains();
      case 'not-eq':
        return `NOT (${contains()})`;
      case 'in':
        return anyOf();
      case 'not-in':
        return `NOT coalesce(${anyOf()}, false)`;
      case 'gt':
      case 'gte':
      case 'lt':
      case 'lte':
        return `(CASE WHEN jsonb_typeof(metadata->${key}) = 'number' THEN (metadata->>${key})::float8 END) ${RANGES[op]} ${param(given[0])}`;
    }
  }

  /** An error of the database's own `connect`, as a class of this package. */
  private _fromSql(e: unknown, op: string): unknown {
    if (e instanceof DeveloperError) {
      return e;
    }
    const cls =
      SQL_CLASSES.find(([sql]) => e instanceof (sql as typeof SqlQueryError))?.[1] ??
      VectorDatabaseError;
    return cls.from(e, { connection: this.name, driver: this.tech, op });
  }

  /** The connection parameters of the options: those of `@leyyo/sql-postgres` (`dsr.5.5`). */
  private _serverOf(): SqlPostgresOptions {
    const o = this.resolved();
    return {
      host: o.host,
      port: o.port,
      database: o.database,
      user: o.user,
      password: o.password,
      pool: o.pool,
      connectTimeoutMs: o.connectTimeoutMs,
      statementTimeoutMs: o.statementTimeoutMs,
      ssl: o.ssl,
      // The exception from the transport policy (common-1660), checked by SqlPostgres.
      insecure: o.insecure,
    };
  }
}
