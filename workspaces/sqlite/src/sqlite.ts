import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { container, DeveloperError, Token } from '@leyyo/core';
import {
  SqlAuthenticationError,
  SqlConstraintError,
  SqlQueryError,
  SqlUnavailableError,
  sqls,
} from '@leyyo/sql';
import { SqliteDatabase } from '@leyyo/sql-sqlite';
import * as sqliteVec from 'sqlite-vec';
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
  type VectorScalar,
  type VectorSearch,
  type VectorSetupOptions,
} from '@leyyo/vector';

/** Options a SQLite vector setup collects, by setup method. */
export interface SqliteVectorSetupOptions extends VectorSetupOptions {
  readonly database?: string | Token<SqliteDatabase> | SqliteDatabase;
}

/** The setup of `SqliteVectorStore`: `.database(...)`, `.vector(...)`, `.attach()`; all optional. */
export class SqliteVectorSetup extends VectorSetup<SqliteVectorStore, SqliteVectorSetupOptions> {
  /**
   * The database of `@leyyo/sql-sqlite` it works on, by its name, a DI token or itself
   * (`prv.6.3`); `default` when left out. It must allow extensions:
   * `.sqlite({ allowExtension: true })`.
   */
  database(database: string | Token<SqliteDatabase> | SqliteDatabase): this {
    return this.set('database', database);
  }
}

/** The error classes of `@leyyo/sql`, as the classes of this package. */
const SQL_CLASSES: readonly (readonly [unknown, VectorErrorClass])[] = [
  [SqlUnavailableError, VectorUnavailableError],
  [SqlAuthenticationError, VectorAuthenticationError],
  [SqlQueryError, VectorQueryError],
  [SqlConstraintError, VectorQueryError],
];

/** The distance function of sqlite-vec of each metric it has. */
const FUNCTIONS: Readonly<Partial<Record<VectorMetric, string>>> = {
  cosine: 'vec_distance_cosine',
  euclidean: 'vec_distance_l2',
};

const RANGES = { gt: '>', gte: '>=', lt: '<', lte: '<=' } as const;

/** The table that keeps the dimension and the metric of every collection. */
const COLLECTIONS = 'leyyo_vector_collections';

/** A row of a collection table. */
interface Row {
  readonly id: string;
  readonly embedding?: string;
  readonly metadata: string;
  readonly distance?: number;
}

/** A name, quoted: `"docs"`. */
function quote(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

/**
 * Collections in SQLite with sqlite-vec, in the process, over a database of `@leyyo/sql-sqlite`:
 * `SqliteVectorStore.create('docs').database('local').attach()`. A collection is a table (`id`,
 * `embedding` as 32-bit floats, `metadata` as JSON) and a row of `leyyo_vector_collections`;
 * queries are exact (every row is compared), filters run on the JSON of the metadata. sqlite-vec
 * has no dot product: collections are `cosine` or `euclidean`. Connecting loads the extension
 * into the database, which must allow extensions (`.sqlite({ allowExtension: true })`); closing
 * this store leaves the database open.
 */
export class SqliteVectorStore extends VectorStore<DatabaseSync> {
  override readonly metrics: readonly VectorMetric[] = ['cosine', 'euclidean'];
  private readonly _database: string | Token<SqliteDatabase> | SqliteDatabase | undefined;
  private _resolved: SqliteDatabase | undefined;

  /** The setup of a SQLite vector store. */
  static create(name?: string): SqliteVectorSetup {
    return new SqliteVectorSetup(name, (o, n) => new SqliteVectorStore(n, o), []);
  }

  protected constructor(name: string | undefined, options: Readonly<SqliteVectorSetupOptions>) {
    super('sqlite', name, options.vector?.timeoutMs);
    this._database = options.database;
  }

  /** The database of `@leyyo/sql-sqlite` it works on, once it is open. */
  get database(): SqliteDatabase | undefined {
    return this._resolved;
  }

  /**
   * Resolves the database, opens it when it is not and loads sqlite-vec into it.
   * @throws {DeveloperError} `leyyo.sql.not-found` and the other checks of `sqls.get`,
   * `leyyo.vector.sqlite.not-a-sqlite-database` for a token of something else,
   * `leyyo.vector.sqlite.no-extensions` when the database does not allow extensions.
   */
  protected async open(): Promise<DatabaseSync> {
    const database = this._resolve();
    try {
      await database.connect();
    } catch (e) {
      throw this._fromSql(e, 'connect');
    }
    const native = database.native;
    if (!this._hasVec(native)) {
      try {
        native.loadExtension(sqliteVec.getLoadablePath());
      } catch (e) {
        throw new DeveloperError(
          'leyyo.vector.sqlite.no-extensions',
          'The SQLite database must allow extensions: .sqlite({ allowExtension: true })',
          { store: this.name, database: database.name, cause: (e as Error).message },
        );
      }
    }
    native.exec(
      `CREATE TABLE IF NOT EXISTS ${COLLECTIONS} (name TEXT PRIMARY KEY, dimension INTEGER NOT NULL, metric TEXT NOT NULL)`,
    );
    this._resolved = database;
    return native;
  }

  protected shut(): Promise<void> {
    this._resolved = undefined;
    return Promise.resolve();
  }

  protected check(native: DatabaseSync): Promise<void> {
    native.prepare('SELECT vec_version()').get();
    return Promise.resolve();
  }

  protected existsCollection(native: DatabaseSync, collection: string): Promise<boolean> {
    const row = native
      .prepare(`SELECT 1 AS found FROM ${COLLECTIONS} WHERE name = ?`)
      .get(collection);
    return Promise.resolve(row !== undefined);
  }

  protected makeCollection(
    native: DatabaseSync,
    collection: string,
    shape: VectorCollectionShape,
  ): Promise<void> {
    native.exec('BEGIN');
    try {
      native.exec(
        `CREATE TABLE ${quote(collection)} (id TEXT PRIMARY KEY, embedding BLOB NOT NULL CHECK (vec_length(embedding) = ${String(shape.dimension)}), metadata TEXT NOT NULL)`,
      );
      native
        .prepare(`INSERT INTO ${COLLECTIONS} (name, dimension, metric) VALUES (?, ?, ?)`)
        .run(collection, shape.dimension, shape.metric);
      native.exec('COMMIT');
    } catch (e) {
      native.exec('ROLLBACK');
      throw e;
    }
    return Promise.resolve();
  }

  protected removeCollection(native: DatabaseSync, collection: string): Promise<void> {
    native.exec('BEGIN');
    try {
      native.exec(`DROP TABLE IF EXISTS ${quote(collection)}`);
      native.prepare(`DELETE FROM ${COLLECTIONS} WHERE name = ?`).run(collection);
      native.exec('COMMIT');
    } catch (e) {
      native.exec('ROLLBACK');
      throw e;
    }
    return Promise.resolve();
  }

  protected upsertRecords(
    native: DatabaseSync,
    collection: string,
    records: readonly VectorRecord[],
  ): Promise<void> {
    const statement = native.prepare(
      `INSERT INTO ${quote(collection)} (id, embedding, metadata) VALUES (?, vec_f32(?), ?) ON CONFLICT (id) DO UPDATE SET embedding = excluded.embedding, metadata = excluded.metadata`,
    );
    native.exec('BEGIN');
    try {
      for (const record of records) {
        statement.run(
          record.id,
          JSON.stringify(record.vector),
          JSON.stringify(record.metadata ?? {}),
        );
      }
      native.exec('COMMIT');
    } catch (e) {
      native.exec('ROLLBACK');
      throw e;
    }
    return Promise.resolve();
  }

  protected fetchRecords(
    native: DatabaseSync,
    collection: string,
    ids: readonly string[],
  ): Promise<VectorRecord[]> {
    const rows = native
      .prepare(
        `SELECT id, vec_to_json(embedding) AS embedding, metadata FROM ${quote(collection)} WHERE id IN (${ids.map(() => '?').join(', ')})`,
      )
      .all(...ids) as unknown as Row[];
    return Promise.resolve(rows.map((r) => this._recordOf(r)));
  }

  protected deleteRecords(
    native: DatabaseSync,
    collection: string,
    ids: readonly string[],
  ): Promise<void> {
    native
      .prepare(`DELETE FROM ${quote(collection)} WHERE id IN (${ids.map(() => '?').join(', ')})`)
      .run(...ids);
    return Promise.resolve();
  }

  protected searchRecords(
    native: DatabaseSync,
    collection: string,
    search: VectorSearch,
  ): Promise<VectorMatch[]> {
    const metric = this._metricOf(native, collection);
    const values: SQLInputValue[] = [JSON.stringify(search.vector)];
    const where = search.filter.map((c) => this._conditionOf(c, values));
    values.push(search.limit);
    const rows = native
      .prepare(
        `SELECT id, metadata, ${FUNCTIONS[metric] ?? 'vec_distance_l2'}(embedding, vec_f32(?)) AS distance${
          search.includeVectors ? ', vec_to_json(embedding) AS embedding' : ''
        } FROM ${quote(collection)}${where.length === 0 ? '' : ` WHERE ${where.join(' AND ')}`} ORDER BY distance LIMIT ?`,
      )
      .all(...values) as unknown as Row[];
    return Promise.resolve(
      rows.map((r) => {
        const { id, vector, metadata } = this._recordOf(r);
        return {
          id,
          distance: Number(r.distance),
          metadata: metadata ?? {},
          ...(search.includeVectors ? { vector } : {}),
        };
      }),
    );
  }

  protected countRecords(native: DatabaseSync, collection: string): Promise<number> {
    const row = native.prepare(`SELECT count(*) AS count FROM ${quote(collection)}`).get() as
      { count: number } | undefined;
    return Promise.resolve(row?.count ?? 0);
  }

  /** The class of `@leyyo/sql-sqlite`'s mapping, as a class of this package. */
  protected errorClassOf(e: unknown): VectorErrorClass | undefined {
    if (e instanceof Error && /dimension mismatch|vec_f32|JSON array/i.test(e.message)) {
      return VectorQueryError;
    }
    const mapped = this._resolved?.mapError(e);
    return SQL_CLASSES.find(([sql]) => mapped instanceof (sql as typeof SqlQueryError))?.[1];
  }

  /** Whether sqlite-vec is loaded into the database. */
  private _hasVec(native: DatabaseSync): boolean {
    try {
      native.prepare('SELECT vec_version()').get();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * The metric of a collection.
   * @throws {VectorQueryError} when it does not exist.
   */
  private _metricOf(native: DatabaseSync, collection: string): VectorMetric {
    const row = native
      .prepare(`SELECT metric FROM ${COLLECTIONS} WHERE name = ?`)
      .get(collection) as { metric: VectorMetric } | undefined;
    if (row === undefined) {
      throw new VectorQueryError({
        store: this.name,
        op: 'query',
        collection,
        reason: 'no-collection',
      });
    }
    return row.metric;
  }

  /** A record of a row. */
  private _recordOf(row: Row): VectorRecord {
    return {
      id: row.id,
      vector: JSON.parse(row.embedding ?? '[]') as number[],
      metadata: JSON.parse(row.metadata) as VectorMetadata,
    };
  }

  /** A value as SQLite binds it; booleans as JSON gives them back (1 and 0). */
  private _bindOf(value: VectorScalar): SQLInputValue {
    return typeof value === 'boolean' ? (value ? 1 : 0) : value;
  }

  /** One condition on the JSON of the metadata; its values go to `values`. */
  private _conditionOf(condition: VectorCondition, values: SQLInputValue[]): string {
    const { name, op, values: given } = condition;
    const field = `json_extract(metadata, '$.${name}')`;
    const param = (value: VectorScalar): string => {
      values.push(this._bindOf(value));
      return '?';
    };
    const [first] = given as [VectorScalar];
    switch (op) {
      case 'eq':
        return `${field} = ${param(first)}`;
      case 'not-eq':
        return `${field} IS NOT ${param(first)}`;
      case 'in':
        return `${field} IN (${given.map(param).join(', ')})`;
      case 'not-in':
        return `(${field} IS NULL OR ${field} NOT IN (${given.map(param).join(', ')}))`;
      case 'gt':
      case 'gte':
      case 'lt':
      case 'lte':
        return `(json_type(metadata, '$.${name}') IN ('integer', 'real') AND ${field} ${RANGES[op]} ${param(first)})`;
    }
  }

  private _resolve(): SqliteDatabase {
    const given = this._database;
    if (given === undefined || typeof given === 'string') {
      return sqls.get(SqliteDatabase, given);
    }
    const value: unknown = given instanceof Token ? container.get(given) : given;
    if (!(value instanceof SqliteDatabase)) {
      throw new DeveloperError(
        'leyyo.vector.sqlite.not-a-sqlite-database',
        'Only a database of @leyyo/sql-sqlite can carry the vector collections',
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
