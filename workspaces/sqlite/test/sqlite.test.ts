import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { DeveloperError } from '@leyyo/core';
import { sqls } from '@leyyo/sql';
import { SqliteDatabase } from '@leyyo/sql-sqlite';
import { VectorQueryError, vectors } from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector/testing';
import { SqliteVectorStore } from '@leyyo/vector-sqlite';

// SQLite runs in the process, so the shared suite always runs, in memory.
describe('[2] the shared suite on SQLite', () => {
  const sql = SqliteDatabase.create('vector-suite')
    .sql({ file: ':memory:' })
    .sqlite({ allowExtension: true })
    .attach();

  afterAll(async () => {
    await sql.close();
  });

  vectorSuite(2, {
    attach: (name) => SqliteVectorStore.create(name).database('vector-suite').attach(),
  });
});

describe('[3.1] SQLite', () => {
  afterEach(async () => {
    for (const store of vectors.list()) {
      await store.close();
    }
    for (const database of sqls.list()) {
      await database.close();
    }
    vectors.$testReset();
    sqls.$testReset();
  });

  it('[3.1.1] a database that does not allow extensions stops connect', async () => {
    SqliteDatabase.create('plain').sql({ file: ':memory:' }).attach();
    const store = SqliteVectorStore.create().database('plain').attach();
    await expect(store.connect()).rejects.toThrow(DeveloperError);
  });

  it('[3.1.2] refuses dot collections and keeps the collections of the database', async () => {
    const sql = SqliteDatabase.create()
      .sql({ file: ':memory:' })
      .sqlite({ allowExtension: true })
      .attach();
    const store = SqliteVectorStore.create().attach();
    await store.connect();
    await expect(store.createCollection('docs', { dimension: 2, metric: 'dot' })).rejects.toThrow(
      DeveloperError,
    );
    await store.createCollection('docs', { dimension: 2 });
    await store.upsert('docs', [{ id: 'a', vector: [1, 0] }]);
    await store.close();
    await store.connect();
    expect(await store.count('docs')).toBe(1);
    expect(sql.isConnected).toBe(true);
    await expect(store.count('missing_docs')).rejects.toThrow(VectorQueryError);
  });
});
