import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, connections, ServiceUnavailableError, testResets } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import {
  VectorAuthenticationError,
  VectorHost,
  VectorTimeoutError,
  VectorUnavailableError,
  vectors,
} from '@leyyo/vector';
import { fakeLibraryError, FakeStore } from './fake.ts';

afterEach(async () => {
  vi.useRealTimers();
  connections.$testReset();
  vectors.$testReset();
  config.$testReset();
  await testResets.$testRun();
});

describe('health checks', () => {
  test('[vector-t56] ping fails on a closed store', async () => {
    const db = FakeStore.create('closed').configure({}).attach();
    await assert.rejects(db.ping(), VectorUnavailableError);
  });

  test('[vector-t57] refused credentials or a timed-out call fail that call only; the store stays up', async () => {
    config.load({ sources: [testTool.source()] });
    const cache = FakeStore.create('cache').configure({}).optional().attach();
    const host = new VectorHost();
    await host.connect();
    cache.native.next = fakeLibraryError('auth', 'forbidden');
    const denied = await testTool.rejectionOf(cache.count('items'));
    assert.ok(denied instanceof VectorAuthenticationError);
    assert.ok(!(denied instanceof ServiceUnavailableError));
    cache.native.next = fakeLibraryError('timeout', 'took too long');
    const late = await testTool.rejectionOf(cache.count('items'));
    assert.ok(late instanceof VectorTimeoutError);
    assert.equal(connections.find('vector', 'cache')?.isUp, true);
    assert.equal(await cache.count('items'), 0);
    await host.close();
  });
});
