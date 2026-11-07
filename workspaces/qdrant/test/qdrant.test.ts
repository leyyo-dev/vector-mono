import { afterEach, describe, expect, it } from 'vitest';
import { VectorUnavailableError, vectors } from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector/testing';
import { QdrantVectorStore } from '@leyyo/vector-qdrant';

const url = process.env['QDRANT_URL'];

describe.skipIf(url === undefined)('[2] the shared suite on Qdrant', () => {
  vectorSuite(2, {
    attach: (name) =>
      QdrantVectorStore.create(name)
        .qdrant({ url: url ?? '' })
        .attach(),
    isNormalizing: true,
  });
});

describe('[3.1] Qdrant', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  it('[3.1.1] a server that cannot be reached stops connect', async () => {
    const store = QdrantVectorStore.create('missing')
      .qdrant({ url: 'http://127.0.0.1:1', timeout: 1000 })
      .attach();
    await expect(store.connect()).rejects.toThrow(VectorUnavailableError);
    expect(store.isConnected).toBe(false);
  });

  it.skipIf(url === undefined)('[3.1.2] keeps an id that is a UUID as the point id', async () => {
    const store = QdrantVectorStore.create('uuid')
      .qdrant({ url: url ?? '' })
      .attach();
    await store.connect();
    const collection = `leyyo_uuid_${String(process.pid)}`;
    await store.createCollection(collection, { dimension: 2 });
    const id = '0b5e4a8c-4f6d-4c1e-9a3b-2d7f8e6c5b4a';
    await store.upsert(collection, [
      { id, vector: [1, 0] },
      { id: 'plain', vector: [0, 1] },
    ]);
    const points = await store.native.retrieve(collection, { ids: [id] });
    expect(points.map((p) => p.id)).toEqual([id]);
    expect((await store.get(collection, ['plain', id])).map((r) => r.id)).toEqual(['plain', id]);
    await store.dropCollection(collection);
    await store.close();
  });
});
