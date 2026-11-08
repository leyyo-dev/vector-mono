import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { config, ConfigLoadError, envSource, sourceHookTool, type SourceOpened } from '@leyyo/core';
import { VectorUnavailableError, vectors } from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector/testing';
import { VECTOR_QDRANT_CONFIG, VectorQdrant } from '@leyyo/vector-qdrant';

// Runs against a server when VECTOR_QDRANT_URL is set (with VECTOR_QDRANT_API_KEY for a server
// with authentication); skipped otherwise.
const url = process.env['VECTOR_QDRANT_URL'];
const apiKey = process.env['VECTOR_QDRANT_API_KEY'];
const server = { url: url ?? '', ...(apiKey === undefined ? {} : { apiKey }) };

describe.skipIf(url === undefined)('[2] the shared suite on Qdrant', () => {
  vectorSuite(2, {
    attach: (name) => VectorQdrant.create(name).configure(server).attach(),
    isNormalizing: true,
  });
});

describe('[3.1] Qdrant', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  it('[3.1.1] a server that cannot be reached stops connect', async () => {
    const store = VectorQdrant.create('missing')
      .configure({ url: 'http://127.0.0.1:1' })
      .native({ timeout: 1000 })
      .attach();
    await expect(store.connect()).rejects.toThrow(VectorUnavailableError);
    expect(store.isConnected).toBe(false);
  });

  it.skipIf(url === undefined)('[3.1.2] keeps an id that is a UUID as the point id', async () => {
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
    expect(points.map((p) => p.id)).toEqual([id]);
    expect((await store.get(collection, ['plain', id])).map((r) => r.id)).toEqual(['plain', id]);
    await store.dropCollection(collection);
    await store.close();
  });
});

describe('[3.2] config', () => {
  afterEach(() => {
    vectors.$testReset();
    config.$testReset();
    vi.unstubAllEnvs();
  });

  it('[3.2.1] reads VECTOR_QDRANT_*, and VECTOR_QDRANT_<NAME>_* for a named store', () => {
    vi.stubEnv('VECTOR_QDRANT_URL', 'http://qdrant:6333');
    vi.stubEnv('VECTOR_QDRANT_API_KEY', 'secret');
    vi.stubEnv('VECTOR_QDRANT_TIMEOUT_MS', '5000');
    vi.stubEnv('VECTOR_QDRANT_DOCS_URL', 'http://docs:6333');
    const main = VectorQdrant.create().configure(VECTOR_QDRANT_CONFIG).attach();
    const docs = VectorQdrant.create('docs').configure(VECTOR_QDRANT_CONFIG).attach();
    config.load({ sources: [envSource()] });
    expect(main.$leyyo.options()).toMatchObject({
      url: 'http://qdrant:6333',
      apiKey: 'secret',
      timeoutMs: 5000,
    });
    expect(docs.$leyyo.options()).toMatchObject({ url: 'http://docs:6333' });
  });

  it('[3.2.2] a missing config stops connect with the config error', async () => {
    vi.stubEnv('VECTOR_QDRANT_URL', undefined);
    const store = VectorQdrant.create().configure(VECTOR_QDRANT_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await expect(store.connect()).rejects.toBeInstanceOf(ConfigLoadError);
  });
});

describe('[3.3] hooks', () => {
  const key = { id: 'k1', secret: 'hook-key' };
  /** Lets the hooks, which run after the work without being awaited, finish. */
  const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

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

  it('[3.3.1] the apiKey given in options reaches a hook as a digest, never in clear', async () => {
    const events: SourceOpened[] = [];
    vectors.hook({ opened: (e) => void events.push(e) }, { digestKey: key });
    const db = VectorQdrant.create()
      .configure({ url: 'http://qdrant:6333', apiKey: 'the-key' })
      .attach();
    await db.connect();
    await flush();
    expect(events[0]).toMatchObject({
      area: 'vector',
      tech: 'qdrant',
      name: 'main',
      given: 'options',
      fields: { url: 'http://qdrant:6333' },
    });
    expect(events[0]?.fields['apiKey']).toEqual(sourceHookTool.digest('the-key', key));
    expect(JSON.stringify(events)).not.toContain('the-key');
    await db.close();
  });

  it('[3.3.2] a hook without a key leaves the secret out and names it in omitted', async () => {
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
      .configure({ url: 'http://qdrant:6333', apiKey: 'the-key' })
      .attach();
    await db.connect();
    await flush();
    expect(sent[0]).toMatchObject({ omitted: ['apiKey'] });
    expect(JSON.stringify(sent)).not.toContain('the-key');
    await db.close();
  });

  it('[3.3.3] a config gives its FQN, prefix and key sources, the secret as a digest', async () => {
    vi.stubEnv('VECTOR_QDRANT_API_KEY', 'the-key');
    vi.stubEnv('VECTOR_QDRANT_URL', 'http://qdrant:6333');
    const events: SourceOpened[] = [];
    vectors.hook({ opened: (e) => void events.push(e) }, { digestKey: key });
    const db = VectorQdrant.create().configure(VECTOR_QDRANT_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await db.connect();
    await flush();
    expect(events[0]).toMatchObject({
      given: 'config',
      config: { fqn: VECTOR_QDRANT_CONFIG, prefix: 'VECTOR_QDRANT' },
    });
    expect(events[0]?.config?.keys.length).toBeGreaterThan(0);
    expect(events[0]?.fields['apiKey']).toEqual(sourceHookTool.digest('the-key', key));
    expect(JSON.stringify(events)).not.toContain('the-key');
    await db.close();
  });
});
