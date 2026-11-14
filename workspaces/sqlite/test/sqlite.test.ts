import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { config, DeveloperError, envSource } from '@leyyo/core';
import { sqls } from '@leyyo/sql';
import { SqlSqlite } from '@leyyo/sql-sqlite';
import { VectorQueryError, vectors } from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector/testing';
import { VECTOR_SQLITE_CONFIG, VectorSqlite } from '@leyyo/vector-sqlite';

// SQLite runs in the process, so the shared suite always runs, in memory.
describe('[2] the shared suite on SQLite', () => {
  vectorSuite(2, {
    attach: (name) => VectorSqlite.create(name).configure({ file: ':memory:' }).attach(),
  });
});

describe('[3.1] SQLite', () => {
  let folder = '';
  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'vector-sqlite-'));
  });

  afterAll(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  afterEach(async () => {
    for (const store of vectors.list()) {
      await store.close();
    }
    for (const database of sqls.list()) {
      await database.close();
    }
    vectors.$testReset();
    sqls.$testReset();
    config.$testReset();
    vi.unstubAllEnvs();
  });

  it('[3.1.2] refuses dot collections and keeps the collections of the file', async () => {
    const file = join(folder, 'keep.db');
    const store = VectorSqlite.create().configure({ file }).attach();
    await store.connect();
    await expect(store.createCollection('docs', { dimension: 2, metric: 'dot' })).rejects.toThrow(
      DeveloperError,
    );
    await store.createCollection('docs', { dimension: 2 });
    await store.upsert('docs', [{ id: 'a', vector: [1, 0] }]);
    await store.close();
    expect(store.database).toBeUndefined();
    await store.connect();
    expect(await store.count('docs')).toBe(1);
    await expect(store.count('missing_docs')).rejects.toThrow(VectorQueryError);
  });

  it('[3.1.3] the config falls back to SQL_SQLITE_*', () => {
    vi.stubEnv('SQL_SQLITE_FILE', './app.db');
    vi.stubEnv('VECTOR_SQLITE_FILE', undefined);
    vi.stubEnv('VECTOR_SQLITE_TIMEOUT_MS', '2000');
    const store = VectorSqlite.create().configure(VECTOR_SQLITE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    expect(store.$leyyo.options()).toMatchObject({
      file: './app.db',
      isReadOnly: false,
      timeoutMs: 2000,
    });
  });

  it('[3.1.4] opens a connection of its own with the options of .native(...), never an attached one', async () => {
    const file = join(folder, 'own.db');
    const root = SqlSqlite.create('app').configure({ file }).attach();
    const opened = vi.spyOn(root, 'connect');
    const store = VectorSqlite.create().configure({ file }).native({ timeout: 100 }).attach();
    await store.connect();
    expect(opened).not.toHaveBeenCalled();
    expect(store.database).not.toBe(root);
    expect(store.database?.isConnected).toBe(true);
    const database = store.database;
    await store.close();
    expect(database?.isConnected).toBe(false);
  });

  it('[3.1.5] a duplicate key and a failed integrity rule are VectorQueryError', async () => {
    const store = VectorSqlite.create().configure({ file: ':memory:' }).attach();
    await store.connect();
    const sql = store.database;
    await sql?.execute(
      'CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT NOT NULL, n INTEGER CHECK (n > 0))',
    );
    await sql?.execute('INSERT INTO t (id, name, n) VALUES (1, ?, 1)', ['a']);
    const failure = async (statement: string): Promise<unknown> => {
      try {
        await sql?.execute(statement);
      } catch (e) {
        return store.mapError(e);
      }
      return undefined;
    };
    // a taken primary key, a null in a NOT NULL column, a failed check
    expect(await failure("INSERT INTO t (id, name, n) VALUES (1, 'b', 1)")).toBeInstanceOf(
      VectorQueryError,
    );
    expect(await failure('INSERT INTO t (id, name, n) VALUES (2, NULL, 1)')).toBeInstanceOf(
      VectorQueryError,
    );
    expect(await failure("INSERT INTO t (id, name, n) VALUES (3, 'c', 0)")).toBeInstanceOf(
      VectorQueryError,
    );
  });
});
