import { afterEach, describe, expect, it, vi } from 'vitest';
import { config, connections, ServiceUnavailableError } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import '@leyyo/app-infra';
import { health } from '@leyyo/app-infra';
import {
  VectorAuthenticationError,
  VectorHost,
  VectorTimeoutError,
  VectorUnavailableError,
  vectors,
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
  it('[5.1.2] ping fails on a closed store', async () => {
    const db = FakeStore.create('closed').configure({}).attach();
    await expect(db.ping()).rejects.toThrow(VectorUnavailableError);
  });

  it('[5.1.6] refused credentials or a timed-out call fail that call only; the store stays up', async () => {
    config.load({ sources: [testTool.source()] });
    const cache = FakeStore.create('cache').configure({}).optional().attach();
    const host = new VectorHost();
    await host.connect();
    cache.native.next = fakeLibraryError('auth', 'forbidden');
    const denied = await testTool.rejectionOf(cache.count('items'));
    expect(denied).toBeInstanceOf(VectorAuthenticationError);
    expect(denied).not.toBeInstanceOf(ServiceUnavailableError);
    cache.native.next = fakeLibraryError('timeout', 'took too long');
    const late = await testTool.rejectionOf(cache.count('items'));
    expect(late).toBeInstanceOf(VectorTimeoutError);
    expect(connections.find('vector', 'cache')?.isUp).toBe(true);
    expect(await cache.count('items')).toBe(0);
    await host.close();
  });
});
