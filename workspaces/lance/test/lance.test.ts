import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { config, ConfigLoadError, envSource, registry, Sealed } from '@leyyo/core';
import { VectorQueryError, vectors } from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector/testing';
import { VECTOR_LANCE_CONFIG, VectorLance, VectorLanceConfig } from '@leyyo/vector-lance';

// LanceDB runs in the process, so the shared suite always runs, on a folder of its own.
const folder = mkdtempSync(join(tmpdir(), 'leyyo-lance-'));

afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

vectorSuite(2, {
  attach: (name) => VectorLance.create(name).configure({ uri: folder }).attach(),
});

describe('[3.1] LanceDB', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  it('[3.1.1] a filter on an undeclared field is VectorQueryError', async () => {
    const store = VectorLance.create('fields').configure({ uri: folder }).attach();
    await store.connect();
    await store.createCollection('fields', { dimension: 2, fields: { lang: 'string' } });
    await store.upsert('fields', [{ id: 'a', vector: [1, 0], metadata: { lang: 'en', n: 1 } }]);
    await expect(
      store.query('fields', {
        vector: [1, 0],
        limit: 1,
        filter: [{ name: 'n', op: 'eq', values: [1] }],
      }),
    ).rejects.toThrow(VectorQueryError);
    expect((await store.get('fields', ['a']))[0]?.metadata).toEqual({ lang: 'en', n: 1 });
    await store.close();
  });

  it('[3.1.2] keeps the records in its folder after close', async () => {
    const store = VectorLance.create('kept').configure({ uri: folder }).attach();
    await store.connect();
    await store.createCollection('kept', { dimension: 2 });
    await store.upsert('kept', [{ id: 'a', vector: [1, 0] }]);
    await store.close();
    await store.connect();
    expect(await store.count('kept')).toBe(1);
    await store.close();
  });
});

describe('[3.2] config', () => {
  afterEach(() => {
    vectors.$testReset();
    config.$testReset();
    vi.unstubAllEnvs();
  });

  it('[3.2.1] reads VECTOR_LANCE_* and connects to the uri', async () => {
    vi.stubEnv('VECTOR_LANCE_URI', folder);
    vi.stubEnv('VECTOR_LANCE_TIMEOUT_MS', '5000');
    const store = VectorLance.create().configure(VECTOR_LANCE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    expect(store.$leyyo.options()).toMatchObject({ uri: folder, timeoutMs: 5000 });
    await store.connect();
    await store.createCollection('configured', { dimension: 2 });
    expect(await store.hasCollection('configured')).toBe(true);
    await store.close();
  });

  it('[3.2.2] a missing uri stops connect with the config error', async () => {
    vi.stubEnv('VECTOR_LANCE_URI', undefined);
    const store = VectorLance.create().configure(VECTOR_LANCE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await expect(store.connect()).rejects.toBeInstanceOf(ConfigLoadError);
  });

  it('[3.2.3] takes the options of connect from .native(...)', async () => {
    const store = VectorLance.create()
      .configure({ uri: 'memory://' })
      .native({ readConsistencyInterval: 0 })
      .attach();
    await store.connect();
    expect(store.$leyyo.library).toEqual({ readConsistencyInterval: 0 });
    await store.close();
  });

  it('[3.2.4] the connection fields are sealed (dsr.9.1), the tuning ones are not', () => {
    const sealed = registry.get(Sealed);
    const fields: (keyof VectorLanceConfig)[] = [
      'uri',
      'apiKey',
      'region',
      'hostOverride',
      'timeoutMs',
    ];
    expect(fields.filter((f) => registry.has(VectorLanceConfig, sealed, f))).toEqual([
      'uri',
      'apiKey',
      'region',
      'hostOverride',
    ]);
  });
});
