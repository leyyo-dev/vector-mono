import { afterEach, describe, expect, it, vi } from 'vitest';
import { config, envSource, registry, Sealed } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { cache } from '@leyyo/cache';
import { CacheRedis, ErrorReply } from '@leyyo/cache-redis';
import {
  VectorAuthenticationError,
  VectorDatabaseError,
  VectorQueryError,
  VectorQuotaError,
  vectors,
  VectorUnavailableError,
} from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector/testing';
import { VECTOR_REDIS_CONFIG, VectorRedis, VectorRedisConfig } from '@leyyo/vector-redis';

// Runs when VECTOR_REDIS_URL names a Redis 8 (or Redis Stack); skipped otherwise.
const env = testTool.envOf('VECTOR_REDIS');
const url = env['url'];

describe.skipIf(url === undefined)('[2] the shared suite on Redis', () => {
  vectorSuite(2, {
    attach: (name) =>
      VectorRedis.create(name)
        .configure({ url: url ?? '' })
        .attach(),
  });
});

describe('[3.1] Redis', () => {
  afterEach(() => {
    vectors.$testReset();
    cache.$testReset();
    config.$testReset();
    vi.unstubAllEnvs();
  });

  it('[3.1.1] a server that cannot be reached stops connect', async () => {
    const store = VectorRedis.create('missing')
      .configure({ url: 'redis://127.0.0.1:1' })
      .native({ socket: { reconnectStrategy: false } })
      .attach();
    await expect(store.connect()).rejects.toThrow(VectorUnavailableError);
    expect(store.isConnected).toBe(false);
    expect(store.connection).toBeUndefined();
  });

  it.skipIf(url === undefined)('[3.1.2] keeps texts with commas and spaces whole', async () => {
    const store = VectorRedis.create('tags')
      .configure({ url: url ?? '', keyPrefix: `vt${String(process.pid)}:` })
      .attach();
    await store.connect();
    await store.createCollection('docs', { dimension: 2, fields: { title: 'string' } });
    await store.upsert('docs', [
      { id: 'a', vector: [1, 0], metadata: { title: 'a, b c' } },
      { id: 'b', vector: [0, 1], metadata: { title: 'a' } },
    ]);
    const found = await store.query('docs', {
      vector: [1, 0],
      limit: 5,
      filter: [{ name: 'title', op: 'eq', values: ['a, b c'] }],
    });
    expect(found.map((m) => m.id)).toEqual(['a']);
    await expect(
      store.query('docs', {
        vector: [1, 0],
        limit: 5,
        filter: [{ name: 'other', op: 'eq', values: ['x'] }],
      }),
    ).rejects.toThrow(VectorQueryError);
    await store.dropCollection('docs');
    await store.close();
  });

  it('[3.1.3] shares an attached cache connection with the same url and prefix', async () => {
    const root = CacheRedis.create('app').configure({ url: 'redis://127.0.0.1:1' }).attach();
    const opened = vi.spyOn(root, 'connect').mockResolvedValue();
    const shared = VectorRedis.create('shared')
      .configure({ url: 'redis://127.0.0.1:1', keyPrefix: 'docs:' })
      .attach();
    // Shared: the root is opened (the stub leaves it closed, so its client is not there yet).
    await expect(shared.connect()).rejects.toMatchObject({ code: 'leyyo.cache.not-open' });
    expect(opened).toHaveBeenCalledOnce();
    expect(root.isConnected).toBe(false);
  });

  it('[3.1.4] several matching cache connections stop connect with a developer error', async () => {
    CacheRedis.create('one').configure({ url: 'redis://127.0.0.1:1' }).attach();
    CacheRedis.create('two').configure({ url: 'redis://127.0.0.1:1' }).attach();
    const store = VectorRedis.create().configure({ url: 'redis://127.0.0.1:1' }).attach();
    await expect(store.connect()).rejects.toMatchObject({ code: 'leyyo.vector.ambiguous-share' });
  });

  it('[3.1.5] the config falls back to CACHE_REDIS_*, except the secret URL', () => {
    vi.stubEnv('CACHE_REDIS_URL', 'redis://not-read:6379');
    vi.stubEnv('CACHE_REDIS_PREFIX', 'svc');
    vi.stubEnv('VECTOR_REDIS_URL', 'redis://vectors:6379');
    vi.stubEnv('VECTOR_REDIS_KEY_PREFIX', 'docs:');
    vi.stubEnv('VECTOR_REDIS_TIMEOUT_MS', '2000');
    const store = VectorRedis.create().configure(VECTOR_REDIS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    expect(store.$leyyo.options()).toMatchObject({
      url: 'redis://vectors:6379',
      prefix: 'svc',
      keyPrefix: 'docs:',
      timeoutMs: 2000,
    });
  });
});

describe('[3.2] config', () => {
  it('[3.2.1] the connection fields are sealed (dsr.9.1), the tuning ones are not', () => {
    const sealed = registry.get(Sealed);
    const fields: (keyof VectorRedisConfig)[] = ['keyPrefix', 'timeoutMs'];
    expect(fields.filter((f) => registry.has(VectorRedisConfig, sealed, f))).toEqual(['keyPrefix']);
  });
});

describe('[3.3] errors of node-redis', () => {
  /** An error of node-redis's class `kind`: its name stays `Error`, only its class tells it. */
  const ofClass = (kind: string): Error =>
    Object.defineProperty(new Error(kind), 'constructor', { value: { name: kind } });
  const withCode = (code: string): Error => Object.assign(new Error(code), { code });

  afterEach(() => {
    vectors.$testReset();
  });

  it('[3.3.1] only a network code is VectorUnavailableError; a Node.js ERR_* code is a mistake', () => {
    const store = VectorRedis.create('codes').configure({ url: 'redis://127.0.0.1:1' }).attach();
    for (const code of ['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE']) {
      expect(store.mapError(withCode(code))).toBeInstanceOf(VectorUnavailableError);
    }
    for (const code of ['ERR_INVALID_ARG_TYPE', 'ERR_OUT_OF_RANGE', 'ENOENT']) {
      const mapped = store.mapError(withCode(code));
      expect(mapped).toBeInstanceOf(VectorDatabaseError);
      expect(mapped).not.toBeInstanceOf(VectorUnavailableError);
    }
  });

  it('[3.3.2] a reply of an error is VectorQueryError; a failed pipeline is classified by its first failed reply', () => {
    const store = VectorRedis.create('replies').configure({ url: 'redis://127.0.0.1:1' }).attach();
    const pipeline = (...replies: unknown[]): Error =>
      Object.assign(ofClass('MultiErrorReply'), { replies });
    expect(store.mapError(new ErrorReply('ERR unknown index'))).toBeInstanceOf(VectorQueryError);
    expect(
      store.mapError(pipeline('OK', new ErrorReply('OOM command not allowed'))),
    ).toBeInstanceOf(VectorQuotaError);
    expect(store.mapError(pipeline(new ErrorReply('NOPERM no rights')))).toBeInstanceOf(
      VectorAuthenticationError,
    );
    expect(store.mapError(pipeline(new ErrorReply('ERR wrong type')))).toBeInstanceOf(
      VectorQueryError,
    );
  });
});

describe.skipIf(url === undefined)('[3.4] a client that opens after the timeout', () => {
  afterEach(() => {
    vectors.$testReset();
    cache.$testReset();
  });

  it('[3.4.1] shut closes the client it is given, never the live connection', async () => {
    const store = VectorRedis.create('late')
      .configure({ url: url ?? '' })
      .attach();
    await store.connect();
    const live = store.connection;
    // What a connect that timed out does when its open arrives: the base passes the late client.
    const driver = store as unknown as {
      open(): Promise<{ readonly isOpen: boolean }>;
      shut(native: unknown): Promise<void>;
    };
    const late = await driver.open();
    await driver.shut(late);
    expect(late.isOpen).toBe(false);
    expect(store.connection).toBe(live);
    expect(store.native.isOpen).toBe(true);
    expect(await store.hasCollection('leyyo_late')).toBe(false);
    await store.close();
  });
});
