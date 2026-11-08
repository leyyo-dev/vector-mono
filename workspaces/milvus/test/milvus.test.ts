import { afterEach, describe, expect, it, vi } from 'vitest';
import { config, ConfigLoadError, envSource } from '@leyyo/core';
import {
  VectorAuthenticationError,
  VectorQueryError,
  VectorQuotaError,
  VectorUnavailableError,
  vectors,
} from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector/testing';
import { VECTOR_MILVUS_CONFIG, VectorMilvus } from '@leyyo/vector-milvus';

// Runs against a server when VECTOR_MILVUS_ADDRESS is set (host:19530, with VECTOR_MILVUS_TOKEN
// when it checks users); skipped otherwise.
const address = process.env['VECTOR_MILVUS_ADDRESS'];
const token = process.env['VECTOR_MILVUS_TOKEN'];
const server = { address: address ?? '', ...(token === undefined ? {} : { token }) };

describe.skipIf(address === undefined)('[2] the shared suite on Milvus', () => {
  vectorSuite(2, {
    attach: (name) => VectorMilvus.create(name).configure(server).attach(),
  });
});

describe('[3.1] Milvus', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  it('[3.1.1] a server that cannot be reached stops connect', async () => {
    const store = VectorMilvus.create('missing')
      .configure({ address: '127.0.0.1:1', timeoutMs: 3000 })
      .native({ timeout: 1000 })
      .attach();
    await expect(store.connect()).rejects.toThrow(VectorUnavailableError);
    expect(store.isConnected).toBe(false);
  }, 30_000);

  it('[3.1.2] maps the failed answer the SDK throws', () => {
    const store = VectorMilvus.create('answer').configure({ address: '127.0.0.1:1' }).attach();
    const answer = (error_code: string, code: number): object => ({
      status: { error_code, code, reason: 'x' },
    });
    expect(store.mapError(answer('CollectionNotExists', 100))).toBeInstanceOf(VectorQueryError);
    expect(store.mapError(answer('PermissionDenied', 0))).toBeInstanceOf(VectorAuthenticationError);
    expect(store.mapError(answer('RateLimit', 0))).toBeInstanceOf(VectorQuotaError);
  });
});

describe('[3.2] config', () => {
  afterEach(() => {
    vectors.$testReset();
    config.$testReset();
    vi.unstubAllEnvs();
  });

  it('[3.2.1] reads VECTOR_MILVUS_*, and VECTOR_MILVUS_<NAME>_* for a named store', () => {
    vi.stubEnv('VECTOR_MILVUS_ADDRESS', 'milvus:19530');
    vi.stubEnv('VECTOR_MILVUS_USERNAME', 'yelmer');
    vi.stubEnv('VECTOR_MILVUS_PASSWORD', 'secret');
    vi.stubEnv('VECTOR_MILVUS_DATABASE', 'docs');
    vi.stubEnv('VECTOR_MILVUS_SSL', 'true');
    vi.stubEnv('VECTOR_MILVUS_TIMEOUT_MS', '5000');
    vi.stubEnv('VECTOR_MILVUS_DOCS_ADDRESS', 'docs:19530');
    const main = VectorMilvus.create().configure(VECTOR_MILVUS_CONFIG).attach();
    const docs = VectorMilvus.create('docs').configure(VECTOR_MILVUS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    expect(main.$leyyo.options()).toMatchObject({
      address: 'milvus:19530',
      username: 'yelmer',
      password: 'secret',
      database: 'docs',
      ssl: true,
      timeoutMs: 5000,
    });
    expect(docs.$leyyo.options()).toMatchObject({ address: 'docs:19530' });
  });

  it('[3.2.2] a missing config stops connect with the config error', async () => {
    vi.stubEnv('VECTOR_MILVUS_ADDRESS', undefined);
    const store = VectorMilvus.create().configure(VECTOR_MILVUS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await expect(store.connect()).rejects.toBeInstanceOf(ConfigLoadError);
  });
});
