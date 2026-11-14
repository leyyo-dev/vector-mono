import { afterEach, describe, expect, it, vi } from 'vitest';
import { config, connections, Injectable, ServiceUnavailableError } from '@leyyo/core';
import '@leyyo/app-infra';
import { health } from '@leyyo/app-infra';
import {
  InjectVector,
  VectorAuthenticationError,
  VectorHost,
  VectorTimeoutError,
  VectorUnavailableError,
  vectors,
  type VectorBase,
} from '@leyyo/vector';
import { fakeLibraryError, FakeStore } from './fake.ts';

// The metrics are not reset here: infra's shared registry keeps their names, so attaching them
// again after a reset would be a duplicate.
afterEach(() => {
  vi.useRealTimers();
  connections.$testReset();
  vectors.$testReset();
  health.$testReset();
  config.$testReset();
});

describe('[5.1] health checks', () => {
  it('[5.1.1] every connection gets a non-critical check once @leyyo/app-infra is loaded', async () => {
    config.load({ sources: [{ name: 'test', keys: () => [], get: () => undefined }] });
    const main = FakeStore.create('main').configure({}).attach();
    const host = new VectorHost();
    await host.connect();
    expect((await health.check()).components['vector-main']).toMatchObject({
      status: 'UP',
      critical: false,
    });
    expect(main.native.calls).toContain('check');
    await main.close();
    await host.close();
  });

  it('[5.1.2] ping fails on a closed store', async () => {
    const db = FakeStore.create('closed').configure({}).attach();
    await expect(db.ping()).rejects.toThrow(VectorUnavailableError);
  });

  it('[5.1.3] an optional store that cannot open lets the start go on, fails fast and comes back', async () => {
    vi.useFakeTimers();
    config.load({ sources: [{ name: 'test', keys: () => [], get: () => undefined }] });
    const cache = FakeStore.create('cache').configure({}).optional().attach();
    cache.failOpen = new VectorUnavailableError({ store: 'cache', op: 'connect' });
    const host = new VectorHost();
    await host.connect();
    expect((await health.check()).components['vector-cache']).toMatchObject({
      status: 'DOWN',
      critical: false,
      required: false,
    });
    await expect(cache.hasCollection('items')).rejects.toBeInstanceOf(VectorUnavailableError);
    expect(cache.isConnected).toBe(false);
    cache.failOpen = undefined;
    await vi.advanceTimersByTimeAsync(1000);
    expect(connections.find('vector', 'cache')?.isUp).toBe(true);
    expect(cache.isConnected).toBe(true);
    await host.close();
  });

  it('[5.1.4] a required store that cannot open stops the start', async () => {
    config.load({ sources: [{ name: 'test', keys: () => [], get: () => undefined }] });
    const main = FakeStore.create('main').configure({}).attach();
    main.failOpen = new VectorUnavailableError({ store: 'main', op: 'connect' });
    await expect(new VectorHost().connect()).rejects.toBeInstanceOf(VectorUnavailableError);
  });

  it('[5.1.5] the classes that inject a store are its users', async () => {
    config.load({ sources: [{ name: 'test', keys: () => [], get: () => undefined }] });
    FakeStore.create('friends').configure({}).attach();
    @Injectable()
    class FriendFinder {
      @InjectVector('friends') accessor store!: VectorBase;
    }
    const host = new VectorHost();
    await host.connect();
    expect(new FriendFinder().store.name).toBe('friends');
    expect((await health.check()).components['vector-friends']).toMatchObject({
      required: true,
      usedBy: ['FriendFinder'],
    });
    await host.close();
  });

  it('[5.1.6] refused credentials or a timed-out call fail that call only; the store stays up', async () => {
    config.load({ sources: [{ name: 'test', keys: () => [], get: () => undefined }] });
    const cache = FakeStore.create('cache').configure({}).optional().attach();
    const host = new VectorHost();
    await host.connect();
    cache.native.next = fakeLibraryError('auth', 'forbidden');
    const denied = await cache.count('items').catch((e: unknown) => e);
    expect(denied).toBeInstanceOf(VectorAuthenticationError);
    expect(denied).not.toBeInstanceOf(ServiceUnavailableError);
    cache.native.next = fakeLibraryError('timeout', 'took too long');
    const late = await cache.count('items').catch((e: unknown) => e);
    expect(late).toBeInstanceOf(VectorTimeoutError);
    expect(connections.find('vector', 'cache')?.isUp).toBe(true);
    expect(await cache.count('items')).toBe(0);
    await host.close();
  });
});
