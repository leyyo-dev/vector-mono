import { container, DeveloperError, Token } from '@leyyo/core';
import {
  SqlAuthenticationError,
  SqlConstraintError,
  SqlQueryError,
  SqlUnavailableError,
  sqls,
} from '@leyyo/sql';
import { PostgresDatabase } from '@leyyo/sql-postgres';
import {
  VectorAuthenticationError,
  VectorDatabaseError,
  VectorQueryError,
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

/** The pg pool of a PostgreSQL database. */
type PgPool = PostgresDatabase['native'];

/** The options of `.postgres(...)`. */
export interface PostgresVectorOptions {
  /** The schema of the collection tables; `public` when missing. */
  readonly schema?: string;
}

/** Options a PostgreSQL vector setup collects, by setup method. */
export interface PostgresVectorSetupOptions extends VectorSetupOptions {
  readonly database?: string | Token<PostgresDatabase> | PostgresDatabase;
  readonly postgres?: PostgresVectorOptions;
}

/**
 * The setup of `PostgresVectorStore`: `.database(...)`, `.postgres(...)`, `.vector(...)`,
 * `.attach()`; all optional.
 */
export class PostgresVectorSetup extends VectorSetup<
  PostgresVectorStore,
  PostgresVectorSetupOptions
> {
  /**
   * The database of `@leyyo/sql-postgres` it works on, by its name, a DI token or itself
   * (`prv.6.3`); `default` when left out.
   */
  database(database: string | Token<PostgresDatabase> | PostgresDatabase): this {
    return this.set('database', database);
  }

  /** Where the collection tables are. */
  postgres(options: PostgresVectorOptions): this {
    return this.set('postgres', options);
  }
}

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
 * Collections in PostgreSQL tables with pgvector, over a database of `@leyyo/sql-postgres`:
 * `PostgresVectorStore.create('docs').database('main').attach()`. A collection is a table
 * (`id text`, `embedding vector(n)`, `metadata jsonb`) with an HNSW index for its metric, which
 * its comment keeps; filters run on the JSON of the metadata. Creating a collection creates the
 * `vector` extension when it is missing. The statements run on the database's pool, which belongs
 * to its own host: closing this store leaves it open.
 */
export class PostgresVectorStore extends VectorStore<PgPool> {
  private readonly _database: string | Token<PostgresDatabase> | PostgresDatabase | undefined;
  private readonly _schema: string;
  private readonly _metrics = new Map<string, VectorMetric>();
  private _resolved: PostgresDatabase | undefined;

  /** The setup of a PostgreSQL vector store. */
  static create(name?: string): PostgresVectorSetup {
    return new PostgresVectorSetup(name, (o, n) => new PostgresVectorStore(n, o), []);
  }

  protected constructor(name: string | undefined, options: Readonly<PostgresVectorSetupOptions>) {
    super('postgres', name, options.vector?.timeoutMs);
    this._database = options.database;
    this._schema = options.postgres?.schema ?? 'public';
  }

  /** The database of `@leyyo/sql-postgres` it works on, once it is open. */
  get database(): PostgresDatabase | undefined {
    return this._resolved;
  }

  /**
   * Resolves the database and opens it when it is not.
   * @throws {DeveloperError} `leyyo.sql.not-found` and the other checks of `sqls.get`,
   * `leyyo.vector.postgres.not-a-postgres-database` for a token of something else.
   */
  protected async open(): Promise<PgPool> {
    const database = this._resolve();
    try {
      await database.connect();
    } catch (e) {
      throw this._fromSql(e, 'connect');
    }
    this._resolved = database;
    return database.native;
  }

  protected shut(): Promise<void> {
    this._resolved = undefined;
    this._metrics.clear();
    return Promise.resolve();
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
    const mapped = this._resolved?.mapError(e);
    return SQL_CLASSES.find(([sql]) => mapped instanceof (sql as typeof SqlQueryError))?.[1];
  }

  /** The quoted name of a collection table. */
  private _table(collection: string): string {
    return `${quote(this._schema)}.${quote(collection)}`;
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

  private _resolve(): PostgresDatabase {
    const given = this._database;
    if (given === undefined || typeof given === 'string') {
      return sqls.get(PostgresDatabase, given);
    }
    const value: unknown = given instanceof Token ? container.get(given) : given;
    if (!(value instanceof PostgresDatabase)) {
      throw new DeveloperError(
        'leyyo.vector.postgres.not-a-postgres-database',
        'Only a database of @leyyo/sql-postgres can carry the vector collections',
        { store: this.name, ...(given instanceof Token ? { token: given.toString() } : {}) },
      );
    }
    return value;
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
}
