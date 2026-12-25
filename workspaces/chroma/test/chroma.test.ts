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
import { vectorSuite } from '@leyyo/vector-testing';
import { VECTOR_CHROMA_CONFIG, VectorChroma, VectorChromaConfig } from '@leyyo/vector-chroma';
import { chroma } from '@leyyo/vector-chroma/sdk';
import { vitestKit } from '@leyyo/test/vitest';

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
  vitestKit.useRealRun({
    package: '@leyyo/vector-chroma',
    target: 'Chroma (chromadb/chroma:latest)',
    kind: 'container',
  });
  vectorSuite(2, {
    attach: (name) => VectorChroma.create(name).configure(server).attach(),
  });

  test('[vector-t268] a record that loses metadata keys never leaves the server, and loses them', async () => {
    const store = VectorChroma.create('losing').configure(server).attach();
    await store.connect();
    const collection = `leyyo_losing_${String(process.pid)}`;
    await store.createCollection(collection, { dimension: 2 });
    try {
      await store.upsert(collection, [
        { id: 'a', vector: [1, 0], metadata: { keep: 'x', drop: 1 } },
        { id: 'b', vector: [0, 1], metadata: { only: true } },
      ]);
      await store.upsert(collection, [
        { id: 'a', vector: [0, 1], metadata: { keep: 'y' } },
        { id: 'b', vector: [1, 0] },
      ]);
      testMatch.same(await store.get(collection, ['a', 'b']), [
        { id: 'a', vector: [0, 1], metadata: { keep: 'y' } },
        { id: 'b', vector: [1, 0], metadata: {} },
      ]);
    } finally {
      await store.dropCollection(collection);
      await store.close();
    }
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

  /** A Chroma collection that records its calls; `stored` is the metadata the server holds. */
  const fakeCollection = (stored: Readonly<Record<string, Record<string, unknown>>>) => {
    const calls: [string, unknown][] = [];
    const target = {
      get: (args: { ids: string[] }) => {
        calls.push(['get', args.ids]);
        const ids = args.ids.filter((id) => stored[id] !== undefined);
        return Promise.resolve({ ids, metadatas: ids.map((id) => stored[id]) });
      },
      upsert: (args: unknown) => {
        calls.push(['upsert', args]);
        return Promise.resolve();
      },
      delete: (args: { ids: string[] }) => {
        calls.push(['delete', args.ids]);
        return Promise.resolve();
      },
    };
    return { calls, native: { getCollection: () => Promise.resolve(target) } };
  };

  /** Runs the driver's upsert on a fake client. */
  const upsertOn = (native: unknown, records: readonly unknown[]): Promise<void> => {
    const store = VectorChroma.create('upsert').configure({ host: '127.0.0.1' }).attach();
    return (
      store as unknown as {
        upsertRecords(n: unknown, c: string, r: readonly unknown[]): Promise<void>;
      }
    ).upsertRecords(native, 'items', records);
  };

  test('[vector-t97] an upsert that keeps every stored key is one call of Chroma upsert', async () => {
    const { calls, native } = fakeCollection({ a: { kind: 'old' } });
    await upsertOn(native, [
      { id: 'a', vector: [1, 2], metadata: { kind: 'new', extra: 1 } },
      { id: 'b', vector: [3, 4] },
    ]);
    testMatch.same(calls, [
      ['get', ['a', 'b']],
      [
        'upsert',
        {
          ids: ['a', 'b'],
          embeddings: [
            [1, 2],
            [3, 4],
          ],
          metadatas: [{ kind: 'new', extra: 1 }, null],
        },
      ],
    ]);
  });

  test('[vector-t226] the keys a known record loses are removed by the one upsert; nothing is deleted', async () => {
    const { calls, native } = fakeCollection({
      a: { kind: 'old', stale: 1 },
      b: { kind: 'old' },
      c: { kind: 'old' },
    });
    await upsertOn(native, [
      { id: 'a', vector: [1, 2], metadata: { kind: 'new' } },
      { id: 'b', vector: [3, 4], metadata: { kind: 'new' } },
      { id: 'c', vector: [5, 6] },
    ]);
    testMatch.same(
      calls.map(([name]) => name),
      ['get', 'upsert'],
    );
    // As the server gets it: `null` removes a key.
    testMatch.same(JSON.parse(JSON.stringify(calls[1]?.[1])), {
      ids: ['a', 'b', 'c'],
      embeddings: [
        [1, 2],
        [3, 4],
        [5, 6],
      ],
      metadatas: [{ kind: 'new', stale: null }, { kind: 'new' }, { kind: null }],
    });
  });
});

describe('the Chroma client', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test('[vector-t227] drops a null metadata value before it sends an upsert, so the driver cannot remove a key with it', async () => {
    const bodies: string[] = [];
    const json = (value: unknown): Response =>
      new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
    vi.stubGlobal('fetch', async (input: Request | string | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      if (request.url.endsWith('/upsert')) {
        bodies.push(await request.text());
        return json({});
      }
      if (request.url.endsWith('/pre-flight-checks')) {
        return json({ max_batch_size: 100 });
      }
      return json({
        id: '00000000-0000-0000-0000-000000000001',
        name: 'items',
        configuration_json: {},
        metadata: null,
        tenant: 't',
        database: 'd',
      });
    });
    const client = new chroma.ChromaClient({
      host: '127.0.0.1',
      port: 1,
      tenant: 't',
      database: 'd',
    });
    const items = await client.getCollection({ name: 'items' });
    await items.upsert({
      ids: ['a'],
      embeddings: [[1, 2]],
      metadatas: [{ kind: 'new', stale: null }],
    });
    // When this fails, the client sends `null` (the server removes the key with it), and the driver
    // can go back to one upsert that sends the lost keys as `null` (vector-t226).
    testMatch.same(
      bodies.map((b) => JSON.parse(b) as unknown),
      [{ ids: ['a'], embeddings: [[1, 2]], metadatas: [{ kind: 'new' }] }],
    );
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
      'insecure',
    ];
    testMatch.same(
      fields.filter((f) => registry.has(VectorChromaConfig, sealed, f)),
      ['host', 'port', 'ssl', 'tenant', 'database', 'apiKey', 'insecure'],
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
