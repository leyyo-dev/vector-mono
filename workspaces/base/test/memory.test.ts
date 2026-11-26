import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testMatch } from '@leyyo/core/testing';
import { VectorMemory, VectorQueryError, vectors } from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector/testing/suite';

// The memory store is the reference of the suite.
vectorSuite(6, { attach: (name) => VectorMemory.create(name).configure({}).attach() });

describe('memory store', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  test('[vector-t60] refuses a filter on an undeclared field or with a value of another type', async () => {
    const store = VectorMemory.create('strict').configure({}).attach();
    await store.connect();
    await store.createCollection('docs', { dimension: 2, fields: { year: 'number' } });
    await store.upsert('docs', [{ id: 'a', vector: [1, 0], metadata: { lang: 'en', year: 1 } }]);
    const query = (name: string, value: string | number): Promise<unknown> =>
      store.query('docs', {
        vector: [1, 0],
        limit: 1,
        filter: [{ name, op: 'eq', values: [value] }],
      });
    await assert.rejects(query('lang', 'en'), VectorQueryError);
    await assert.rejects(query('year', '1'), VectorQueryError);
    assert.equal(((await query('year', 1)) as unknown[]).length, 1);
    await store.close();
  });

  test('[vector-t61] a zero vector is at cosine distance 1, and records are gone after close', async () => {
    const store = VectorMemory.create('zero').configure({}).attach();
    await store.connect();
    await store.createCollection('docs', { dimension: 2 });
    await store.upsert('docs', [{ id: 'a', vector: [0, 0] }]);
    testMatch.same(await store.query('docs', { vector: [1, 0], limit: 1 }), [
      { id: 'a', distance: 1, metadata: {} },
    ]);
    await store.close();
    await store.connect();
    assert.equal(await store.hasCollection('docs'), false);
    await store.close();
  });
});
