import { afterEach, describe, expect, it } from 'vitest';
import { MemoryVectorStore, VectorQueryError, vectors } from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector/testing';

// The memory store is the reference of the suite.
vectorSuite(6, { attach: (name) => MemoryVectorStore.create(name).memory().attach() });

describe('[6.7] memory store', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  it('[6.7.1] refuses a filter on an undeclared field or with a value of another type', async () => {
    const store = MemoryVectorStore.create('strict').memory().attach();
    await store.connect();
    await store.createCollection('docs', { dimension: 2, fields: { year: 'number' } });
    await store.upsert('docs', [{ id: 'a', vector: [1, 0], metadata: { lang: 'en', year: 1 } }]);
    const query = (name: string, value: string | number): Promise<unknown> =>
      store.query('docs', {
        vector: [1, 0],
        limit: 1,
        filter: [{ name, op: 'eq', values: [value] }],
      });
    await expect(query('lang', 'en')).rejects.toThrow(VectorQueryError);
    await expect(query('year', '1')).rejects.toThrow(VectorQueryError);
    expect(await query('year', 1)).toHaveLength(1);
    await store.close();
  });

  it('[6.7.2] a zero vector is at cosine distance 1, and records are gone after close', async () => {
    const store = MemoryVectorStore.create('zero').memory().attach();
    await store.connect();
    await store.createCollection('docs', { dimension: 2 });
    await store.upsert('docs', [{ id: 'a', vector: [0, 0] }]);
    expect(await store.query('docs', { vector: [1, 0], limit: 1 })).toEqual([
      { id: 'a', distance: 1, metadata: {} },
    ]);
    await store.close();
    await store.connect();
    expect(await store.hasCollection('docs')).toBe(false);
    await store.close();
  });
});
