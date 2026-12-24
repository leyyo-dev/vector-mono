import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { cache } from '@leyyo/cache';
import { CacheRedis } from '@leyyo/cache-redis';
import { VectorRedis } from '@leyyo/vector-redis';
import { testResets } from '@leyyo/core';
import { testMatch } from '@leyyo/core/testing';

/** Off loopback and in plain text: the transport policy lets it through only for a reason. */
const REMOTE = 'redis://redis.example.com:6379';

afterEach(async () => {
  vi.restoreAllMocks();
  cache.$testReset();
  await testResets.$testRun();
});

describe('the transport policy of the connection of its own', () => {
  test('[vector-t255] a remote url in plain text is refused before it connects; with insecure.reason it opens', async () => {
    const connect = vi
      .spyOn(CacheRedis.prototype, 'connect')
      .mockRejectedValue(new Error('stopped by the test'));
    const refused = VectorRedis.create('refused').configure({ url: REMOTE }).attach();
    await assert.rejects(
      refused.connect(),
      testMatch.error({ code: 'leyyo.core.transport.refused' }),
    );
    assert.equal(connect.mock.calls.length, 0);
    const allowed = VectorRedis.create('allowed')
      .configure({ url: REMOTE, insecure: { reason: 'the mesh encrypts it' } })
      .attach();
    await assert.rejects(allowed.connect(), { name: 'VectorDatabaseError' });
    assert.equal(connect.mock.calls.length, 1);
  });
});
