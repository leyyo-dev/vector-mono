import { once } from 'node:events';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { afterEach, describe, onTestFinished, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { cache } from '@leyyo/cache';
import { vectors, VectorTimeoutError } from '@leyyo/vector';
import { VectorRedis } from '@leyyo/vector-redis';

// Runs when VECTOR_REDIS_URL names a Redis 8 (or Redis Stack); skipped otherwise.
const url = testTool.envOf('VECTOR_REDIS')['url'];

/** A TCP proxy whose open connections can fall silent, as those of a frozen host; new ones work. */
async function proxyOf(target: URL): Promise<{ port: number; silence(): void }> {
  const pairs: [Socket, Socket][] = [];
  const server = createServer((inner) => {
    const outer = connect(Number(target.port), target.hostname);
    pairs.push([inner, outer]);
    inner.on('error', () => undefined).on('close', () => outer.destroy());
    outer.on('error', () => undefined).on('close', () => inner.destroy());
    inner.pipe(outer);
    outer.pipe(inner);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  onTestFinished(() => {
    pairs.flat().forEach((s) => s.destroy());
    server.close();
  });
  return {
    port: (server.address() as AddressInfo).port,
    silence: () => {
      for (const [inner, outer] of pairs) {
        inner.unpipe(outer);
        outer.unpipe(inner);
        inner.resume();
      }
    },
  };
}

describe.skipIf(url === undefined)('the limits of a Redis vector store', () => {
  afterEach(() => {
    vectors.$testReset();
    cache.$testReset();
  });

  test('[vector-t279] after a call without an answer the client is replaced, so the next call works', async () => {
    const target = new URL(url ?? '');
    const proxy = await proxyOf(new URL(target));
    target.port = String(proxy.port);
    const db = VectorRedis.create('silent')
      .configure({ url: target.href, timeoutMs: 1500, commandTimeoutMs: 200 })
      .attach();
    await db.connect();
    assert.equal(await db.hasCollection('nothing_here'), false);
    proxy.silence();
    await assert.rejects(db.hasCollection('nothing_here'), VectorTimeoutError);
    await testTool.settle(1000);
    assert.equal(await db.hasCollection('nothing_here'), false);
    await db.close();
  });
});
