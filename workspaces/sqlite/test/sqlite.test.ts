import { afterAll, afterEach, beforeAll, describe, onTestFinished, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { testMatch, testTool } from '@leyyo/core/testing';
import { config, DeveloperError, envSource, sourceHooks, type SourceOpened } from '@leyyo/core';
import { sqls } from '@leyyo/sql';
import { SqlSqlite } from '@leyyo/sql-sqlite';
import { VectorQueryError, vectors } from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector-testing';
import { VECTOR_SQLITE_CONFIG, VectorSqlite } from '@leyyo/vector-sqlite';
import { testKit, type TestFolder } from '@leyyo/test';

// SQLite runs in the process, so the shared suite always runs, in memory.
describe('the shared suite on SQLite', () => {
  vectorSuite(2, {
    attach: (name) => VectorSqlite.create(name).configure({ file: ':memory:' }).attach(),
  });
});

describe('SQLite', () => {
  let folder: TestFolder;
  beforeAll(() => {
    folder = testKit.tempFolder();
  });

  afterAll(() => {
    folder.remove();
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

  test('[vector-t201] refuses dot collections and keeps the collections of the file', async () => {
    const file = folder.pathOf('keep.db');
    const store = VectorSqlite.create().configure({ file }).attach();
    await store.connect();
    await assert.rejects(
      store.createCollection('docs', { dimension: 2, metric: 'dot' }),
      DeveloperError,
    );
    await store.createCollection('docs', { dimension: 2 });
    await store.upsert('docs', [{ id: 'a', vector: [1, 0] }]);
    await store.close();
    assert.equal(store.database, undefined);
    await store.connect();
    assert.equal(await store.count('docs'), 1);
    await assert.rejects(store.count('missing_docs'), VectorQueryError);
  });

  test('[vector-t202] the config falls back to SQL_SQLITE_*', () => {
    vi.stubEnv('SQL_SQLITE_FILE', './app.db');
    vi.stubEnv('VECTOR_SQLITE_FILE', undefined);
    vi.stubEnv('VECTOR_SQLITE_TIMEOUT_MS', '2000');
    const store = VectorSqlite.create().configure(VECTOR_SQLITE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    testMatch.like(store.$leyyo.options(), {
      file: './app.db',
      isReadOnly: false,
      timeoutMs: 2000,
    });
  });

  test('[vector-t203] opens a connection of its own with the options of .native(...), never an attached one', async () => {
    const file = folder.pathOf('own.db');
    const root = SqlSqlite.create('app').configure({ file }).attach();
    const opened = vi.spyOn(root, 'connect');
    const store = VectorSqlite.create().configure({ file }).native({ timeout: 100 }).attach();
    await store.connect();
    assert.equal(opened.mock.calls.length, 0);
    assert.notEqual(store.database, root);
    assert.equal(store.database?.isConnected, true);
    const database = store.database;
    await store.close();
    assert.equal(database.isConnected, false);
  });

  test('[vector-t247] the connection it opens for itself reports to the defaults, never to the hooks of the store', async () => {
    const defaults: SourceOpened[] = [];
    const own: SourceOpened[] = [];
    sourceHooks.hook({ opened: (e) => void defaults.push(e) });
    onTestFinished(() => {
      sourceHooks.$testReset();
    });
    const store = VectorSqlite.create('hooked')
      .configure({ file: ':memory:' })
      .hook({ opened: (e) => void own.push(e) })
      .attach();
    await store.connect();
    await testTool.flush();
    testMatch.same(
      own.map((e) => `${e.area}/${e.name}`),
      ['vector/hooked'],
    );
    testMatch.same(
      defaults.map((e) => `${e.area}/${e.name}`),
      ['sql/hooked'],
    );
  });

  test('[vector-t204] a duplicate key and a failed integrity rule are VectorQueryError', async () => {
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
    assert.ok(
      (await failure("INSERT INTO t (id, name, n) VALUES (1, 'b', 1)")) instanceof VectorQueryError,
    );
    assert.ok(
      (await failure('INSERT INTO t (id, name, n) VALUES (2, NULL, 1)')) instanceof
        VectorQueryError,
    );
    assert.ok(
      (await failure("INSERT INTO t (id, name, n) VALUES (3, 'c', 0)")) instanceof VectorQueryError,
    );
  });
});

describe('a client that opens after the timeout', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  test('[vector-t205] shut closes the client it is given, never the live connection', async () => {
    const store = VectorSqlite.create('late').configure({ file: ':memory:' }).attach();
    await store.connect();
    const live = store.database;
    const liveNative = live?.native;
    // What a connect that timed out does when its open arrives: the base passes the late client.
    const driver = store as unknown as {
      open(): Promise<{ readonly isOpen: boolean }>;
      shut(native: unknown): Promise<void>;
    };
    const late = await driver.open();
    await driver.shut(late);
    assert.equal(late.isOpen, false);
    assert.equal(store.database, live);
    assert.equal(liveNative?.isOpen, true);
    assert.equal(await store.hasCollection('items'), false);
    await store.close();
    assert.equal(liveNative.isOpen, false);
  });
});
