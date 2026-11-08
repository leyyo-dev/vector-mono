import { afterEach, describe, expect, it } from 'vitest';
import { config } from '@leyyo/core';
import { MetricsService } from '@leyyo/app-infra';
import { vectorMetrics, vectors } from '@leyyo/vector';
import { FakeLibraryError, FakeStore } from './fake.ts';

afterEach(() => {
  vectorMetrics.$testReset();
  vectors.$testReset();
  config.$testReset();
});

describe('[7.1] metrics', () => {
  it('[7.1.1] operations are counted by result and timed, labelled by connection and op', async () => {
    config.load({ sources: [{ name: 'test', keys: () => [], get: () => undefined }] });
    const service = new MetricsService();
    vectorMetrics.attach(service);
    vectorMetrics.attach(service);
    const store = FakeStore.create('main').configure({}).attach();
    await store.connect();
    await store.createCollection('items', { dimension: 2 });
    await store.hasCollection('items');
    await store.upsert('items', [{ id: 'doc-42', vector: [0.25, 0.75], metadata: { lang: 'en' } }]);
    await store.get('items', ['doc-42']);
    await store.get('items', ['doc-43']);
    store.native.next = new FakeLibraryError('quota', 'too many');
    await expect(store.query('items', { vector: [0.25, 0.75], limit: 1 })).rejects.toThrow();
    await store.query('items', { vector: [0.25, 0.75], limit: 1 });
    await store.count('items');
    await store.delete('items', ['doc-42']);
    await store.dropCollection('items');
    await store.ping();
    const text = await service.render();
    for (const op of [
      'connect',
      'create-collection',
      'has-collection',
      'upsert',
      'get',
      'query',
      'count',
      'delete',
      'drop-collection',
      'ping',
    ]) {
      expect(text).toContain(`vector_operations_total{connection="main",op="${op}",result="ok"} 1`);
    }
    expect(text).toContain(
      'vector_operations_total{connection="main",op="get",result="not-found"} 1',
    );
    expect(text).toContain(
      'vector_operations_total{connection="main",op="query",result="error"} 1',
    );
    expect(text).toContain(
      'vector_operation_duration_seconds_count{connection="main",op="query"} 2',
    );
    // Never a collection, an id, a vector or metadata (inf.4.3).
    expect(text).not.toContain('items');
    expect(text).not.toContain('doc-4');
    expect(text).not.toContain('0.75');
    expect(text).not.toContain('lang');
    await store.close();
  });

  it('[7.1.2] nothing is measured before the metrics are attached', async () => {
    const store = FakeStore.create('quiet').configure({}).attach();
    await store.connect();
    await store.ping();
    config.load({ sources: [{ name: 'test', keys: () => [], get: () => undefined }] });
    const service = new MetricsService();
    vectorMetrics.attach(service);
    expect(await service.render()).not.toContain('connection="quiet"');
    await store.close();
  });
});
