import { afterEach, describe, expect, it } from 'vitest';
import { config } from '@leyyo/core';
import '@leyyo/app-infra';
import { health } from '@leyyo/app-infra';
import { VectorHost, VectorUnavailableError, vectorMetrics, vectors } from '@leyyo/vector';
import { FakeStore } from './fake.ts';

afterEach(() => {
  vectors.$testReset();
  vectorMetrics.$testReset();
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
});
