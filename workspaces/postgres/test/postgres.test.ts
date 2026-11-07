import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { Token } from '@leyyo/core';
import { sqls, type SqlServerOptions } from '@leyyo/sql';
import { PostgresDatabase } from '@leyyo/sql-postgres';
import {
  VectorAuthenticationError,
  VectorDatabaseError,
  VectorQueryError,
  VectorUnavailableError,
  vectors,
} from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector/testing';
import { PostgresVectorStore } from '@leyyo/vector-postgres';

// Runs against a real server with pgvector when PGVECTOR_URL is set
// (postgres://user:password@host:port/database); skipped otherwise.
const url = process.env['PGVECTOR_URL'];

/** A server nobody listens on. */
const NOWHERE: SqlServerOptions = {
  host: '127.0.0.1',
  port: 1,
  database: 'x',
  user: 'x',
  password: 'x',
  connectTimeoutMs: 1000,
};

/** The options of `.sql(...)` from a connection URL. */
function optionsOf(value: string): SqlServerOptions {
  const parsed = new URL(value);
  return {
    host: parsed.hostname,
    ...(parsed.port === '' ? {} : { port: Number(parsed.port) }),
    database: parsed.pathname.slice(1),
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
  };
}

describe.skipIf(url === undefined)('[2] the shared suite on PostgreSQL', () => {
  const sql = PostgresDatabase.create('vector-suite')
    .sql(url === undefined ? NOWHERE : optionsOf(url))
    .attach();

  afterAll(async () => {
    await sql.close();
  });

  vectorSuite(2, {
    attach: (name) => PostgresVectorStore.create(name).database('vector-suite').attach(),
  });

  it('[2.7.1] a table that is not a collection is VectorQueryError', async () => {
    const store = PostgresVectorStore.create('plain').database(sql).attach();
    await store.connect();
    const table = `leyyo_plain_${String(process.pid)}`;
    await sql.execute(`CREATE TABLE ${table} (id text)`);
    await expect(store.query(table, { vector: [1], limit: 1 })).rejects.toThrow(VectorQueryError);
    await sql.execute(`DROP TABLE ${table}`);
    await store.close();
  });
});

describe('[3.1] PostgreSQL', () => {
  afterEach(() => {
    vectors.$testReset();
    sqls.$testReset();
  });

  it('[3.1.1] takes the database by its name, `default` without one, or itself', async () => {
    const main = PostgresDatabase.create().sql(NOWHERE).attach();
    const other = PostgresDatabase.create('other').sql(NOWHERE).attach();
    for (const setup of [
      PostgresVectorStore.create('a'),
      PostgresVectorStore.create('b').database('other'),
      PostgresVectorStore.create('c').database(other),
    ]) {
      await expect(setup.attach().connect()).rejects.toThrow(VectorUnavailableError);
    }
    expect(main.isConnected).toBe(false);
    const byToken = PostgresVectorStore.create('d')
      .database(new Token<PostgresDatabase>('other-db'))
      .attach();
    await expect(byToken.connect()).rejects.toThrow();
  });

  it('[3.1.2] a missing database stops connect with a developer error', async () => {
    const store = PostgresVectorStore.create().database('missing').attach();
    await expect(store.connect()).rejects.toMatchObject({ code: 'leyyo.sql.not-found' });
  });

  it('[3.1.3] maps the errors of pg through the mapping of @leyyo/sql-postgres', () => {
    const store = PostgresVectorStore.create().attach();
    const pgError = (code: string): Error => Object.assign(new Error('pg failed'), { code });
    // Before connect the database is not known: everything is VectorDatabaseError.
    expect(store.mapError(pgError('42P01'))).toBeInstanceOf(VectorDatabaseError);
    (store as unknown as { _resolved: PostgresDatabase })._resolved = PostgresDatabase.create('pg')
      .sql(NOWHERE)
      .attach();
    expect(store.mapError(pgError('42P01'))).toBeInstanceOf(VectorQueryError);
    expect(store.mapError(pgError('28P01'))).toBeInstanceOf(VectorAuthenticationError);
  });
});
