import { afterEach, describe, expect, it } from 'vitest';
import { VectorUnavailableError, vectors } from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector/testing';
import { PineconeVectorStore } from '@leyyo/vector-pinecone';

// Runs against Pinecone when PINECONE_API_KEY is set, PINECONE_URL giving another control plane;
// skipped otherwise. Pinecone Local does not take the API version of this client yet.
const apiKey = process.env['PINECONE_API_KEY'];
const url = process.env['PINECONE_URL'];

describe.skipIf(apiKey === undefined)('[2] the shared suite on Pinecone', () => {
  vectorSuite(2, {
    attach: (name) =>
      PineconeVectorStore.create(name)
        .pinecone({
          apiKey: apiKey ?? '',
          ...(url === undefined ? {} : { controllerHostUrl: url }),
        })
        .attach(),
    settleMs: 20_000,
  });
});

describe('[3.1] Pinecone', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  it('[3.1.1] a server that cannot be reached stops connect', async () => {
    const store = PineconeVectorStore.create('missing')
      .pinecone({ apiKey: 'x', controllerHostUrl: 'http://127.0.0.1:1' })
      .attach();
    await expect(store.connect()).rejects.toThrow(VectorUnavailableError);
    expect(store.isConnected).toBe(false);
  }, 30_000);
});
