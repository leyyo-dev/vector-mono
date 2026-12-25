import { afterAll, afterEach, beforeAll, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { testMatch } from '@leyyo/core/testing';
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
import { vectorSuite } from '@leyyo/vector-testing';
import {
  VECTOR_POSTGRES_CONFIG,
  VectorPostgres,
  VectorPostgresConfig,
} from '@leyyo/vector-postgres';
import { vitestKit } from '@leyyo/test/vitest';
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

describe.skipIf(server === undefined)('the shared suite on PostgreSQL', () => {
  vitestKit.useRealRun({
    package: '@leyyo/vector-postgres',
    target: 'PostgreSQL 17 with pgvector (pgvector/pgvector:pg17)',
    kind: 'container',
  });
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

  test('[vector-t158] a table that is not a collection is VectorQueryError', async () => {
    const store = VectorPostgres.create('plain')
      .configure(server ?? NOWHERE)
      .attach();
    await store.connect();
    assert.equal(store.database, sql);
    const table = `leyyo_plain_${String(process.pid)}`;
    await sql?.execute(`CREATE TABLE ${table} (id text)`);
    await assert.rejects(store.query(table, { vector: [1], limit: 1 }), VectorQueryError);
    await sql?.execute(`DROP TABLE ${table}`);
    await store.close();
    assert.equal(sql?.isConnected, true);
  });

  test('[vector-t269] a table of the application is no collection: never read, changed, taken over or dropped', async () => {
    const store = VectorPostgres.create('foreign')
      .configure(server ?? NOWHERE)
      .attach();
    await store.connect();
    const table = `leyyo_orders_${String(process.pid)}`;
    const taken = `leyyo_taken_${String(process.pid)}`;
    await sql?.execute(`CREATE TABLE ${table} (id text)`);
    await sql?.execute(`INSERT INTO ${table} (id) VALUES ('o1')`);
    await sql?.execute(`CREATE TABLE ${taken}_embedding (id text)`);
    try {
      assert.equal(await store.hasCollection(table), false);
      await store.dropCollection(table);
      const refused = (reason: string) => (e: unknown) =>
        e instanceof VectorQueryError && e.params['reason'] === reason;
      await assert.rejects(store.delete(table, ['o1']), refused('not-a-collection'));
      await assert.rejects(store.count(table), refused('not-a-collection'));
      await assert.rejects(store.get(table, ['o1']), refused('not-a-collection'));
      await assert.rejects(
        store.createCollection(table, { dimension: 2 }),
        refused('not-a-collection'),
      );
      // A table that has the name of the collection's index: no collection without its index.
      await assert.rejects(
        store.createCollection(taken, { dimension: 2 }),
        refused('index-name-taken'),
      );
      assert.equal(await store.hasCollection(taken), false);
      const kept = await sql?.execute(`SELECT id FROM ${table}`);
      testMatch.like(kept?.rows, [{ id: 'o1' }]);
    } finally {
      await sql?.execute(`DROP TABLE ${table}`);
      await sql?.execute(`DROP TABLE ${taken}_embedding`);
      await store.close();
    }
  });
});

describe('PostgreSQL', () => {
  afterEach(() => {
    vectors.$testReset();
    sqls.$testReset();
    config.$testReset();
    vi.unstubAllEnvs();
  });

  test('[vector-t159] maps the errors of pg through the mapping of @leyyo/sql-postgres', () => {
    const store = VectorPostgres.create().configure(NOWHERE).attach();
    const pgError = (code: string): Error => Object.assign(new Error('pg failed'), { code });
    // Before connect the connection is not known: everything is VectorDatabaseError.
    assert.ok(store.mapError(pgError('42P01')) instanceof VectorDatabaseError);
    // Once open, the connection of @leyyo/sql-postgres maps the errors.
    vi.spyOn(store, 'database', 'get').mockReturnValue(
      SqlPostgres.create('pg').configure(NOWHERE).$leyyo.build(),
    );
    assert.ok(store.mapError(pgError('42P01')) instanceof VectorQueryError);
    assert.ok(store.mapError(pgError('28P01')) instanceof VectorAuthenticationError);
    assert.ok(store.mapError(pgError('57014')) instanceof VectorTimeoutError);
  });

  test('[vector-t160] shares an attached connection with the same parameters, else opens its own', async () => {
    const root = SqlPostgres.create('app').configure(NOWHERE).attach();
    const opened = vi.spyOn(root, 'connect').mockResolvedValue();
    // The stub leaves the root closed; its pool is a stand-in, so the shared one opens on it.
    vi.spyOn(root, 'native', 'get').mockReturnValue({} as never);
    const shared = VectorPostgres.create('shared').configure(NOWHERE).attach();
    // Shared: the root is opened, and its pool is the one of the shared connection.
    await shared.connect();
    assert.equal(opened.mock.calls.length, 1);
    assert.equal(shared.database, root);
    // The schema is the store's own field: it does not keep the connection from being shared.
    const schema = VectorPostgres.create('schema')
      .configure({ ...NOWHERE, schema: 'vectors' })
      .attach();
    await schema.connect();
    assert.equal(schema.database, root);
    assert.equal(opened.mock.calls.length, 2);
    const other = VectorPostgres.create('other')
      .configure({ ...NOWHERE, database: 'y' })
      .attach();
    await assert.rejects(other.connect(), VectorUnavailableError);
    assert.equal(other.database, undefined);
    assert.equal(other.isConnected, false);
  });

  test('[vector-t223] an eager root connection is still shared: when it opens is no connection parameter; nor is the process scope named', async () => {
    // A variable, not a literal: the installed @leyyo/sql does not declare `eager` yet.
    const eagerRoot = { ...NOWHERE, eager: true };
    const root = SqlPostgres.create('app').configure(eagerRoot).attach();
    const opened = vi.spyOn(root, 'connect').mockResolvedValue();
    vi.spyOn(root, 'native', 'get').mockReturnValue({} as never);
    const shared = VectorPostgres.create('shared').configure(NOWHERE).attach();
    await shared.connect();
    assert.equal(opened.mock.calls.length, 1);
    assert.equal(shared.database, root);

    // `connectionScope: 'process'` is the default: named on one side only, still shared (sql-22).
    vectors.$testReset();
    sqls.$testReset();
    const scoped = SqlPostgres.create('app')
      .configure({ ...NOWHERE, connectionScope: 'process' })
      .attach();
    const scopedOpened = vi.spyOn(scoped, 'connect').mockResolvedValue();
    vi.spyOn(scoped, 'native', 'get').mockReturnValue({} as never);
    const second = VectorPostgres.create('second').configure(NOWHERE).attach();
    await second.connect();
    assert.equal(scopedOpened.mock.calls.length, 1);
    assert.equal(second.database, scoped);
  });

  test('[vector-t161] several matching connections stop connect with a developer error', async () => {
    SqlPostgres.create('one').configure(NOWHERE).attach();
    SqlPostgres.create('two').configure(NOWHERE).attach();
    const store = VectorPostgres.create().configure(NOWHERE).attach();
    await assert.rejects(
      store.connect(),
      testMatch.error({ code: 'leyyo.vector.ambiguous-share' }),
    );
  });

  test('[vector-t162] the config falls back to SQL_POSTGRES_*, except the secret password', async () => {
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
    testMatch.like(options, {
      host: 'db',
      database: 'app',
      user: 'app',
      schema: 'vectors',
      timeoutMs: 2000,
    });
    assert.equal(options.password, undefined);
    const empty = VectorPostgres.create('none').configure(VECTOR_POSTGRES_CONFIG).attach();
    vi.stubEnv('SQL_POSTGRES_HOST', undefined);
    config.$testReset();
    config.load({ sources: [envSource()] });
    await assert.rejects(empty.connect(), ConfigLoadError);
  });

  test('[vector-t163] a duplicate key and a failed integrity rule are VectorQueryError', () => {
    const store = VectorPostgres.create().configure(NOWHERE).attach();
    const pgError = (code: string): Error => Object.assign(new Error('pg failed'), { code });
    // Once open, the connection of @leyyo/sql-postgres maps the errors.
    vi.spyOn(store, 'database', 'get').mockReturnValue(
      SqlPostgres.create('pg').configure(NOWHERE).$leyyo.build(),
    );
    // unique_violation, not_null_violation, foreign_key_violation, check_violation
    for (const code of ['23505', '23502', '23503', '23514']) {
      assert.ok(store.mapError(pgError(code)) instanceof VectorQueryError);
    }
  });
});

/** A pg pool that runs nothing: it records the statements and gives the rows set for them. */
class FakePool {
  readonly statements: string[] = [];
  released = 0;
  version = '0.8.0';

  query(sql: string): Promise<{ rows: unknown[]; rowCount?: number }> {
    this.statements.push(sql);
    if (sql.includes('obj_description')) {
      return Promise.resolve({
        rows: [{ isFound: true, comment: '{"leyyo":"vector","metric":"cosine"}' }],
      });
    }
    if (sql.includes('pg_index')) {
      return Promise.resolve({ rows: [{}], rowCount: 1 });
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

describe('PostgreSQL statements', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  const internals = (store: VectorPostgres): Internals => store as unknown as Internals;

  test('[vector-t164] a query covers its limit with ef_search, and scans on with a filter', async () => {
    const store = VectorPostgres.create().configure(NOWHERE).attach();
    const pool = new FakePool();
    const search = { vector: [1, 0], limit: 500, filter: [], includeVectors: false };
    await internals(store).searchRecords(pool, 'docs', search);
    testMatch.same(pool.statements.slice(1, 3), ['BEGIN', 'SET LOCAL hnsw.ef_search = 500']);
    assert.equal(pool.statements.at(-1), 'COMMIT');
    pool.statements.length = 0;
    const filtered = { ...search, limit: 5, filter: [{ name: 'kind', op: 'eq', values: ['a'] }] };
    await internals(store).searchRecords(pool, 'docs', filtered);
    assert.ok(pool.statements.includes('SET LOCAL hnsw.ef_search = 40'));
    assert.ok(pool.statements.includes("SET LOCAL hnsw.iterative_scan = 'strict_order'"));
    assert.equal(pool.released, 2);
  });

  test('[vector-t165] pgvector before 0.8 gets no iterative scan', async () => {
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
    assert.equal(
      pool.statements.some((i) => i.includes('iterative_scan')),
      false,
    );
  });

  test('[vector-t166] a collection is created in one transaction, if it does not exist yet', async () => {
    const store = VectorPostgres.create().configure(NOWHERE).attach();
    const pool = new FakePool();
    await internals(store).makeCollection(pool, 'docs', { dimension: 3, metric: 'cosine' });
    assert.equal(pool.statements[0], 'BEGIN');
    assert.equal(pool.statements.at(-1), 'COMMIT');
    assert.equal(
      pool.statements.filter((i) => i.startsWith('CREATE TABLE IF NOT EXISTS')).length,
      1,
    );
    assert.equal(
      pool.statements.filter((i) => i.startsWith('CREATE INDEX IF NOT EXISTS')).length,
      1,
    );
    assert.equal(pool.released, 1);
  });

  test('[vector-t167] more dimensions than an HNSW index takes is refused before anything runs', async () => {
    const store = VectorPostgres.create().configure(NOWHERE).attach();
    const pool = new FakePool();
    const error = await internals(store)
      .makeCollection(pool, 'docs', { dimension: 3072, metric: 'cosine' })
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    assert.equal((error as DeveloperError).code, 'leyyo.vector.postgres.dimension');
    testMatch.same(pool.statements, []);
  });

  test('[vector-t168] a timeoutMs below the pool statement_timeout is set on the server, so it cancels the statement', async () => {
    const count = (store: VectorPostgres, pool: FakePool): Promise<unknown> =>
      (store as unknown as { countRecords(n: unknown, c: string): Promise<unknown> }).countRecords(
        pool,
        'docs',
      );
    const short = VectorPostgres.create('short')
      .configure({ ...NOWHERE, timeoutMs: 2000 })
      .attach();
    const pool = new FakePool();
    await count(short, pool);
    // The first statement asks once whether the table is a collection.
    testMatch.same(pool.statements.slice(1, 3), ['BEGIN', 'SET LOCAL statement_timeout = 2000']);
    assert.equal(pool.statements.at(-1), 'COMMIT');
    const search = { vector: [1, 0], limit: 5, filter: [], includeVectors: false };
    pool.statements.length = 0;
    await internals(short).searchRecords(pool, 'docs', search);
    assert.ok(pool.statements.includes('SET LOCAL statement_timeout = 2000'));
    // The default limit equals the pool's 5 minutes: the pool's own statement_timeout cancels.
    const plain = VectorPostgres.create('plain').configure(NOWHERE).attach();
    const other = new FakePool();
    await count(plain, other);
    assert.equal(other.statements.length, 2);
    assert.ok(other.statements[1]?.startsWith('SELECT count(*)'));
  });
});

describe('config', () => {
  test('[vector-t169] the connection fields are sealed (dsr.9.1), the tuning ones are not', () => {
    const sealed = registry.get(Sealed);
    const fields: (keyof VectorPostgresConfig)[] = ['schema', 'timeoutMs'];
    testMatch.same(
      fields.filter((f) => registry.has(VectorPostgresConfig, sealed, f)),
      ['schema'],
    );
  });
});
