import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, connections, testResets } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { VectorHost, vectors } from '@leyyo/vector';

/** Whether the library was loaded, and how many clients it made. */
const library = vi.hoisted(() => ({ isLoaded: false, clients: 0 }));

// A stand-in of the Qdrant client that tells when it is loaded; no server is needed.
vi.mock('@qdrant/js-client-rest', () => {
  library.isLoaded = true;
  class QdrantClient {
    constructor() {
      library.clients += 1;
    }

    getCollections(): Promise<{ collections: [] }> {
      return Promise.resolve({ collections: [] });
    }

    collectionExists(): Promise<{ exists: boolean }> {
      return Promise.resolve({ exists: false });
    }
  }
  return { QdrantClient };
});

afterEach(async () => {
  await reset();
});

/** Back to a process without stores, connections or config. */
async function reset(): Promise<void> {
  connections.$testReset();
  vectors.$testReset();
  config.$testReset();
  await testResets.$testRun();
}

/** The keys of a store that reads its config. */
const KEYS = { VECTOR_QDRANT_URL: 'http://127.0.0.1:1' };

describe('a Qdrant store opened on its first call', () => {
  test('[vector-t218] the main entry loads no library, the store loads it on its first call; VECTOR_QDRANT_EAGER opens it at start; the library comes from /sdk', async () => {
    const driver = await import('@leyyo/vector-qdrant');
    assert.equal('qdrant' in driver, false);
    assert.equal(library.isLoaded, false);
    config.load({ sources: [testTool.source(KEYS)] });
    const lazy = driver.VectorQdrant.create().configure(driver.VECTOR_QDRANT_CONFIG).attach();
    const host = new VectorHost();
    await host.connect();
    assert.equal(library.isLoaded, false);
    assert.equal(lazy.isConnected, false);
    assert.equal(await lazy.hasCollection('items'), false);
    assert.equal(library.isLoaded, true);
    assert.equal(library.clients, 1);
    assert.equal(lazy.isConnected, true);
    await host.close();
    await reset();

    config.load({ sources: [testTool.source({ ...KEYS, VECTOR_QDRANT_EAGER: 'true' })] });
    const eager = driver.VectorQdrant.create().configure(driver.VECTOR_QDRANT_CONFIG).attach();
    assert.equal(eager.$leyyo.isEager(), true);
    const again = new VectorHost();
    await again.connect();
    assert.equal(eager.isConnected, true);
    assert.equal(library.clients, 2);
    await again.close();
    const sdk = await import('@leyyo/vector-qdrant/sdk');
    assert.equal(typeof sdk.qdrant.QdrantClient, 'function');
  });
});
