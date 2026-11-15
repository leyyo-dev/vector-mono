import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  config,
  ConfigLoadError,
  envSource,
  registry,
  Sealed,
  type DeveloperError,
} from '@leyyo/core';
import { sqls, type SqlServerOptions } from '@leyyo/sql';
import { SqlPostgres } from '@leyyo/sql-postgres';
import {
  VectorAuthenticationError,
  VectorDatabaseError,
  VectorQueryError,
  vectors,
  VectorTimeoutError,
  VectorUnavailableError,
} from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector/testing';
import {
  VECTOR_POSTGRES_CONFIG,
  VectorPostgres,
  VectorPostgresConfig,
} from '@leyyo/vector-postgres';
import { server } from './server.ts';

// Runs against a real server with pgvector when VECTOR_POSTGRES_HOST (or SQL_POSTGRES_HOST) is
// set, with VECTOR_POSTGRES_PASSWORD; skipped otherwise.

/** A server nobody listens on. */
const NOWHERE: SqlServerOptions = {
  host: '127.0.0.1',
  port: 1,
  database: 'x',
  user: 'x',
  password: 'x',
  connectTimeoutMs: 1000,
};

describe.skipIf(server === undefined)('[2] the shared suite on PostgreSQL', () => {
  // The vector stores share this attached connection (dsr.5.5); attached when the suite runs, so a
  // skipped suite leaves the pool empty.
  let sql: SqlPostgres | undefined;
  beforeAll(() => {
    sql = SqlPostgres.create('vector-suite')
      .configure(server ?? NOWHERE)
      .attach();
  });

  // Registered before the suite's own afterAll, so it runs after it: the suite drops first.
  afterAll(async () => {
    await sql?.close();
  });

  vectorSuite(2, {
    attach: (name) =>
      VectorPostgres.create(name)
        .configure(server ?? NOWHERE)
        .attach(),
  });

  it('[2.7.1] a table that is not a collection is VectorQueryError', async () => {
    const store = VectorPostgres.create('plain')
      .configure(server ?? NOWHERE)
      .attach();
    await store.connect();
    expect(store.database).toBe(sql);
    const table = `leyyo_plain_${String(process.pid)}`;
    await sql?.execute(`CREATE TABLE ${table} (id text)`);
    await expect(store.query(table, { vector: [1], limit: 1 })).rejects.toThrow(VectorQueryError);
    await sql?.execute(`DROP TABLE ${table}`);
    await store.close();
    expect(sql?.isConnected).toBe(true);
  });
});

describe('[3.1] PostgreSQL', () => {
  afterEach(() => {
    vectors.$testReset();
    sqls.$testReset();
    config.$testReset();
    vi.unstubAllEnvs();
  });

  it('[3.1.3] maps the errors of pg through the mapping of @leyyo/sql-postgres', () => {
    const store = VectorPostgres.create().configure(NOWHERE).attach();
    const pgError = (code: string): Error => Object.assign(new Error('pg failed'), { code });
    // Before connect the connection is not known: everything is VectorDatabaseError.
    expect(store.mapError(pgError('42P01'))).toBeInstanceOf(VectorDatabaseError);
    // Once open, the connection of @leyyo/sql-postgres maps the errors.
    vi.spyOn(store, 'database', 'get').mockReturnValue(
      SqlPostgres.create('pg').configure(NOWHERE).$leyyo.build(),
    );
    expect(store.mapError(pgError('42P01'))).toBeInstanceOf(VectorQueryError);
    expect(store.mapError(pgError('28P01'))).toBeInstanceOf(VectorAuthenticationError);
    expect(store.mapError(pgError('57014'))).toBeInstanceOf(VectorTimeoutError);
  });

  it('[3.1.4] shares an attached connection with the same parameters, else opens its own', async () => {
    const root = SqlPostgres.create('app').configure(NOWHERE).attach();
    const opened = vi.spyOn(root, 'connect').mockResolvedValue();
    // The stub leaves the root closed; its pool is a stand-in, so the shared one opens on it.
    vi.spyOn(root, 'native', 'get').mockReturnValue({} as never);
    const shared = VectorPostgres.create('shared').configure(NOWHERE).attach();
    // Shared: the root is opened, and its pool is the one of the shared connection.
    await shared.connect();
    expect(opened).toHaveBeenCalledOnce();
    expect(shared.database).toBe(root);
    // The schema is the store's own field: it does not keep the connection from being shared.
    const schema = VectorPostgres.create('schema')
      .configure({ ...NOWHERE, schema: 'vectors' })
      .attach();
    await schema.connect();
    expect(schema.database).toBe(root);
    expect(opened).toHaveBeenCalledTimes(2);
    const other = VectorPostgres.create('other')
      .configure({ ...NOWHERE, database: 'y' })
      .attach();
    await expect(other.connect()).rejects.toThrow(VectorUnavailableError);
    expect(other.database).toBeUndefined();
    expect(other.isConnected).toBe(false);
  });

  it('[3.1.5] several matching connections stop connect with a developer error', async () => {
    SqlPostgres.create('one').configure(NOWHERE).attach();
    SqlPostgres.create('two').configure(NOWHERE).attach();
    const store = VectorPostgres.create().configure(NOWHERE).attach();
    await expect(store.connect()).rejects.toMatchObject({ code: 'leyyo.vector.ambiguous-share' });
  });

  it('[3.1.6] the config falls back to SQL_POSTGRES_*, except the secret password', async () => {
    vi.stubEnv('SQL_POSTGRES_HOST', 'db');
    vi.stubEnv('SQL_POSTGRES_DATABASE', 'app');
    vi.stubEnv('SQL_POSTGRES_USER', 'app');
    vi.stubEnv('SQL_POSTGRES_PASSWORD', 'not-read');
    vi.stubEnv('VECTOR_POSTGRES_SCHEMA', 'vectors');
    vi.stubEnv('VECTOR_POSTGRES_TIMEOUT_MS', '2000');
    for (const key of ['PGHOST', 'PGDATABASE', 'PGUSER']) {
      vi.stubEnv(key, undefined);
    }
    for (const field of ['HOST', 'DATABASE', 'USER', 'PASSWORD']) {
      vi.stubEnv(`VECTOR_POSTGRES_${field}`, undefined);
    }
    const store = VectorPostgres.create().configure(VECTOR_POSTGRES_CONFIG).attach();
    config.load({ sources: [envSource()] });
    const options = store.$leyyo.options();
    expect(options).toMatchObject({
      host: 'db',
      database: 'app',
      user: 'app',
      schema: 'vectors',
      timeoutMs: 2000,
    });
    expect(options.password).toBeUndefined();
    const empty = VectorPostgres.create('none').configure(VECTOR_POSTGRES_CONFIG).attach();
    vi.stubEnv('SQL_POSTGRES_HOST', undefined);
    config.$testReset();
    config.load({ sources: [envSource()] });
    await expect(empty.connect()).rejects.toBeInstanceOf(ConfigLoadError);
  });

  it('[3.1.7] a duplicate key and a failed integrity rule are VectorQueryError', () => {
    const store = VectorPostgres.create().configure(NOWHERE).attach();
    const pgError = (code: string): Error => Object.assign(new Error('pg failed'), { code });
    // Once open, the connection of @leyyo/sql-postgres maps the errors.
    vi.spyOn(store, 'database', 'get').mockReturnValue(
      SqlPostgres.create('pg').configure(NOWHERE).$leyyo.build(),
    );
    // unique_violation, not_null_violation, foreign_key_violation, check_violation
    for (const code of ['23505', '23502', '23503', '23514']) {
      expect(store.mapError(pgError(code))).toBeInstanceOf(VectorQueryError);
    }
  });
});

/** A pg pool that runs nothing: it records the statements and gives the rows set for them. */
class FakePool {
  readonly statements: string[] = [];
  released = 0;
  version = '0.8.0';

  query(sql: string): Promise<{ rows: unknown[] }> {
    this.statements.push(sql);
    if (sql.startsWith('SELECT obj_description')) {
      return Promise.resolve({ rows: [{ comment: '{"leyyo":"vector","metric":"cosine"}' }] });
    }
    if (sql.includes('pg_extension')) {
      return Promise.resolve({ rows: [{ version: this.version }] });
    }
    return Promise.resolve({ rows: [] });
  }

  connect(): Promise<{ query: (sql: string) => Promise<unknown>; release: () => void }> {
    return Promise.resolve({
      query: (sql: string) => this.query(sql),
      release: () => {
        this.released += 1;
      },
    });
  }
}

/** The protected members of a store the tests call with a fake pool. */
interface Internals {
  makeCollection(
    n: unknown,
    c: string,
    shape: { dimension: number; metric: string },
  ): Promise<void>;
  searchRecords(n: unknown, c: string, search: unknown): Promise<unknown[]>;
}

describe('[3.2] PostgreSQL statements', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  const internals = (store: VectorPostgres): Internals => store as unknown as Internals;

  it('[3.2.1] a query covers its limit with ef_search, and scans on with a filter', async () => {
    const store = VectorPostgres.create().configure(NOWHERE).attach();
    const pool = new FakePool();
    const search = { vector: [1, 0], limit: 500, filter: [], includeVectors: false };
    await internals(store).searchRecords(pool, 'docs', search);
    expect(pool.statements.slice(1, 3)).toEqual(['BEGIN', 'SET LOCAL hnsw.ef_search = 500']);
    expect(pool.statements.at(-1)).toBe('COMMIT');
    pool.statements.length = 0;
    const filtered = { ...search, limit: 5, filter: [{ name: 'kind', op: 'eq', values: ['a'] }] };
    await internals(store).searchRecords(pool, 'docs', filtered);
    expect(pool.statements).toContain('SET LOCAL hnsw.ef_search = 40');
    expect(pool.statements).toContain("SET LOCAL hnsw.iterative_scan = 'strict_order'");
    expect(pool.released).toBe(2);
  });

  it('[3.2.2] pgvector before 0.8 gets no iterative scan', async () => {
    const store = VectorPostgres.create().configure(NOWHERE).attach();
    const pool = new FakePool();
    pool.version = '0.7.4';
    const search = {
      vector: [1, 0],
      limit: 5,
      filter: [{ name: 'kind', op: 'eq', values: ['a'] }],
      includeVectors: false,
    };
    await internals(store).searchRecords(pool, 'docs', search);
    expect(pool.statements.some((i) => i.includes('iterative_scan'))).toBe(false);
  });

  it('[3.2.3] a collection is created in one transaction, if it does not exist yet', async () => {
    const store = VectorPostgres.create().configure(NOWHERE).attach();
    const pool = new FakePool();
    await internals(store).makeCollection(pool, 'docs', { dimension: 3, metric: 'cosine' });
    expect(pool.statements[0]).toBe('BEGIN');
    expect(pool.statements.at(-1)).toBe('COMMIT');
    expect(pool.statements.filter((i) => i.startsWith('CREATE TABLE IF NOT EXISTS'))).toHaveLength(
      1,
    );
    expect(pool.statements.filter((i) => i.startsWith('CREATE INDEX IF NOT EXISTS'))).toHaveLength(
      1,
    );
    expect(pool.released).toBe(1);
  });

  it('[3.2.4] more dimensions than an HNSW index takes is refused before anything runs', async () => {
    const store = VectorPostgres.create().configure(NOWHERE).attach();
    const pool = new FakePool();
    const error = await internals(store)
      .makeCollection(pool, 'docs', { dimension: 3072, metric: 'cosine' })
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    expect((error as DeveloperError).code).toBe('leyyo.vector.postgres.dimension');
    expect(pool.statements).toEqual([]);
  });
});

describe('[3.3] config', () => {
  it('[3.3.1] the connection fields are sealed (dsr.9.1), the tuning ones are not', () => {
    const sealed = registry.get(Sealed);
    const fields: (keyof VectorPostgresConfig)[] = ['schema', 'timeoutMs'];
    expect(fields.filter((f) => registry.has(VectorPostgresConfig, sealed, f))).toEqual(['schema']);
  });
});
