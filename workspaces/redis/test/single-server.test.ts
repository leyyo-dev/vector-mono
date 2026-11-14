import { afterEach, describe, expect, it, vi } from 'vitest';
import { cache } from '@leyyo/cache';
import { CacheRedis } from '@leyyo/cache-redis';
import { vectors } from '@leyyo/vector';
import { VectorRedis } from '@leyyo/vector-redis';
import { testTool } from '@leyyo/core/testing';

/** A server nobody listens on. */
const NOWHERE = 'redis://127.0.0.1:1';

// The servers that are not single ones: a Redis Cluster node (my-redis-cluster) and Twemproxy
// (my-twemproxy); each test runs when its URL is set.
const env = testTool.envOf('CACHE_REDIS');
const clusterUrl = env['clusterUrl'];
const proxyUrl = env['proxyUrl'];

const NOT_SINGLE = 'leyyo.cache.redis.not-single-server';

afterEach(() => {
  vi.restoreAllMocks();
  vectors.$testReset();
  cache.$testReset();
});

describe('[4.1] a cache connection set up as a cluster or a proxy', () => {
  it('[4.1.1] one set up with .cluster() and the same url and prefix stops connect before anything connects', async () => {
    CacheRedis.create('cluster').configure({ url: NOWHERE, prefix: 'svc' }).cluster().attach();
    const connect = vi.spyOn(CacheRedis.prototype, 'connect');
    const store = VectorRedis.create().configure({ url: NOWHERE, prefix: 'svc' }).attach();
    await expect(store.connect()).rejects.toMatchObject({
      code: NOT_SINGLE,
      params: { area: 'vector', connection: 'main', topology: 'cluster', cache: 'cluster' },
    });
    expect(connect).not.toHaveBeenCalled();
    expect(store.isConnected).toBe(false);
  });

  it('[4.1.2] one set up with .proxy() and the same url and prefix stops connect before anything connects', async () => {
    CacheRedis.create('proxy').configure({ url: NOWHERE, prefix: 'svc' }).proxy().attach();
    const connect = vi.spyOn(CacheRedis.prototype, 'connect');
    const store = VectorRedis.create().configure({ url: NOWHERE, prefix: 'svc' }).attach();
    await expect(store.connect()).rejects.toMatchObject({
      code: NOT_SINGLE,
      params: { area: 'vector', topology: 'proxy', cache: 'proxy' },
    });
    expect(connect).not.toHaveBeenCalled();
  });

  it('[4.1.3] one with another prefix is not shared, so it is no error', async () => {
    CacheRedis.create('cluster').configure({ url: NOWHERE, prefix: 'cache' }).cluster().attach();
    const connect = vi.spyOn(CacheRedis.prototype, 'connect').mockResolvedValue();
    const store = VectorRedis.create().configure({ url: NOWHERE, prefix: 'svc' }).attach();
    // Its own connection is asked first by its probe (the stub leaves the probe closed, so its
    // client is not there yet).
    await expect(store.connect()).rejects.toMatchObject({ code: 'leyyo.cache.not-open' });
    expect(connect).toHaveBeenCalledOnce();
  });
});

describe('[4.2] the server is not a single one', { timeout: 30_000 }, () => {
  it.skipIf(clusterUrl === undefined)(
    '[4.2.1] a Redis Cluster node stops connect with a developer error',
    async () => {
      const store = VectorRedis.create('cluster')
        .configure({ url: clusterUrl ?? '' })
        .attach();
      await expect(store.connect()).rejects.toMatchObject({
        code: NOT_SINGLE,
        params: { area: 'vector', connection: 'cluster', topology: 'cluster' },
      });
      expect(store.isConnected).toBe(false);
      expect(store.connection).toBeUndefined();
    },
  );

  it.skipIf(proxyUrl === undefined)(
    '[4.2.2] a proxy stops connect with a developer error',
    async () => {
      const store = VectorRedis.create('proxy')
        .configure({ url: proxyUrl ?? '' })
        .attach();
      await expect(store.connect()).rejects.toMatchObject({
        code: NOT_SINGLE,
        params: { area: 'vector', connection: 'proxy', topology: 'proxy' },
      });
      expect(store.isConnected).toBe(false);
      expect(store.connection).toBeUndefined();
    },
  );

  it.skipIf(clusterUrl === undefined)(
    '[4.2.3] a shared cache connection on a cluster node, set up without .cluster(), fails its own open and stops connect',
    async () => {
      const root = CacheRedis.create('plain')
        .configure({ url: clusterUrl ?? '' })
        .attach();
      const store = VectorRedis.create()
        .configure({ url: clusterUrl ?? '' })
        .attach();
      try {
        await expect(store.connect()).rejects.toMatchObject({
          code: 'leyyo.cache.redis.wrong-topology',
          params: { cache: 'plain', server: 'cluster' },
        });
        expect(store.connection).toBeUndefined();
        // The shared connection found out itself, before it opened.
        expect(root.isConnected).toBe(false);
      } finally {
        await root.close();
      }
    },
  );
});
