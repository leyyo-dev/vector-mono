import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, registry, Sealed } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { cache } from '@leyyo/cache';
import { CacheRedis } from '@leyyo/cache-redis';
import { ErrorReply } from '@leyyo/cache-redis/sdk';
import {
  VectorAuthenticationError,
  VectorDatabaseError,
  VectorQueryError,
  VectorQuotaError,
  vectors,
  VectorUnavailableError,
} from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector-testing';
import { VECTOR_REDIS_CONFIG, VectorRedis, VectorRedisConfig } from '@leyyo/vector-redis';
import { vitestKit } from '@leyyo/test/vitest';

// Runs when VECTOR_REDIS_URL names a Redis 8 (or Redis Stack); skipped otherwise.
const env = testTool.envOf('VECTOR_REDIS');
const url = env['url'];

describe.skipIf(url === undefined)('the shared suite on Redis', () => {
  vitestKit.useRealRun({
    package: '@leyyo/vector-redis',
    target: 'Redis 8 (redis:8)',
    kind: 'container',
  });
  vectorSuite(2, {
    attach: (name) =>
      VectorRedis.create(name)
        .configure({ url: url ?? '' })
        .attach(),
  });
});

describe('Redis', () => {
  afterEach(() => {
    vectors.$testReset();
    cache.$testReset();
    config.$testReset();
    vi.unstubAllEnvs();
  });

  test('[vector-t185] a server that cannot be reached stops connect', async () => {
    const store = VectorRedis.create('missing')
      .configure({ url: 'redis://127.0.0.1:1' })
      .native({ socket: { reconnectStrategy: false } })
      .attach();
    await assert.rejects(store.connect(), VectorUnavailableError);
    assert.equal(store.isConnected, false);
    assert.equal(store.connection, undefined);
  });

  test.skipIf(url === undefined)(
    '[vector-t186] keeps texts with commas and spaces whole',
    async () => {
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
      testMatch.same(
        found.map((m) => m.id),
        ['a'],
      );
      await assert.rejects(
        store.query('docs', {
          vector: [1, 0],
          limit: 5,
          filter: [{ name: 'other', op: 'eq', values: ['x'] }],
        }),
        VectorQueryError,
      );
      await store.dropCollection('docs');
      await store.close();
    },
  );

  test.skipIf(url === undefined)(
    '[vector-t264] metadata named as a field of the driver breaks no record, and is refused as a filter field',
    async () => {
      const store = VectorRedis.create('own')
        .configure({ url: url ?? '', keyPrefix: `vo${String(process.pid)}:` })
        .attach();
      await store.connect();
      await store.createCollection('docs', { dimension: 2 });
      const metadata = { id: 'x', embedding: 'y', metadata: 'z' };
      await store.upsert('docs', [{ id: 'a', vector: [1, 0], metadata }]);
      const [found] = await store.query('docs', { vector: [1, 0], limit: 5 });
      testMatch.like(found, { id: 'a', metadata });
      testMatch.same(await store.get('docs', ['a']), [{ id: 'a', vector: [1, 0], metadata }]);
      await store.dropCollection('docs');
      await assert.rejects(
        store.createCollection('others', { dimension: 2, fields: { id: 'string' } }),
        testMatch.error({ code: 'leyyo.vector.redis.reserved-field' }),
      );
      await store.close();
    },
  );

  test.skipIf(url === undefined)(
    '[vector-t265] a collection of an older driver refuses a filter on a text: its index ignores the case',
    async () => {
      const keyPrefix = `vi${String(process.pid)}:`;
      const make = (name: string): VectorRedis =>
        VectorRedis.create(name)
          .configure({ url: url ?? '', keyPrefix })
          .attach();
      const store = make('newer');
      await store.connect();
      const fields = { lang: 'string', year: 'number' } as const;
      await store.createCollection('docs', { dimension: 2, fields });
      // What the older driver left: no mark in the hash of the collection.
      const keys = await store.native.keys(`${keyPrefix}*`);
      assert.equal(keys.length, 1);
      await store.native.hDel(keys[0] ?? '', 'exact');
      const older = make('older');
      await older.connect();
      const query = (name: string, value: string | number): Promise<unknown> =>
        older.query('docs', {
          vector: [1, 0],
          limit: 5,
          filter: [{ name, op: 'eq', values: [value] }],
        });
      await assert.rejects(query('lang', 'en'), (e: unknown) => {
        assert.ok(e instanceof VectorQueryError);
        testMatch.like(e.params, { field: 'lang', reason: 'inexact-field' });
        return true;
      });
      testMatch.same(await query('year', 2020), []);
      await store.dropCollection('docs');
      await older.close();
      await store.close();
    },
  );

  test('[vector-t187] shares an attached cache connection with the same url and prefix', async () => {
    const root = CacheRedis.create('app').configure({ url: 'redis://127.0.0.1:1' }).attach();
    const opened = vi.spyOn(root, 'connect').mockResolvedValue();
    const shared = VectorRedis.create('shared')
      .configure({ url: 'redis://127.0.0.1:1', keyPrefix: 'docs:' })
      .attach();
    // Shared: the root is opened (the stub leaves it closed, so its client is not there yet).
    await assert.rejects(shared.connect(), testMatch.error({ code: 'leyyo.cache.not-open' }));
    assert.equal(opened.mock.calls.length, 1);
    assert.equal(root.isConnected, false);
  });

  test('[vector-t224] an eager root cache connection is still shared: when it opens is no connection parameter', async () => {
    // A variable, not a literal: the installed @leyyo/cache does not declare `eager` yet.
    const eagerRoot = { url: 'redis://127.0.0.1:1', eager: true };
    const root = CacheRedis.create('app').configure(eagerRoot).attach();
    const opened = vi.spyOn(root, 'connect').mockResolvedValue();
    const own = vi.spyOn(CacheRedis.prototype, 'connect');
    const shared = VectorRedis.create('shared').configure({ url: 'redis://127.0.0.1:1' }).attach();
    // Shared: the root is opened (the stub leaves it closed, so its client is not there yet).
    await assert.rejects(shared.connect(), testMatch.error({ code: 'leyyo.cache.not-open' }));
    assert.equal(opened.mock.calls.length, 1);
    assert.equal(own.mock.calls.length, 0);
  });

  test('[vector-t188] several matching cache connections stop connect with a developer error', async () => {
    CacheRedis.create('one').configure({ url: 'redis://127.0.0.1:1' }).attach();
    CacheRedis.create('two').configure({ url: 'redis://127.0.0.1:1' }).attach();
    const store = VectorRedis.create().configure({ url: 'redis://127.0.0.1:1' }).attach();
    await assert.rejects(
      store.connect(),
      testMatch.error({ code: 'leyyo.vector.ambiguous-share' }),
    );
  });

  test('[vector-t189] the config falls back to CACHE_REDIS_*, except the secret URL', () => {
    vi.stubEnv('CACHE_REDIS_URL', 'redis://not-read:6379');
    vi.stubEnv('CACHE_REDIS_PREFIX', 'svc');
    vi.stubEnv('VECTOR_REDIS_URL', 'redis://vectors:6379');
    vi.stubEnv('VECTOR_REDIS_KEY_PREFIX', 'docs:');
    vi.stubEnv('VECTOR_REDIS_TIMEOUT_MS', '2000');
    const store = VectorRedis.create().configure(VECTOR_REDIS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    testMatch.like(store.$leyyo.options(), {
      url: 'redis://vectors:6379',
      prefix: 'svc',
      keyPrefix: 'docs:',
      timeoutMs: 2000,
    });
  });

  test('[vector-t221] reads CACHE_REDIS_EAGER through the fallback when VECTOR_REDIS_EAGER is unset; its own key wins', () => {
    vi.stubEnv('VECTOR_REDIS_URL', 'redis://vectors:6379');
    vi.stubEnv('CACHE_REDIS_EAGER', 'true');
    vi.stubEnv('VECTOR_REDIS_EAGER', undefined);
    vi.stubEnv('VECTOR_EAGER', undefined);
    const fallen = VectorRedis.create().configure(VECTOR_REDIS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    assert.equal(fallen.$leyyo.options().eager, true);
    assert.equal(fallen.$leyyo.isEager(), true);
    vectors.$testReset();
    cache.$testReset();
    config.$testReset();
    vi.stubEnv('VECTOR_REDIS_URL', 'redis://vectors:6379');
    vi.stubEnv('VECTOR_REDIS_EAGER', 'false');
    const own = VectorRedis.create().configure(VECTOR_REDIS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    assert.equal(own.$leyyo.options().eager, false);
    assert.equal(own.$leyyo.isEager(), false);
  });
});

describe('config', () => {
  test('[vector-t190] the connection fields are sealed (dsr.9.1), the tuning ones are not', () => {
    const sealed = registry.get(Sealed);
    const fields: (keyof VectorRedisConfig)[] = ['keyPrefix', 'timeoutMs'];
    testMatch.same(
      fields.filter((f) => registry.has(VectorRedisConfig, sealed, f)),
      ['keyPrefix'],
    );
  });
});

describe('errors of node-redis', () => {
  /** An error of node-redis's class `kind`: its name stays `Error`, only its class tells it. */
  const ofClass = (kind: string): Error =>
    Object.defineProperty(new Error(kind), 'constructor', { value: { name: kind } });
  const withCode = (code: string): Error => Object.assign(new Error(code), { code });

  afterEach(() => {
    vectors.$testReset();
  });

  test('[vector-t191] only a network code is VectorUnavailableError; a Node.js ERR_* code is a mistake', () => {
    const store = VectorRedis.create('codes').configure({ url: 'redis://127.0.0.1:1' }).attach();
    for (const code of ['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE']) {
      assert.ok(store.mapError(withCode(code)) instanceof VectorUnavailableError);
    }
    for (const code of ['ERR_INVALID_ARG_TYPE', 'ERR_OUT_OF_RANGE', 'ENOENT']) {
      const mapped = store.mapError(withCode(code));
      assert.ok(mapped instanceof VectorDatabaseError);
      assert.ok(!(mapped instanceof VectorUnavailableError));
    }
  });

  test('[vector-t192] a reply of an error is VectorQueryError; a failed pipeline is classified by its first failed reply', () => {
    const store = VectorRedis.create('replies').configure({ url: 'redis://127.0.0.1:1' }).attach();
    const pipeline = (...replies: unknown[]): Error =>
      Object.assign(ofClass('MultiErrorReply'), { replies });
    assert.ok(store.mapError(new ErrorReply('ERR unknown index')) instanceof VectorQueryError);
    assert.ok(
      store.mapError(pipeline('OK', new ErrorReply('OOM command not allowed'))) instanceof
        VectorQuotaError,
    );
    assert.ok(
      store.mapError(pipeline(new ErrorReply('NOPERM no rights'))) instanceof
        VectorAuthenticationError,
    );
    assert.ok(
      store.mapError(pipeline(new ErrorReply('ERR wrong type'))) instanceof VectorQueryError,
    );
  });
});

describe.skipIf(url === undefined)('a client that opens after the timeout', () => {
  vitestKit.useRealRun({
    package: '@leyyo/vector-redis',
    target: 'Redis 8 (redis:8)',
    kind: 'container',
  });
  afterEach(() => {
    vectors.$testReset();
    cache.$testReset();
  });

  test('[vector-t193] shut closes the client it is given, never the live connection', async () => {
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
    assert.equal(late.isOpen, false);
    assert.equal(store.connection, live);
    assert.equal(store.native.isOpen, true);
    assert.equal(await store.hasCollection('leyyo_late'), false);
    await store.close();
  });
});

describe.skipIf(url === undefined)('a shared cache connection that replaces its client', () => {
  vitestKit.useRealRun({
    package: '@leyyo/vector-redis',
    target: 'Redis 8 (redis:8)',
    kind: 'container',
  });
  afterEach(() => {
    vectors.$testReset();
    cache.$testReset();
  });

  test('[vector-t194] calls and the ping use the new client, never the closed one', async () => {
    const root = CacheRedis.create('app')
      .configure({ url: url ?? '' })
      .attach();
    await root.connect();
    const store = VectorRedis.create('replaced')
      .configure({ url: url ?? '' })
      .attach();
    await store.connect();
    try {
      assert.equal(store.connection, root);
      const before = root.native;
      // What a cache command that ran out of its time does: a new client, the old one closed.
      (root as unknown as { commandTimedOut(op: string): void }).commandTimedOut('get');
      await vi.waitFor(
        () => {
          assert.notEqual(root.native, before);
          assert.equal(before.isOpen, false);
        },
        { timeout: 5000 },
      );
      assert.equal(store.native, root.native);
      assert.equal(store.connection, root);
      await store.ping();
      assert.equal(await store.hasCollection('leyyo_replaced'), false);
    } finally {
      await store.close();
      await root.close();
    }
  });
});
