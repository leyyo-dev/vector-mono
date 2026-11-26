import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, ConfigLoadError, envSource, registry, Sealed } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  VectorDatabaseError,
  vectors,
  VectorTimeoutError,
  VectorUnavailableError,
} from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector/testing/suite';
import { VECTOR_CHROMA_CONFIG, VectorChroma, VectorChromaConfig } from '@leyyo/vector-chroma';

/** The network failure of undici's fetch, as the client libraries let it through. */
const fetchFailed = (): TypeError =>
  new TypeError('fetch failed', {
    cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:1'), { code: 'ECONNREFUSED' }),
  });

// Runs against a server when VECTOR_CHROMA_HOST is set (with VECTOR_CHROMA_PORT, 8000 by
// default); skipped otherwise.
const env = testTool.envOf('VECTOR_CHROMA');
const host = env['host'];
const port = env['port'];
const server = { host: host ?? '', ...(port === undefined ? {} : { port: Number(port) }) };

describe.skipIf(host === undefined)('the shared suite on Chroma', () => {
  vectorSuite(2, {
    attach: (name) => VectorChroma.create(name).configure(server).attach(),
  });
});

describe('Chroma', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  test('[vector-t96] a server that cannot be reached stops connect', async () => {
    const store = VectorChroma.create('missing').configure({ host: '127.0.0.1', port: 1 }).attach();
    await assert.rejects(store.connect(), VectorUnavailableError);
    assert.equal(store.isConnected, false);
  });

  test('[vector-t97] an upsert is one call of Chroma upsert, removing the keys a record lost', async () => {
    const store = VectorChroma.create('upsert').configure({ host: '127.0.0.1' }).attach();
    const calls: string[] = [];
    let sent: unknown;
    const target = {
      get: () => {
        calls.push('get');
        return Promise.resolve({ ids: ['a'], metadatas: [{ kind: 'old', stale: 1 }] });
      },
      upsert: (args: unknown) => {
        calls.push('upsert');
        sent = args;
        return Promise.resolve();
      },
      delete: () => {
        calls.push('delete');
        return Promise.resolve();
      },
      add: () => {
        calls.push('add');
        return Promise.resolve();
      },
    };
    const native = { getCollection: () => Promise.resolve(target) };
    await (
      store as unknown as {
        upsertRecords(n: unknown, c: string, r: readonly unknown[]): Promise<void>;
      }
    ).upsertRecords(native, 'items', [
      { id: 'a', vector: [1, 2], metadata: { kind: 'new' } },
      { id: 'b', vector: [3, 4] },
    ]);
    testMatch.same(calls, ['get', 'upsert']);
    testMatch.same(sent, {
      ids: ['a', 'b'],
      embeddings: [
        [1, 2],
        [3, 4],
      ],
      metadatas: [{ kind: 'new', stale: null }, null],
    });
  });
});

describe('config', () => {
  afterEach(() => {
    vectors.$testReset();
    config.$testReset();
    vi.unstubAllEnvs();
  });

  test('[vector-t98] reads VECTOR_CHROMA_*, the client variables as aliases', () => {
    for (const key of ['VECTOR_CHROMA_TENANT', 'VECTOR_CHROMA_DATABASE']) {
      vi.stubEnv(key, undefined);
    }
    vi.stubEnv('VECTOR_CHROMA_HOST', 'chroma');
    vi.stubEnv('VECTOR_CHROMA_PORT', '8001');
    vi.stubEnv('VECTOR_CHROMA_SSL', 'true');
    vi.stubEnv('VECTOR_CHROMA_API_KEY', 'secret');
    vi.stubEnv('VECTOR_CHROMA_TIMEOUT_MS', '5000');
    vi.stubEnv('CHROMA_TENANT', 'acme');
    vi.stubEnv('CHROMA_DATABASE', 'docs');
    const store = VectorChroma.create().configure(VECTOR_CHROMA_CONFIG).attach();
    config.load({ sources: [envSource()] });
    testMatch.like(store.$leyyo.options(), {
      host: 'chroma',
      port: 8001,
      ssl: true,
      tenant: 'acme',
      database: 'docs',
      apiKey: 'secret',
      timeoutMs: 5000,
    });
  });

  test('[vector-t99] a missing config stops connect with the config error', async () => {
    vi.stubEnv('VECTOR_CHROMA_HOST', undefined);
    const store = VectorChroma.create().configure(VECTOR_CHROMA_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await assert.rejects(store.connect(), ConfigLoadError);
  });

  test('[vector-t100] a named store reads VECTOR_CHROMA_<NAME>_*', () => {
    vi.stubEnv('VECTOR_CHROMA_DOCS_HOST', 'docs');
    const store = VectorChroma.create('docs').configure(VECTOR_CHROMA_CONFIG).attach();
    config.load({ sources: [envSource()] });
    testMatch.like(store.$leyyo.options(), { host: 'docs' });
  });

  test('[vector-t101] the connection fields are sealed (dsr.9.1), the tuning ones are not', () => {
    const sealed = registry.get(Sealed);
    const fields: (keyof VectorChromaConfig)[] = [
      'host',
      'port',
      'ssl',
      'tenant',
      'database',
      'apiKey',
      'timeoutMs',
    ];
    testMatch.same(
      fields.filter((f) => registry.has(VectorChromaConfig, sealed, f)),
      ['host', 'port', 'ssl', 'tenant', 'database', 'apiKey'],
    );
  });
});

describe('errors', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  test('[vector-t102] only the network failure of fetch is VectorUnavailableError; another TypeError is a mistake', () => {
    const store = VectorChroma.create('errors').configure({ host: '127.0.0.1', port: 1 }).attach();
    assert.ok(store.mapError(fetchFailed()) instanceof VectorUnavailableError);
    const bug = store.mapError(new TypeError("Cannot read properties of undefined (reading 'id')"));
    assert.ok(bug instanceof VectorDatabaseError);
    assert.ok(!(bug instanceof VectorUnavailableError));
  });

  test('[vector-t103] a 500 of the server is VectorDatabaseError; only 502 and 503 are VectorUnavailableError, 504 a timeout', () => {
    const store = VectorChroma.create('statuses')
      .configure({ host: 'http://127.0.0.1:1' })
      .attach();
    const answer = (message: string): Error =>
      Object.assign(new Error(message), { name: 'ChromaServerError' });
    for (const message of ['500: Internal Server Error', 'the index is corrupt']) {
      const error = store.mapError(answer(message));
      assert.ok(error instanceof VectorDatabaseError, message);
      assert.ok(!(error instanceof VectorUnavailableError), message);
    }
    assert.ok(store.mapError(answer('502: Bad Gateway')) instanceof VectorUnavailableError);
    assert.ok(store.mapError(answer('503: Service Unavailable')) instanceof VectorUnavailableError);
    assert.ok(store.mapError(answer('504: Gateway Timeout')) instanceof VectorTimeoutError);
  });
});
