import { afterEach, describe, expect, it } from 'vitest';
import { VectorUnavailableError, vectors } from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector/testing';
import { MilvusVectorStore } from '@leyyo/vector-milvus';

// Runs when MILVUS_ADDRESS is set (host:19530); skipped otherwise.
const address = process.env['MILVUS_ADDRESS'];

describe.skipIf(address === undefined)('[2] the shared suite on Milvus', () => {
  vectorSuite(2, {
    attach: (name) =>
      MilvusVectorStore.create(name)
        .milvus({ address: address ?? '' })
        .attach(),
  });
});

describe('[3.1] Milvus', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  it('[3.1.1] a server that cannot be reached stops connect', async () => {
    const store = MilvusVectorStore.create('missing')
      .vector({ timeoutMs: 3000 })
      .milvus({ address: '127.0.0.1:1', timeout: 1000 })
      .attach();
    await expect(store.connect()).rejects.toThrow(VectorUnavailableError);
    expect(store.isConnected).toBe(false);
  }, 30_000);
});
