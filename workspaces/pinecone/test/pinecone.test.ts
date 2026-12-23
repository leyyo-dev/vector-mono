import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { config, ConfigLoadError, envSource, registry, Sealed } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { VectorDatabaseError, vectors, VectorUnavailableError } from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector-testing';
import {
  VECTOR_PINECONE_CONFIG,
  VectorPinecone,
  VectorPineconeConfig,
} from '@leyyo/vector-pinecone';
import { vitestKit } from '@leyyo/test/vitest';

/** The network failure of undici's fetch, as the client libraries let it through. */
const fetchFailed = (): TypeError =>
  new TypeError('fetch failed', {
    cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:1'), { code: 'ECONNREFUSED' }),
  });

// Runs against Pinecone when VECTOR_PINECONE_API_KEY is set, VECTOR_PINECONE_CONTROLLER_HOST_URL
// giving another control plane; skipped otherwise. Pinecone Local does not take the API version
// of this client yet.
const env = testTool.envOf('VECTOR_PINECONE');
const apiKey = env['apiKey'];
const url = env['controllerHostUrl'];

describe.skipIf(apiKey === undefined)('the shared suite on Pinecone', () => {
  vitestKit.useRealRun({ package: '@leyyo/vector-pinecone', target: 'Pinecone', kind: 'account' });
  vectorSuite(2, {
    attach: (name) =>
      VectorPinecone.create(name)
        .configure({
          apiKey: apiKey ?? '',
          ...(url === undefined ? {} : { controllerHostUrl: url }),
        })
        .attach(),
    settleMs: 20_000,
  });
});

describe('Pinecone', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  test('[vector-t149] a server that cannot be reached stops connect', async () => {
    const store = VectorPinecone.create('missing')
      .configure({ apiKey: 'x', controllerHostUrl: 'http://127.0.0.1:1' })
      .native({ maxRetries: 0 })
      .attach();
    await assert.rejects(store.connect(), VectorUnavailableError);
    assert.equal(store.isConnected, false);
  }, 30_000);
});

describe('config', () => {
  afterEach(() => {
    vectors.$testReset();
    config.$testReset();
    vi.unstubAllEnvs();
  });

  test('[vector-t150] reads VECTOR_PINECONE_*, PINECONE_CONTROLLER_HOST as an alias', () => {
    vi.stubEnv('VECTOR_PINECONE_CONTROLLER_HOST_URL', undefined);
    vi.stubEnv('VECTOR_PINECONE_API_KEY', 'secret');
    vi.stubEnv('PINECONE_CONTROLLER_HOST', 'http://pinecone:5080');
    vi.stubEnv('VECTOR_PINECONE_CLOUD', 'gcp');
    vi.stubEnv('VECTOR_PINECONE_REGION', 'europe-west4');
    vi.stubEnv('VECTOR_PINECONE_TIMEOUT_MS', '5000');
    const store = VectorPinecone.create().configure(VECTOR_PINECONE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    testMatch.like(store.$leyyo.options(), {
      apiKey: 'secret',
      controllerHostUrl: 'http://pinecone:5080',
      cloud: 'gcp',
      region: 'europe-west4',
      timeoutMs: 5000,
    });
  });

  test('[vector-t151] PINECONE_API_KEY is no alias: a missing key stops connect with the config error', async () => {
    vi.stubEnv('VECTOR_PINECONE_API_KEY', undefined);
    vi.stubEnv('PINECONE_API_KEY', 'secret');
    const store = VectorPinecone.create().configure(VECTOR_PINECONE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await assert.rejects(store.connect(), ConfigLoadError);
  });

  test('[vector-t152] a named store reads VECTOR_PINECONE_<NAME>_*', () => {
    vi.stubEnv('VECTOR_PINECONE_DOCS_API_KEY', 'docs-secret');
    const store = VectorPinecone.create('docs').configure(VECTOR_PINECONE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    testMatch.like(store.$leyyo.options(), { apiKey: 'docs-secret' });
  });

  test('[vector-t153] the connection fields are sealed (dsr.9.1), the tuning ones are not', () => {
    const sealed = registry.get(Sealed);
    const fields: (keyof VectorPineconeConfig)[] = [
      'apiKey',
      'controllerHostUrl',
      'cloud',
      'region',
      'environment',
      'timeoutMs',
    ];
    testMatch.same(
      fields.filter((f) => registry.has(VectorPineconeConfig, sealed, f)),
      ['apiKey', 'controllerHostUrl', 'cloud', 'region', 'environment'],
    );
  });
});

describe('errors', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  test('[vector-t154] only the network failure of fetch is VectorUnavailableError; another TypeError is a mistake', () => {
    const store = VectorPinecone.create('errors').configure({ apiKey: 'x' }).attach();
    assert.ok(store.mapError(fetchFailed()) instanceof VectorUnavailableError);
    const bug = store.mapError(new TypeError("Cannot read properties of undefined (reading 'id')"));
    assert.ok(bug instanceof VectorDatabaseError);
    assert.ok(!(bug instanceof VectorUnavailableError));
  });

  test('[vector-t155] a 500 of the server is VectorDatabaseError; only an unavailable service marks it down', () => {
    const store = VectorPinecone.create('statuses').configure({ apiKey: 'x' }).attach();
    const named = (name: string): Error => Object.assign(new Error(name), { name });
    const error = store.mapError(named('PineconeInternalServerError'));
    assert.ok(error instanceof VectorDatabaseError);
    assert.ok(!(error instanceof VectorUnavailableError));
    assert.ok(store.mapError(named('PineconeUnavailableError')) instanceof VectorUnavailableError);
  });
});

describe('batches', () => {
  /** A fake client with one index: it records the size of every call. */
  const clientOf = () => {
    const sizes: Record<string, number[]> = { upsert: [], fetch: [], delete: [] };
    const index = {
      upsert: ({ records }: { records: unknown[] }) => {
        sizes['upsert']?.push(records.length);
        return Promise.resolve();
      },
      fetch: ({ ids }: { ids: string[] }) => {
        sizes['fetch']?.push(ids.length);
        return Promise.resolve({
          records: Object.fromEntries(ids.map((i) => [i, { id: i, values: [1, 0] }])),
        });
      },
      deleteMany: ({ ids }: { ids: string[] }) => {
        sizes['delete']?.push(ids.length);
        return Promise.resolve();
      },
    };
    const native = {
      indexes: {
        describe: () =>
          Promise.resolve({
            name: 'docs',
            host: 'docs.example',
            schema: { fields: { v: { type: 'dense_vector', metric: 'cosine' } } },
          }),
      },
      index: () => index,
    };
    return { native, sizes };
  };
  const idsOf = (count: number): string[] =>
    Array.from({ length: count }, (_, index) => `r${String(index)}`);

  afterEach(() => {
    vectors.$testReset();
  });

  test('[vector-t156] reads and deletes 1,000 ids per call and writes 100 records per call, never above the limits of Pinecone', async () => {
    const store = VectorPinecone.create('batches').configure({ apiKey: 'x' }).attach();
    const calls = store as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    const { native, sizes } = clientOf();
    const ids = idsOf(2_345);
    await calls['upsertRecords']?.call(
      store,
      native,
      'docs',
      ids.slice(0, 250).map((i) => ({ id: i, vector: [1, 0] })),
    );
    const found = (await calls['fetchRecords']?.call(store, native, 'docs', ids)) as unknown[];
    await calls['deleteRecords']?.call(store, native, 'docs', ids);
    testMatch.same(sizes, {
      upsert: [100, 100, 50],
      fetch: [1000, 1000, 345],
      delete: [1000, 1000, 345],
    });
    assert.equal(found.length, 2_345);
  });
});

describe('the signal of a call', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  test('[vector-t157] a request of Pinecone is aborted at timeoutMs, so the server sees it end', async () => {
    const closed: number[] = [];
    // A server that takes every request and never answers.
    const server = createServer((request) => {
      request.on('close', () => closed.push(Date.now()));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const url = `http://127.0.0.1:${String(port)}`;
    try {
      const startedAt = Date.now();
      const store = VectorPinecone.create('hung')
        .configure({ apiKey: 'x', controllerHostUrl: url, timeoutMs: 200 })
        .native({ maxRetries: 0 })
        .attach();
      await assert.rejects(store.connect(), VectorUnavailableError);
      for (let tries = 0; tries < 50 && closed.length === 0; tries++) {
        await testTool.settle(20);
      }
      assert.equal(closed.length, 1);
      assert.ok((closed[0] ?? 0) - startedAt < 2000);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
