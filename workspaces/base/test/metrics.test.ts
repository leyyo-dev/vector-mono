import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, testResets } from '@leyyo/core';
import { testTool, type RecordingInfra } from '@leyyo/core/testing';
import { vectors } from '@leyyo/vector';
import { fakeLibraryError, FakeStore } from './fake.ts';

afterEach(async () => {
  vectors.$testReset();
  config.$testReset();
  await testResets.$testRun();
});

/** How many measurements of `metric` carry these labels. */
function countOf(
  infra: RecordingInfra,
  metric: string,
  labels: Readonly<Record<string, string>>,
): number {
  const calls = infra.metrics.get(metric)?.calls ?? [];
  return calls.filter((c) => Object.entries(labels).every(([k, v]) => c.labels[k] === v)).length;
}

describe('metrics', () => {
  test('[vector-t62] operations are counted by result and timed, labelled by connection and op', async () => {
    config.load({ sources: [testTool.source()] });
    const infra = testTool.infra();
    const store = FakeStore.create('main').configure({}).attach();
    await store.connect();
    await store.createCollection('items', { dimension: 2 });
    await store.hasCollection('items');
    await store.upsert('items', [{ id: 'doc-42', vector: [0.25, 0.75], metadata: { lang: 'en' } }]);
    await store.get('items', ['doc-42']);
    await store.get('items', ['doc-43']);
    store.native.next = fakeLibraryError('quota', 'too many');
    await assert.rejects(store.query('items', { vector: [0.25, 0.75], limit: 1 }));
    await store.query('items', { vector: [0.25, 0.75], limit: 1 });
    await store.count('items');
    await store.delete('items', ['doc-42']);
    await store.dropCollection('items');
    await store.ping();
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
      assert.equal(
        countOf(infra, 'vector_operations_total', { connection: 'main', op, result: 'ok' }),
        1,
      );
    }
    assert.equal(
      countOf(infra, 'vector_operations_total', {
        connection: 'main',
        op: 'get',
        result: 'not-found',
      }),
      1,
    );
    assert.equal(
      countOf(infra, 'vector_operations_total', {
        connection: 'main',
        op: 'query',
        result: 'error',
      }),
      1,
    );
    assert.equal(
      countOf(infra, 'vector_operation_duration_seconds', { connection: 'main', op: 'query' }),
      2,
    );
    // Never a collection, an id, a vector or metadata (inf.4.3).
    const labels = JSON.stringify(
      [...infra.metrics.values()].flatMap((m) => m.calls.map((c) => c.labels)),
    );
    assert.ok(!labels.includes('items'));
    assert.ok(!labels.includes('doc-4'));
    assert.ok(!labels.includes('0.75'));
    assert.ok(!labels.includes('lang'));
    await store.close();
  });

  test('[vector-t63] nothing is measured before the metrics are attached', async () => {
    const store = FakeStore.create('quiet').configure({}).attach();
    await store.connect();
    await store.ping();
    config.load({ sources: [testTool.source()] });
    const infra = testTool.infra();
    assert.equal(countOf(infra, 'vector_operations_total', { connection: 'quiet' }), 0);
    await store.close();
  });
});
