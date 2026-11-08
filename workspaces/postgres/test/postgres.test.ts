import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { config, ConfigLoadError, envSource } from '@leyyo/core';
import { sqls, type SqlServerOptions } from '@leyyo/sql';
import { SqlPostgres } from '@leyyo/sql-postgres';
import {
  VectorAuthenticationError,
  VectorDatabaseError,
  VectorQueryError,
  VectorUnavailableError,
  vectors,
} from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector/testing';
import { VECTOR_POSTGRES_CONFIG, VectorPostgres } from '@leyyo/vector-postgres';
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
    (store as unknown as { _database: SqlPostgres })._database = SqlPostgres.create('pg')
      .configure(NOWHERE)
      .$leyyo.build();
    expect(store.mapError(pgError('42P01'))).toBeInstanceOf(VectorQueryError);
    expect(store.mapError(pgError('28P01'))).toBeInstanceOf(VectorAuthenticationError);
  });

  it('[3.1.4] shares an attached connection with the same parameters, else opens its own', async () => {
    const root = SqlPostgres.create('app').configure(NOWHERE).attach();
    const opened = vi.spyOn(root, 'connect').mockResolvedValue();
    const shared = VectorPostgres.create('shared').configure(NOWHERE).attach();
    // Shared: the root is opened (the stub leaves it closed, so its pool is not there yet).
    await expect(shared.connect()).rejects.toMatchObject({ code: 'leyyo.sql.not-open' });
    expect(opened).toHaveBeenCalledOnce();
    expect(shared.database).toBe(root);
    // The schema is the store's own field: it does not keep the connection from being shared.
    const schema = VectorPostgres.create('schema')
      .configure({ ...NOWHERE, schema: 'vectors' })
      .attach();
    await expect(schema.connect()).rejects.toMatchObject({ code: 'leyyo.sql.not-open' });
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
});
