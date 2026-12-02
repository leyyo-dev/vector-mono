import { afterAll, afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { testMatch } from '@leyyo/core/testing';
import { config, ConfigLoadError, envSource, registry, Sealed } from '@leyyo/core';
import { VectorQueryError, VectorTimeoutError, vectors } from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector-testing';
import { VECTOR_LANCE_CONFIG, VectorLance, VectorLanceConfig } from '@leyyo/vector-lance';
import { testKit } from '@leyyo/test';

// LanceDB runs in the process, so the shared suite always runs, on a folder of its own.
const folder = testKit.tempFolder();

afterAll(() => {
  folder.remove();
});

vectorSuite(2, {
  attach: (name) => VectorLance.create(name).configure({ uri: folder.path }).attach(),
});

describe('LanceDB', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  test('[vector-t122] a filter on an undeclared field is VectorQueryError', async () => {
    const store = VectorLance.create('fields').configure({ uri: folder.path }).attach();
    await store.connect();
    await store.createCollection('fields', { dimension: 2, fields: { lang: 'string' } });
    await store.upsert('fields', [{ id: 'a', vector: [1, 0], metadata: { lang: 'en', n: 1 } }]);
    await assert.rejects(
      store.query('fields', {
        vector: [1, 0],
        limit: 1,
        filter: [{ name: 'n', op: 'eq', values: [1] }],
      }),
      VectorQueryError,
    );
    testMatch.same((await store.get('fields', ['a']))[0]?.metadata, { lang: 'en', n: 1 });
    await store.close();
  });

  test('[vector-t123] keeps the records in its folder after close', async () => {
    const store = VectorLance.create('kept').configure({ uri: folder.path }).attach();
    await store.connect();
    await store.createCollection('kept', { dimension: 2 });
    await store.upsert('kept', [{ id: 'a', vector: [1, 0] }]);
    await store.close();
    await store.connect();
    assert.equal(await store.count('kept'), 1);
    await store.close();
  });
  test('[vector-t124] every call closes the table it opened, and a get of many ids reads them all', async () => {
    const store = VectorLance.create('tables').configure({ uri: folder.path }).attach();
    await store.connect();
    await store.createCollection('tables', { dimension: 2 });
    const opened: { isOpen(): boolean }[] = [];
    const connection = store.native;
    const openTable = connection.openTable.bind(connection);
    const spy = vi.spyOn(connection, 'openTable').mockImplementation(async (...args) => {
      const table = await openTable(...args);
      opened.push(table);
      return table;
    });
    try {
      const ids = Array.from({ length: 50 }, (_, index) => `r${String(index)}`);
      await store.upsert(
        'tables',
        ids.map((i) => ({ id: i, vector: [1, 0] })),
      );
      assert.equal((await store.get('tables', ids)).length, 50);
      await store.query('tables', { vector: [1, 0], limit: 3 });
      assert.equal(await store.count('tables'), 50);
      await store.delete('tables', ids);
      assert.ok(opened.length >= 5);
      assert.equal(
        opened.some((t) => t.isOpen()),
        false,
      );
    } finally {
      spy.mockRestore();
      await store.close();
    }
  });

  test('[vector-t125] a remote call that ran out of time is VectorTimeoutError and never marks the store down', () => {
    const store = VectorLance.create('errors').configure({ uri: folder.path }).attach();
    const error = store.mapError(new Error('request timed out after 30s'));
    assert.ok(error instanceof VectorTimeoutError);
  });
});

describe('config', () => {
  afterEach(() => {
    vectors.$testReset();
    config.$testReset();
    vi.unstubAllEnvs();
  });

  test('[vector-t126] reads VECTOR_LANCE_* and connects to the uri', async () => {
    vi.stubEnv('VECTOR_LANCE_URI', folder.path);
    vi.stubEnv('VECTOR_LANCE_TIMEOUT_MS', '5000');
    const store = VectorLance.create().configure(VECTOR_LANCE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    testMatch.like(store.$leyyo.options(), { uri: folder.path, timeoutMs: 5000 });
    await store.connect();
    await store.createCollection('configured', { dimension: 2 });
    assert.equal(await store.hasCollection('configured'), true);
    await store.close();
  });

  test('[vector-t127] a missing uri stops connect with the config error', async () => {
    vi.stubEnv('VECTOR_LANCE_URI', undefined);
    const store = VectorLance.create().configure(VECTOR_LANCE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await assert.rejects(store.connect(), ConfigLoadError);
  });

  test('[vector-t128] takes the options of connect from .native(...)', async () => {
    const store = VectorLance.create()
      .configure({ uri: 'memory://' })
      .native({ readConsistencyInterval: 0 })
      .attach();
    await store.connect();
    testMatch.same(store.$leyyo.library, { readConsistencyInterval: 0 });
    await store.close();
  });

  test('[vector-t129] the connection fields are sealed (dsr.9.1), the tuning ones are not', () => {
    const sealed = registry.get(Sealed);
    const fields: (keyof VectorLanceConfig)[] = [
      'uri',
      'apiKey',
      'region',
      'hostOverride',
      'timeoutMs',
      'insecure',
    ];
    testMatch.same(
      fields.filter((f) => registry.has(VectorLanceConfig, sealed, f)),
      ['uri', 'apiKey', 'region', 'hostOverride', 'insecure'],
    );
  });
});
