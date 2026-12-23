import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, ConfigLoadError, envSource, registry, Sealed } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  VectorAuthenticationError,
  VectorQueryError,
  VectorQuotaError,
  vectors,
  VectorTimeoutError,
  VectorUnavailableError,
} from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector-testing';
import { VECTOR_MILVUS_CONFIG, VectorMilvus, VectorMilvusConfig } from '@leyyo/vector-milvus';
import { milvus } from '@leyyo/vector-milvus/sdk';
import { vitestKit } from '@leyyo/test/vitest';

const { MilvusClient } = milvus;
type MilvusClient = InstanceType<typeof MilvusClient>;

// Runs against a server when VECTOR_MILVUS_ADDRESS is set (host:19530, with VECTOR_MILVUS_TOKEN
// when it checks users); skipped otherwise.
const env = testTool.envOf('VECTOR_MILVUS');
const address = env['address'];
const token = env['token'];
const server = { address: address ?? '', ...(token === undefined ? {} : { token }) };

describe.skipIf(address === undefined)('the shared suite on Milvus', () => {
  vitestKit.useRealRun({
    package: '@leyyo/vector-milvus',
    target: 'Milvus (milvusdb/milvus:latest)',
    kind: 'container',
  });
  vectorSuite(2, {
    attach: (name) => VectorMilvus.create(name).configure(server).attach(),
  });
});

describe('Milvus', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  test('[vector-t137] a server that cannot be reached stops connect', async () => {
    const store = VectorMilvus.create('missing')
      .configure({ address: '127.0.0.1:1', timeoutMs: 3000 })
      .native({ timeout: 1000 })
      .attach();
    await assert.rejects(store.connect(), VectorUnavailableError);
    assert.equal(store.isConnected, false);
  }, 30_000);

  test('[vector-t138] maps the failed answer the SDK throws', () => {
    const store = VectorMilvus.create('answer').configure({ address: '127.0.0.1:1' }).attach();
    const answer = (error_code: string, code: number): object => ({
      status: { error_code, code, reason: 'x' },
    });
    assert.ok(store.mapError(answer('CollectionNotExists', 100)) instanceof VectorQueryError);
    assert.ok(store.mapError(answer('PermissionDenied', 0)) instanceof VectorAuthenticationError);
    assert.ok(store.mapError(answer('RateLimit', 0)) instanceof VectorQuotaError);
    const grpc = (code: number): Error => Object.assign(new Error('grpc'), { code });
    assert.ok(store.mapError(grpc(4)) instanceof VectorTimeoutError);
    assert.ok(store.mapError(grpc(14)) instanceof VectorUnavailableError);
  });

  test('[vector-t139] the gRPC deadline of a request is timeoutMs, so Milvus cancels it; .native(...) may set its own', async () => {
    /** The deadline of the client a failed connect opened and closed. */
    const deadlineOf = async (store: VectorMilvus): Promise<unknown> => {
      const closed: unknown[] = [];
      const spy = vi.spyOn(MilvusClient.prototype, 'closeConnection').mockImplementation(function (
        this: MilvusClient,
      ) {
        closed.push((this as unknown as { timeout: unknown }).timeout);
        return Promise.resolve(0 as never);
      });
      try {
        await assert.rejects(store.connect(), VectorUnavailableError);
      } finally {
        spy.mockRestore();
      }
      return closed[0];
    };
    const own = VectorMilvus.create('deadline')
      .configure({ address: '127.0.0.1:1', timeoutMs: 1500 })
      .attach();
    assert.equal(await deadlineOf(own), 1500);
    const given = VectorMilvus.create('given')
      .configure({ address: '127.0.0.1:1', timeoutMs: 3000 })
      .native({ timeout: 1000 })
      .attach();
    assert.equal(await deadlineOf(given), 1000);
  }, 30_000);
});

describe('config', () => {
  afterEach(() => {
    vectors.$testReset();
    config.$testReset();
    vi.unstubAllEnvs();
  });

  test('[vector-t140] reads VECTOR_MILVUS_*, and VECTOR_MILVUS_<NAME>_* for a named store', () => {
    vi.stubEnv('VECTOR_MILVUS_ADDRESS', 'milvus:19530');
    vi.stubEnv('VECTOR_MILVUS_USERNAME', 'leyyo');
    vi.stubEnv('VECTOR_MILVUS_PASSWORD', 'secret');
    vi.stubEnv('VECTOR_MILVUS_DATABASE', 'docs');
    vi.stubEnv('VECTOR_MILVUS_SSL', 'true');
    vi.stubEnv('VECTOR_MILVUS_TIMEOUT_MS', '5000');
    vi.stubEnv('VECTOR_MILVUS_DOCS_ADDRESS', 'docs:19530');
    const main = VectorMilvus.create().configure(VECTOR_MILVUS_CONFIG).attach();
    const docs = VectorMilvus.create('docs').configure(VECTOR_MILVUS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    testMatch.like(main.$leyyo.options(), {
      address: 'milvus:19530',
      username: 'leyyo',
      password: 'secret',
      database: 'docs',
      ssl: true,
      timeoutMs: 5000,
    });
    testMatch.like(docs.$leyyo.options(), { address: 'docs:19530' });
  });

  test('[vector-t141] a missing config stops connect with the config error', async () => {
    vi.stubEnv('VECTOR_MILVUS_ADDRESS', undefined);
    const store = VectorMilvus.create().configure(VECTOR_MILVUS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await assert.rejects(store.connect(), ConfigLoadError);
  });

  test('[vector-t142] the connection fields are sealed (dsr.9.1), the tuning ones are not', () => {
    const sealed = registry.get(Sealed);
    const fields: (keyof VectorMilvusConfig)[] = [
      'address',
      'token',
      'username',
      'password',
      'database',
      'ssl',
      'timeoutMs',
      'insecure',
    ];
    testMatch.same(
      fields.filter((f) => registry.has(VectorMilvusConfig, sealed, f)),
      ['address', 'token', 'username', 'password', 'database', 'ssl', 'insecure'],
    );
  });
});

describe.skipIf(address === undefined)('ids on a server', () => {
  vitestKit.useRealRun({
    package: '@leyyo/vector-milvus',
    target: 'Milvus (milvusdb/milvus:latest)',
    kind: 'container',
  });
  afterEach(() => {
    vectors.$testReset();
  });

  test('[vector-t143] an id with quotes and backslashes reads and deletes only itself', async () => {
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
      testMatch.same(
        (await store.get(collection, [hostile[0] ?? ''])).map((r) => r.id),
        [hostile[0]],
      );
      await store.delete(collection, ['x"] or id not in ["']);
      testMatch.same((await store.get(collection, ['a', 'b'])).map((r) => r.id).sort(), ['a', 'b']);
      await store.delete(collection, ['y\\', 'z\\"']);
      testMatch.same(await store.get(collection, hostile), []);
      assert.equal(await store.count(collection), 2);
    } finally {
      await store.dropCollection(collection);
      await store.close();
    }
  }, 60_000);
});
