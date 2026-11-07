import { afterEach, describe, expect, it } from 'vitest';
import { VectorQueryError, VectorUnavailableError, vectors } from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector/testing';
import { RedisVectorStore } from '@leyyo/vector-redis';

// Runs when REDIS_VECTOR_URL names a Redis 8 (or Redis Stack); skipped otherwise.
const url = process.env['REDIS_VECTOR_URL'];

describe.skipIf(url === undefined)('[2] the shared suite on Redis', () => {
  vectorSuite(2, {
    attach: (name) =>
      RedisVectorStore.create(name)
        .redis({ url: url ?? '' })
        .attach(),
  });
});

describe('[3.1] Redis', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  it('[3.1.1] a server that cannot be reached stops connect', async () => {
    const store = RedisVectorStore.create('missing')
      .redis({ url: 'redis://127.0.0.1:1', socket: { reconnectStrategy: false } })
      .attach();
    await expect(store.connect()).rejects.toThrow(VectorUnavailableError);
    expect(store.isConnected).toBe(false);
  });

  it.skipIf(url === undefined)('[3.1.2] keeps texts with commas and spaces whole', async () => {
    const store = RedisVectorStore.create('tags')
      .redis({ url: url ?? '', keyPrefix: `vt${String(process.pid)}:` })
      .attach();
    await store.connect();
    await store.createCollection('docs', { dimension: 2, fields: { title: 'string' } });
    await store.upsert('docs', [
      { id: 'a', vector: [1, 0], metadata: { title: 'a, b c' } },
      { id: 'b', vector: [0, 1], metadata: { title: 'a' } },
    ]);
    const found = await store.query('docs', {
      vector: [1, 0],
      limit: 5,
      filter: [{ name: 'title', op: 'eq', values: ['a, b c'] }],
    });
    expect(found.map((m) => m.id)).toEqual(['a']);
    await expect(
      store.query('docs', {
        vector: [1, 0],
        limit: 5,
        filter: [{ name: 'other', op: 'eq', values: ['x'] }],
      }),
    ).rejects.toThrow(VectorQueryError);
    await store.dropCollection('docs');
    await store.close();
  });
});
