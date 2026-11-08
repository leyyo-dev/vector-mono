import { DeveloperError, type HookSet } from '@leyyo/core';
import {
  SqlAuthenticationError,
  SqlConstraintError,
  SqlQueryError,
  SqlUnavailableError,
  sqls,
} from '@leyyo/sql';
import { SqlPostgres, type SqlPostgresOptions } from '@leyyo/sql-postgres';
import {
  VectorAuthenticationError,
  VectorDatabaseError,
  VectorQueryError,
  VectorSetup,
  VectorBase,
  VectorUnavailableError,
  type VectorCollectionShape,
  type VectorCondition,
  type VectorErrorClass,
  type VectorMatch,
  type VectorMetadata,
  type VectorMetric,
  type VectorRecord,
  type VectorSearch,
  type VectorSettings,
  type VectorHook,
} from '@leyyo/vector';
import { VectorPostgresConfig, type VectorPostgresOptions } from './config/postgres.config.ts';

/** The pg pool of a PostgreSQL database. */
type PgPool = SqlPostgres['native'];

/** The setup of `VectorPostgres`: `.configure(...)` and `.attach()`; it takes no `.native(...)`. */
export class VectorPostgresSetup extends VectorSetup<VectorPostgres, VectorPostgresOptions> {}

/** The error classes of `@leyyo/sql`, as the classes of this package. */
const SQL_CLASSES: readonly (readonly [unknown, VectorErrorClass])[] = [
  [SqlUnavailableError, VectorUnavailableError],
  [SqlAuthenticationError, VectorAuthenticationError],
  [SqlQueryError, VectorQueryError],
  [SqlConstraintError, VectorQueryError],
];

/** The distance operator and the index operator class of each metric. */
const METRICS: Readonly<Record<VectorMetric, { operator: string; ops: string }>> = {
  cosine: { operator: '<=>', ops: 'vector_cosine_ops' },
  euclidean: { operator: '<->', ops: 'vector_l2_ops' },
  dot: { operator: '<#>', ops: 'vector_ip_ops' },
};

const RANGES = { gt: '>', gte: '>=', lt: '<', lte: '<=' } as const;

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

/** A name, quoted: `"docs"`. */
function quote(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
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
 * extension when it is missing.
 */
export class VectorPostgres extends VectorBase<PgPool, VectorPostgresOptions> {
  private readonly _metrics = new Map<string, VectorMetric>();
  private _database: SqlPostgres | undefined;
  private _isOwned = false;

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
    return this._database;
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
    this._database = database;
    this._isOwned = shared === undefined;
    return database.native;
  }

  protected async shut(): Promise<void> {
    const database = this._database;
    const isOwned = this._isOwned;
    this._database = undefined;
    this._isOwned = false;
    this._metrics.clear();
    if (isOwned) {
      await database?.close();
    }
  }

  protected async check(native: PgPool): Promise<void> {
    await native.query('SELECT 1');
  }

  protected async existsCollection(native: PgPool, collection: string): Promise<boolean> {
    const result = await native.query<{ found: boolean }>(
      'SELECT to_regclass($1) IS NOT NULL AS found',
      [this._table(collection)],
    );
    return result.rows[0]?.found === true;
  }

  protected async makeCollection(
    native: PgPool,
    collection: string,
    shape: VectorCollectionShape,
  ): Promise<void> {
    const table = this._table(collection);
    const comment: TableComment = { leyyo: 'vector', metric: shape.metric };
    await native.query('CREATE EXTENSION IF NOT EXISTS vector');
    await native.query(
      `CREATE TABLE ${table} (id text PRIMARY KEY, embedding vector(${String(shape.dimension)}) NOT NULL, metadata jsonb NOT NULL DEFAULT '{}')`,
    );
    await native.query(
      `CREATE INDEX ${quote(`${collection}_embedding`)} ON ${table} USING hnsw (embedding ${METRICS[shape.metric].ops})`,
    );
    await native.query(
      `COMMENT ON TABLE ${table} IS '${JSON.stringify(comment).replaceAll("'", "''")}'`,
    );
    this._metrics.set(collection, shape.metric);
  }

  protected async removeCollection(native: PgPool, collection: string): Promise<void> {
    this._metrics.delete(collection);
    await native.query(`DROP TABLE ${this._table(collection)}`);
  }

  protected async upsertRecords(
    native: PgPool,
    collection: string,
    records: readonly VectorRecord[],
  ): Promise<void> {
    const values: unknown[] = [];
    const tuples = records.map((r) => {
      values.push(r.id, vectorText(r.vector), JSON.stringify(r.metadata ?? {}));
      const at = values.length;
      return `($${String(at - 2)}, $${String(at - 1)}::vector, $${String(at)}::jsonb)`;
    });
    await native.query(
      `INSERT INTO ${this._table(collection)} (id, embedding, metadata) VALUES ${tuples.join(', ')} ON CONFLICT (id) DO UPDATE SET embedding = excluded.embedding, metadata = excluded.metadata`,
      values,
    );
  }

  protected async fetchRecords(
    native: PgPool,
    collection: string,
    ids: readonly string[],
  ): Promise<VectorRecord[]> {
    const result = await native.query<Row>(
      `SELECT id, embedding::text AS embedding, metadata FROM ${this._table(collection)} WHERE id = ANY($1::text[])`,
      [[...ids]],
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
    await native.query(`DELETE FROM ${this._table(collection)} WHERE id = ANY($1::text[])`, [
      [...ids],
    ]);
  }

  protected async searchRecords(
    native: PgPool,
    collection: string,
    search: VectorSearch,
  ): Promise<VectorMatch[]> {
    const metric = await this._metricOf(native, collection);
    const values: unknown[] = [vectorText(search.vector)];
    const where = search.filter.map((c) => this._conditionOf(c, values));
    values.push(search.limit);
    const distance = `embedding ${METRICS[metric].operator} $1::vector`;
    const result = await native.query<Row>(
      `SELECT id, metadata, ${distance} AS distance${search.includeVectors ? ', embedding::text AS embedding' : ''} FROM ${this._table(collection)}${
        where.length === 0 ? '' : ` WHERE ${where.join(' AND ')}`
      } ORDER BY ${distance} LIMIT $${String(values.length)}`,
      values,
    );
    return result.rows.map((r) => ({
      id: r.id,
      // `<#>` gives the negative inner product, the form of `dot` already.
      distance: Number(r.distance),
      metadata: r.metadata,
      ...(search.includeVectors ? { vector: JSON.parse(r.embedding ?? '[]') as number[] } : {}),
    }));
  }

  protected async countRecords(native: PgPool, collection: string): Promise<number> {
    const result = await native.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM ${this._table(collection)}`,
    );
    return result.rows[0]?.count ?? 0;
  }

  /** The class of `@leyyo/sql-postgres`'s mapping, as a class of this package. */
  protected errorClassOf(e: unknown): VectorErrorClass | undefined {
    const mapped = this._database?.mapError(e);
    return SQL_CLASSES.find(([sql]) => mapped instanceof (sql as typeof SqlQueryError))?.[1];
  }

  /** The quoted name of a collection table. */
  private _table(collection: string): string {
    return `${quote(this.resolved().schema ?? 'public')}.${quote(collection)}`;
  }

  /**
   * The metric of a collection, from the comment of its table.
   * @throws {VectorQueryError} when the table is missing or was not made by a vector store.
   */
  private async _metricOf(native: PgPool, collection: string): Promise<VectorMetric> {
    const known = this._metrics.get(collection);
    if (known !== undefined) {
      return known;
    }
    const result = await native.query<{ comment: string | null }>(
      'SELECT obj_description(to_regclass($1), $2) AS comment',
      [this._table(collection), 'pg_class'],
    );
    const comment = result.rows[0]?.comment;
    const metric = this._parseMetric(comment);
    if (metric === undefined) {
      throw new VectorQueryError({
        store: this.name,
        op: 'query',
        collection,
        reason: comment === undefined || comment === null ? 'no-collection' : 'not-a-collection',
      });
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
    return cls.from(e, { store: this.name, op });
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
    };
  }
}
