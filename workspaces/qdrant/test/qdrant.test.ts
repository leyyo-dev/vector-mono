import { afterEach, beforeEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  config,
  ConfigLoadError,
  envSource,
  registry,
  Sealed,
  sourceHookTool,
  type SourceOpened,
} from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  VectorDatabaseError,
  vectors,
  VectorTimeoutError,
  VectorUnavailableError,
} from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector-testing';
import { VECTOR_QDRANT_CONFIG, VectorQdrant, VectorQdrantConfig } from '@leyyo/vector-qdrant';
import { vitestKit } from '@leyyo/test/vitest';
import { uuidV5 } from '../src/uuid-v5.ts';

/** The network failure of undici's fetch, as the client libraries let it through. */
const fetchFailed = (): TypeError =>
  new TypeError('fetch failed', {
    cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:1'), { code: 'ECONNREFUSED' }),
  });

// Runs against a server when VECTOR_QDRANT_URL is set (with VECTOR_QDRANT_API_KEY for a server
// with authentication); skipped otherwise.
const env = testTool.envOf('VECTOR_QDRANT');
const url = env['url'];
const apiKey = env['apiKey'];
const server = { url: url ?? '', ...(apiKey === undefined ? {} : { apiKey }) };

describe.skipIf(url === undefined)('the shared suite on Qdrant', () => {
  vitestKit.useRealRun({
    package: '@leyyo/vector-qdrant',
    target: 'Qdrant (qdrant/qdrant:latest)',
    kind: 'container',
  });
  vectorSuite(2, {
    attach: (name) => VectorQdrant.create(name).configure(server).attach(),
    isNormalizing: true,
  });
});

describe('Qdrant', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  test('[vector-t170] a server that cannot be reached stops connect', async () => {
    const store = VectorQdrant.create('missing')
      .configure({ url: 'http://127.0.0.1:1' })
      .native({ timeout: 1000 })
      .attach();
    await assert.rejects(store.connect(), VectorUnavailableError);
    assert.equal(store.isConnected, false);
  });

  test.skipIf(url === undefined)(
    '[vector-t171] keeps an id that is a UUID as the point id',
    async () => {
      const store = VectorQdrant.create('uuid').configure(server).attach();
      await store.connect();
      const collection = `leyyo_uuid_${String(process.pid)}`;
      await store.createCollection(collection, { dimension: 2 });
      const id = '0b5e4a8c-4f6d-4c1e-9a3b-2d7f8e6c5b4a';
      await store.upsert(collection, [
        { id, vector: [1, 0] },
        { id: 'plain', vector: [0, 1] },
      ]);
      const points = await store.native.retrieve(collection, { ids: [id] });
      testMatch.same(
        points.map((p) => p.id),
        [id],
      );
      testMatch.same(
        (await store.get(collection, ['plain', id])).map((r) => r.id),
        ['plain', id],
      );
      await store.dropCollection(collection);
      await store.close();
    },
  );
});

describe('config', () => {
  afterEach(() => {
    vectors.$testReset();
    config.$testReset();
    vi.unstubAllEnvs();
  });

  test('[vector-t172] reads VECTOR_QDRANT_*, and VECTOR_QDRANT_<NAME>_* for a named store', () => {
    vi.stubEnv('VECTOR_QDRANT_URL', 'https://qdrant:6333');
    vi.stubEnv('VECTOR_QDRANT_API_KEY', 'secret');
    vi.stubEnv('VECTOR_QDRANT_TIMEOUT_MS', '5000');
    vi.stubEnv('VECTOR_QDRANT_DOCS_URL', 'https://docs:6333');
    const main = VectorQdrant.create().configure(VECTOR_QDRANT_CONFIG).attach();
    const docs = VectorQdrant.create('docs').configure(VECTOR_QDRANT_CONFIG).attach();
    config.load({ sources: [envSource()] });
    testMatch.like(main.$leyyo.options(), {
      url: 'https://qdrant:6333',
      apiKey: 'secret',
      timeoutMs: 5000,
    });
    testMatch.like(docs.$leyyo.options(), { url: 'https://docs:6333' });
  });

  test('[vector-t173] a missing config stops connect with the config error', async () => {
    vi.stubEnv('VECTOR_QDRANT_URL', undefined);
    const store = VectorQdrant.create().configure(VECTOR_QDRANT_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await assert.rejects(store.connect(), ConfigLoadError);
  });

  test('[vector-t174] the connection fields are sealed (dsr.9.1), the tuning ones are not', () => {
    const sealed = registry.get(Sealed);
    const fields: (keyof VectorQdrantConfig)[] = ['url', 'apiKey', 'timeoutMs', 'insecure'];
    testMatch.same(
      fields.filter((f) => registry.has(VectorQdrantConfig, sealed, f)),
      ['url', 'apiKey', 'insecure'],
    );
  });
});

describe('hooks', () => {
  const key = { id: 'k1', secret: 'hook-key' };

  beforeEach(() => {
    // No server: the driver's own open and close are replaced.
    const proto = VectorQdrant.prototype as unknown as {
      open(): Promise<unknown>;
      shut(native: unknown): Promise<void>;
    };
    vi.spyOn(proto, 'open').mockResolvedValue({});
    vi.spyOn(proto, 'shut').mockResolvedValue(undefined);
  });

  afterEach(() => {
    vectors.$testReset();
    config.$testReset();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  test('[vector-t175] the apiKey given in options reaches a hook as a digest, never in clear', async () => {
    const events: SourceOpened[] = [];
    vectors.hook({ opened: (e) => void events.push(e) }, { digestKey: key });
    const db = VectorQdrant.create()
      .configure({ url: 'https://qdrant:6333', apiKey: 'the-key' })
      .attach();
    await db.connect();
    await testTool.flush();
    testMatch.like(events[0], {
      area: 'vector',
      tech: 'qdrant',
      name: 'main',
      given: 'options',
      fields: { url: 'https://qdrant:6333' },
    });
    testMatch.same(events[0]?.fields['apiKey'], sourceHookTool.digest('the-key', key));
    assert.ok(!JSON.stringify(events).includes('the-key'));
    await db.close();
  });

  test('[vector-t176] a hook without a key leaves the secret out and names it in omitted', async () => {
    const sent: object[] = [];
    vectors.hook({
      send: (_channel, data) => {
        sent.push(data);
        return Promise.resolve();
      },
      request: () => Promise.reject(new Error('not used')),
      consume: () => Promise.resolve(() => Promise.resolve()),
    });
    const db = VectorQdrant.create()
      .configure({ url: 'https://qdrant:6333', apiKey: 'the-key' })
      .attach();
    await db.connect();
    await testTool.flush();
    testMatch.like(sent[0], { omitted: ['apiKey'] });
    assert.ok(!JSON.stringify(sent).includes('the-key'));
    await db.close();
  });

  test('[vector-t177] a config gives its FQN, prefix and key sources, the secret as a digest', async () => {
    vi.stubEnv('VECTOR_QDRANT_API_KEY', 'the-key');
    vi.stubEnv('VECTOR_QDRANT_URL', 'https://qdrant:6333');
    const events: SourceOpened[] = [];
    vectors.hook({ opened: (e) => void events.push(e) }, { digestKey: key });
    const db = VectorQdrant.create().configure(VECTOR_QDRANT_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await db.connect();
    await testTool.flush();
    testMatch.like(events[0], {
      given: 'config',
      config: { fqn: VECTOR_QDRANT_CONFIG, prefix: 'VECTOR_QDRANT' },
    });
    assert.ok((events[0]?.config?.keys.length ?? NaN) > 0);
    testMatch.same(events[0]?.fields['apiKey'], sourceHookTool.digest('the-key', key));
    assert.ok(!JSON.stringify(events).includes('the-key'));
    await db.close();
  });
});

describe('UUID v5', () => {
  // DNS and URL namespaces of RFC 9562 (section 6.6, formerly RFC 4122 appendix C).
  const dns = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
  const url = '6ba7b811-9dad-11d1-80b4-00c04fd430c8';

  test('[vector-t178] gives the test vector of RFC 9562 (appendix A.4)', () => {
    assert.equal(uuidV5.of(dns, 'www.example.com'), '2ed6657d-e927-568b-95e1-2665a8aea6a2');
  });

  test('[vector-t179] gives the UUIDs of other implementations (Python uuid.uuid5)', () => {
    assert.equal(uuidV5.of(dns, 'python.org'), '886313e1-3b8a-5372-9b90-0c9aee199e5d');
    assert.equal(
      uuidV5.of(url, 'http://www.ietf.org/rfc/rfc4122.txt'),
      'd0690b3c-b29d-52e7-81b0-d573b503f2d4',
    );
  });

  test('[vector-t180] hashes a name as UTF-8 and sets the version and the variant', () => {
    const id = uuidV5.of('6f1c2a4e-8b3d-4f5a-9c7e-1d2b3a4c5d6e', 'ğüşİ-ü');
    assert.equal(id, '3e1dbcdb-c4a6-509d-a710-f709af259e0e');
    assert.equal(id[14], '5');
    assert.ok((['8', '9', 'a', 'b'] as unknown[]).includes(id[19]));
  });

  test('[vector-t181] keeps the point ids of the driver: the same record id gives the same UUID', () => {
    assert.equal(
      uuidV5.of('6f1c2a4e-8b3d-4f5a-9c7e-1d2b3a4c5d6e', 'doc-1'),
      '45dbfbff-b190-5efb-99fa-4375ee621089',
    );
  });
});

describe('errors', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  test('[vector-t182] only the network failure of fetch is VectorUnavailableError; another TypeError is a mistake', () => {
    const store = VectorQdrant.create('errors').configure({ url: 'http://127.0.0.1:1' }).attach();
    assert.ok(store.mapError(fetchFailed()) instanceof VectorUnavailableError);
    const bug = store.mapError(new TypeError("Cannot read properties of undefined (reading 'id')"));
    assert.ok(bug instanceof VectorDatabaseError);
    assert.ok(!(bug instanceof VectorUnavailableError));
  });

  test('[vector-t183] a 500 of the server is VectorDatabaseError; only 502 and 503 are VectorUnavailableError', () => {
    const store = VectorQdrant.create('statuses').configure({ url: 'http://127.0.0.1:1' }).attach();
    const answer = (status: number): Error =>
      Object.assign(new Error(`Unexpected Response: ${String(status)}`), { status });
    for (const status of [500, 501, 507]) {
      const error = store.mapError(answer(status));
      assert.ok(error instanceof VectorDatabaseError, String(status));
      assert.ok(!(error instanceof VectorUnavailableError), String(status));
    }
    assert.ok(store.mapError(answer(502)) instanceof VectorUnavailableError);
    assert.ok(store.mapError(answer(503)) instanceof VectorUnavailableError);
    assert.ok(store.mapError(answer(504)) instanceof VectorTimeoutError);
  });

  test('[vector-t184] a request is aborted at timeoutMs, so the server sees it end', async () => {
    const closed: number[] = [];
    // A server that takes every request and never answers.
    const server = createServer((request) => {
      request.on('close', () => closed.push(Date.now()));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const startedAt = Date.now();
      const store = VectorQdrant.create('hung')
        .configure({ url: `http://127.0.0.1:${String(port)}`, timeoutMs: 100 })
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
