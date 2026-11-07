import { afterEach, describe, expect, it } from 'vitest';
import { VectorUnavailableError, vectors } from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector/testing';
import { WeaviateVectorStore } from '@leyyo/vector-weaviate';

// Runs when WEAVIATE_URL (the HTTP address) is set; WEAVIATE_GRPC_PORT is 50051 by default.
const url = process.env['WEAVIATE_URL'];
const grpcPort = Number(process.env['WEAVIATE_GRPC_PORT'] ?? '50051');

/** The connection options of an HTTP address. */
function optionsOf(address: string): Record<string, string | number | boolean> {
  const parsed = new URL(address);
  const secure = parsed.protocol === 'https:';
  return {
    httpHost: parsed.hostname,
    httpPort: Number(parsed.port || (secure ? 443 : 80)),
    httpSecure: secure,
    grpcHost: parsed.hostname,
    grpcPort,
    grpcSecure: secure,
  };
}

describe.skipIf(url === undefined)('[2] the shared suite on Weaviate', () => {
  vectorSuite(2, {
    attach: (name) =>
      WeaviateVectorStore.create(name)
        .weaviate(optionsOf(url ?? ''))
        .attach(),
  });
});

describe('[3.1] Weaviate', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  it('[3.1.1] a server that cannot be reached stops connect', async () => {
    const store = WeaviateVectorStore.create('missing')
      .weaviate({ httpHost: '127.0.0.1', httpPort: 1, grpcHost: '127.0.0.1', grpcPort: 1 })
      .attach();
    await expect(store.connect()).rejects.toThrow(VectorUnavailableError);
    expect(store.isConnected).toBe(false);
  }, 30_000);
});
