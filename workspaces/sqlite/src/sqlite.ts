import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { DeveloperError, type HookSet } from '@leyyo/core';
import {
  SqlAuthenticationError,
  SqlDuplicateError,
  SqlIntegrityError,
  SqlQueryError,
  SqlTimeoutError,
  SqlUnavailableError,
} from '@leyyo/sql';
import { SqlSqlite, type SqlSqliteOptions, type SqlSqliteSetup } from '@leyyo/sql-sqlite';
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
  type VectorScalar,
  type VectorSearch,
  type VectorSettings,
  VectorSetup,
  VectorTimeoutError,
  VectorUnavailableError,
} from '@leyyo/vector';
import { VectorSqliteConfig, type VectorSqliteOptions } from './config/sqlite.config.ts';
import { sqliteLibrary } from './sqlite-library.ts';

/**
 * The library's own options of `.native(...)`: those of `node:sqlite`'s `DatabaseSync`
 * (`timeout`, `enableForeignKeyConstraints`, ...); `allowExtension` is always on.
 */
export type VectorSqliteNative = Parameters<SqlSqliteSetup['native']>[0];

/**
 * The setup of `VectorSqlite`: `.configure(...)`, `.native(...)` with the options of
 * `node:sqlite`, `.attach()`.
 */
export class VectorSqliteSetup extends VectorSetup<
  VectorSqlite,
  VectorSqliteOptions,
  VectorSqliteOptions,
  VectorSqliteNative
> {}

/** The error classes of `@leyyo/sql`, as the classes of this package. */
const SQL_CLASSES: readonly (readonly [unknown, VectorErrorClass])[] = [
  [SqlUnavailableError, VectorUnavailableError],
  [SqlAuthenticationError, VectorAuthenticationError],
  [SqlQueryError, VectorQueryError],
  // SQLITE_BUSY / SQLITE_LOCKED: the busy `timeout` ran out while another connection held the lock.
  [SqlTimeoutError, VectorTimeoutError],
  // The package has no conflict class: a duplicate key and a failed integrity rule are both
  // faults of the statement.
  [SqlDuplicateError, VectorQueryError],
  [SqlIntegrityError, VectorQueryError],
];

/** The distance function of sqlite-vec of each metric it has. */
const FUNCTIONS: Readonly<Partial<Record<VectorMetric, string>>> = {
  cosine: 'vec_distance_cosine',
  euclidean: 'vec_distance_l2',
};

const RANGES = { gt: '>', gte: '>=', lt: '<', lte: '<=' } as const;

/** The table that keeps the dimension and the metric of every collection. */
const COLLECTIONS = 'leyyo_vector_collections';

/** The table of the markers, beside the collection tables in the database. */
const MARKERS = 'leyyo_vector_markers';

/** A row of a collection table. */
interface Row {
  readonly id: string;
  readonly embedding?: string;
  readonly metadata: string;
  readonly distance?: number;
}

/**
 * Collections in SQLite with sqlite-vec, in the process, on a connection of `@leyyo/sql-sqlite`:
 * `VectorSqlite.create().configure(VECTOR_SQLITE_CONFIG).attach()` reads `VECTOR_SQLITE_*`,
 * `.configure({ file: './data/vectors.db' })` takes the options. A collection is a table (`id`,
 * `embedding` as 32-bit floats, `metadata` as JSON) and a row of `leyyo_vector_collections`;
 * queries are exact (every row is compared), filters run on the JSON of the metadata. sqlite-vec
 * has no dot product: collections are `cosine` or `euclidean`. The store always opens a connection
 * of its own, with extensions allowed so it can load sqlite-vec, and closes it with itself; it never
 * shares an attached `SqlSqlite`, whose connection does not allow extensions (`.native(...)` would
 * keep it from being shared). A file stays where it is; a `:memory:` database lives as long as the
 * connection.
 */
export class VectorSqlite extends VectorBase<DatabaseSync, VectorSqliteOptions> {
  override readonly metrics: readonly VectorMetric[] = ['cosine', 'euclidean'];
  private readonly _library: VectorSqliteNative | undefined;
  /**
   * The connection of `@leyyo/sql-sqlite` behind each client it opened. A client that opened after
   * the timeout of connect stays here until `shut` closes it, so it never takes the live one's place.
   */
  private readonly _opened = new Map<DatabaseSync, SqlSqlite>();

  /** The setup of a SQLite vector store. */
  static create(name?: string): VectorSqliteSetup {
    return new VectorSqliteSetup(
      name,
      (settings, n, library, hooks) => new VectorSqlite(n, settings, library, hooks),
      VectorSqliteConfig,
    );
  }

  protected constructor(
    name: string,
    settings: VectorSettings<VectorSqliteOptions, VectorSqliteOptions>,
    library: VectorSqliteNative | undefined,
    hooks?: HookSet<VectorHook>,
  ) {
    super('sqlite', name, settings, library, hooks);
    this._library = library;
  }

  /** The connection of `@leyyo/sql-sqlite` it works on, once it is open. */
  get database(): SqlSqlite | undefined {
    return this.isConnected ? this._opened.get(this.native) : undefined;
  }

  /**
   * Opens a connection of its own and loads sqlite-vec into it.
   * @throws {DeveloperError} `leyyo.vector.sqlite.no-vec` when sqlite-vec cannot be loaded.
   */
  protected async open(): Promise<DatabaseSync> {
    const database = SqlSqlite.create(this.name)
      .configure(this._fileOf())
      .native({ ...this._library, allowExtension: true })
      .$leyyo.build();
    try {
      await database.connect();
    } catch (e) {
      throw this._fromSql(e, 'connect');
    }
    const native = database.native;
    try {
      // Loaded on the first open: an application whose store never opens never loads it.
      const sqliteVec = await sqliteLibrary.load();
      native.loadExtension(sqliteVec.getLoadablePath());
    } catch (e) {
      await database.close();
      throw new DeveloperError(
        'leyyo.vector.sqlite.no-vec',
        'sqlite-vec cannot be loaded into the SQLite database',
        {
          connection: this.name,
          driver: this.tech,
          cause: e instanceof Error ? e.message : String(e),
          hint: 'VectorSqlite searches with the sqlite-vec extension, loaded from the sqlite-vec package for this platform; without it the store has no vector tables.',
          fix: 'Install the dependencies so the sqlite-vec package of this platform is present (npm install, with optional dependencies) and the Node.js version supports loading extensions into node:sqlite.\nOn a platform sqlite-vec has no build for, use another store, e.g. VectorMemory in tests.',
        },
      );
    }
    try {
      native.exec(
        `CREATE TABLE IF NOT EXISTS ${COLLECTIONS} (name TEXT PRIMARY KEY, dimension INTEGER NOT NULL, metric TEXT NOT NULL)`,
      );
    } catch (e) {
      await database.close();
      throw e;
    }
    this._opened.set(native, database);
    return native;
  }

  protected async shut(native: DatabaseSync): Promise<void> {
    const database = this._opened.get(native);
    this._opened.delete(native);
    await database?.close();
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
        `CREATE TABLE ${vectorDriverTool.quote(collection)} (id TEXT PRIMARY KEY, embedding BLOB NOT NULL CHECK (vec_length(embedding) = ${String(shape.dimension)}), metadata TEXT NOT NULL)`,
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
      native.exec(`DROP TABLE IF EXISTS ${vectorDriverTool.quote(collection)}`);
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
      `INSERT INTO ${vectorDriverTool.quote(collection)} (id, embedding, metadata) VALUES (?, vec_f32(?), ?) ON CONFLICT (id) DO UPDATE SET embedding = excluded.embedding, metadata = excluded.metadata`,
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
        `SELECT id, vec_to_json(embedding) AS embedding, metadata FROM ${vectorDriverTool.quote(collection)} WHERE id IN (${ids.map(() => '?').join(', ')})`,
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
      .prepare(
        `DELETE FROM ${vectorDriverTool.quote(collection)} WHERE id IN (${ids.map(() => '?').join(', ')})`,
      )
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
        } FROM ${vectorDriverTool.quote(collection)}${where.length === 0 ? '' : ` WHERE ${where.join(' AND ')}`} ORDER BY distance LIMIT ?`,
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
    const row = native
      .prepare(`SELECT count(*) AS count FROM ${vectorDriverTool.quote(collection)}`)
      .get() as { count: number } | undefined;
    return Promise.resolve(row?.count ?? 0);
  }

  /** Makes the table of the markers when it is missing; `IF NOT EXISTS` lets another process race it. */
  protected override prepareMarkers(native: DatabaseSync): Promise<void> {
    native.exec(
      `CREATE TABLE IF NOT EXISTS ${MARKERS} (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
    );
    return Promise.resolve();
  }

  /** Reads the marker's row by its primary key; SQLite reads the last committed write of the file. */
  protected override readMarker(native: DatabaseSync, key: string): Promise<string | undefined> {
    const row = native.prepare(`SELECT value FROM ${MARKERS} WHERE key = ?`).get(key) as
      { value: string } | undefined;
    return Promise.resolve(row?.value);
  }

  /**
   * Writes a marker in one statement, by its count of changed rows: a create is `INSERT ... ON
   * CONFLICT DO NOTHING`, which the primary key lets only one taker win; a change or a removal is an
   * `UPDATE` / `DELETE` on the key and the value expected. A statement holds SQLite's write lock of
   * the file from its check to its write, so no other process (or connection) writes between them.
   * A process that finds the lock taken waits up to the `timeout` of `.native(...)`, then fails
   * with `SQLITE_BUSY`, a `VectorTimeoutError`.
   */
  protected override writeMarkerIf(
    native: DatabaseSync,
    key: string,
    expected: string | undefined,
    next: string | undefined,
  ): Promise<boolean> {
    let changes: number | bigint;
    if (expected === undefined) {
      if (next === undefined) {
        return this.readMarker(native, key).then((value) => value === undefined);
      }
      ({ changes } = native
        .prepare(`INSERT INTO ${MARKERS} (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING`)
        .run(key, next));
    } else if (next === undefined) {
      ({ changes } = native
        .prepare(`DELETE FROM ${MARKERS} WHERE key = ? AND value = ?`)
        .run(key, expected));
    } else {
      ({ changes } = native
        .prepare(`UPDATE ${MARKERS} SET value = ? WHERE key = ? AND value = ?`)
        .run(next, key, expected));
    }
    return Promise.resolve(Number(changes) === 1);
  }

  /** The class of `@leyyo/sql-sqlite`'s mapping, as a class of this package. */
  protected errorClassOf(e: unknown): VectorErrorClass | undefined {
    if (e instanceof Error && /dimension mismatch|vec_f32|JSON array/i.test(e.message)) {
      return VectorQueryError;
    }
    const mapped = this.database?.mapError(e);
    return SQL_CLASSES.find(([sql]) => mapped instanceof (sql as typeof SqlQueryError))?.[1];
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
        connection: this.name,
        driver: this.tech,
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

  /** The file of the options: the parameters of `@leyyo/sql-sqlite`. */
  private _fileOf(): SqlSqliteOptions {
    const { file, isReadOnly } = this.resolved();
    return { file, isReadOnly };
  }
}
