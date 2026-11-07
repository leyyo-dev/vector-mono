import { afterEach, describe, expect, it } from 'vitest';
import { VectorUnavailableError, vectors } from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector/testing';
import { ChromaVectorStore } from '@leyyo/vector-chroma';

const url = process.env['CHROMA_URL'];

/** The client options of a URL such as `http://localhost:8000`. */
function optionsOf(address: string): { host: string; port: number; ssl: boolean } {
  const parsed = new URL(address);
  const ssl = parsed.protocol === 'https:';
  return { host: parsed.hostname, port: Number(parsed.port || (ssl ? 443 : 80)), ssl };
}

describe.skipIf(url === undefined)('[2] the shared suite on Chroma', () => {
  vectorSuite(2, {
    attach: (name) =>
      ChromaVectorStore.create(name)
        .chroma(optionsOf(url ?? ''))
        .attach(),
  });
});

describe('[3.1] Chroma', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  it('[3.1.1] a server that cannot be reached stops connect', async () => {
    const store = ChromaVectorStore.create('missing')
      .chroma({ host: '127.0.0.1', port: 1 })
      .attach();
    await expect(store.connect()).rejects.toThrow(VectorUnavailableError);
    expect(store.isConnected).toBe(false);
  });
});
