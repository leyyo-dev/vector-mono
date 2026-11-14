import { afterEach, describe, expect, it, vi } from 'vitest';
import { config, ConfigLoadError, envSource, registry, Sealed } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import {
  VectorAuthenticationError,
  VectorQueryError,
  VectorQuotaError,
  vectors,
  VectorTimeoutError,
  VectorUnavailableError,
} from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector/testing';
import { VECTOR_MILVUS_CONFIG, VectorMilvus, VectorMilvusConfig } from '@leyyo/vector-milvus';

// Runs against a server when VECTOR_MILVUS_ADDRESS is set (host:19530, with VECTOR_MILVUS_TOKEN
// when it checks users); skipped otherwise.
const env = testTool.envOf('VECTOR_MILVUS');
const address = env['address'];
const token = env['token'];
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
    const grpc = (code: number): Error => Object.assign(new Error('grpc'), { code });
    expect(store.mapError(grpc(4))).toBeInstanceOf(VectorTimeoutError);
    expect(store.mapError(grpc(14))).toBeInstanceOf(VectorUnavailableError);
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

  it('[3.2.3] the connection fields are sealed (dsr.9.1), the tuning ones are not', () => {
    const sealed = registry.get(Sealed);
    const fields: (keyof VectorMilvusConfig)[] = [
      'address',
      'token',
      'username',
      'password',
      'database',
      'ssl',
      'timeoutMs',
    ];
    expect(fields.filter((f) => registry.has(VectorMilvusConfig, sealed, f))).toEqual([
      'address',
      'token',
      'username',
      'password',
      'database',
      'ssl',
    ]);
  });
});

describe.skipIf(address === undefined)('[3.3] ids on a server', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  it('[3.3.1] an id with quotes and backslashes reads and deletes only itself', async () => {
    const store = VectorMilvus.create('hostile').configure(server).attach();
    await store.connect();
    const collection = `hostile_${String(Date.now())}`;
    await store.createCollection(collection, { dimension: 2 });
    try {
      const hostile = ['x"] or id not in ["', 'y\\', 'z\\"'];
      await store.upsert(collection, [
        { id: 'a', vector: [1, 0], metadata: {} },
        { id: 'b', vector: [0, 1], metadata: {} },
        ...hostile.map((id) => ({ id, vector: [1, 1], metadata: {} })),
      ]);
      expect((await store.get(collection, [hostile[0] ?? ''])).map((r) => r.id)).toEqual([
        hostile[0],
      ]);
      await store.delete(collection, ['x"] or id not in ["']);
      expect((await store.get(collection, ['a', 'b'])).map((r) => r.id).sort()).toEqual(['a', 'b']);
      await store.delete(collection, ['y\\', 'z\\"']);
      expect(await store.get(collection, hostile)).toEqual([]);
      expect(await store.count(collection)).toBe(2);
    } finally {
      await store.dropCollection(collection);
      await store.close();
    }
  }, 60_000);
});
