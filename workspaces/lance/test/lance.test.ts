import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { VectorQueryError, vectors } from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector/testing';
import { LanceVectorStore } from '@leyyo/vector-lance';

// LanceDB runs in the process, so the shared suite always runs, on a folder of its own.
const folder = mkdtempSync(join(tmpdir(), 'leyyo-lance-'));

afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

vectorSuite(2, {
  attach: (name) => LanceVectorStore.create(name).lance({ uri: folder }).attach(),
});

describe('[3.1] LanceDB', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  it('[3.1.1] a filter on an undeclared field is VectorQueryError', async () => {
    const store = LanceVectorStore.create('fields').lance({ uri: folder }).attach();
    await store.connect();
    await store.createCollection('fields', { dimension: 2, fields: { lang: 'string' } });
    await store.upsert('fields', [{ id: 'a', vector: [1, 0], metadata: { lang: 'en', n: 1 } }]);
    await expect(
      store.query('fields', {
        vector: [1, 0],
        limit: 1,
        filter: [{ name: 'n', op: 'eq', values: [1] }],
      }),
    ).rejects.toThrow(VectorQueryError);
    expect((await store.get('fields', ['a']))[0]?.metadata).toEqual({ lang: 'en', n: 1 });
    await store.close();
  });

  it('[3.1.2] keeps the records in its folder after close', async () => {
    const store = LanceVectorStore.create('kept').lance({ uri: folder }).attach();
    await store.connect();
    await store.createCollection('kept', { dimension: 2 });
    await store.upsert('kept', [{ id: 'a', vector: [1, 0] }]);
    await store.close();
    await store.connect();
    expect(await store.count('kept')).toBe(1);
    await store.close();
  });
});
