import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { testMatch } from '@leyyo/core/testing';
import { config, DeveloperError, envSource, registry, Sealed } from '@leyyo/core';
import {
  VectorDatabaseError,
  VectorQueryError,
  vectors,
  VectorUnavailableError,
} from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector/testing';
import { VECTOR_FAISS_CONFIG, VectorFaiss, VectorFaissConfig } from '@leyyo/vector-faiss';
import { testKit } from '@leyyo/test';
import { vitestKit } from '@leyyo/test/vitest';

// Faiss runs in the process, so the shared suite always runs, in memory.
vectorSuite(2, {
  attach: (name) => VectorFaiss.create(name).configure({}).attach(),
  gaps: {
    '3.3': 'Faiss has no filters',
    '3.4': 'Faiss has no filters',
    '3.5': 'Faiss has no filters',
  },
});

describe('[3.1] Faiss', () => {
  const folder = testKit.tempFolder();

  afterEach(() => {
    vectors.$testReset();
  });

  afterAll(() => {
    folder.remove();
  });

  test('[3.1.1] refuses filters', async () => {
    const store = VectorFaiss.create('plain').configure({}).attach();
    await store.connect();
    await store.createCollection('docs', { dimension: 2 });
    await assert.rejects(
      store.query('docs', {
        vector: [1, 0],
        limit: 1,
        filter: [{ name: 'a', op: 'eq', values: [1] }],
      }),
      DeveloperError,
    );
    await store.close();
  });

  test('[3.1.2] keeps the collections in its folder between close and connect', async () => {
    const store = VectorFaiss.create('kept').configure({ folder: folder.path }).attach();
    await store.connect();
    await store.createCollection('docs', { dimension: 2, metric: 'euclidean' });
    await store.upsert('docs', [{ id: 'a', vector: [3, 4], metadata: { lang: 'en' } }]);
    await store.close();
    await store.connect();
    const [match] = await store.query('docs', { vector: [0, 0], limit: 1 });
    testMatch.same(match, { id: 'a', distance: 5, metadata: { lang: 'en' } });
    await store.dropCollection('docs');
    await store.close();
    await store.connect();
    assert.equal(await store.hasCollection('docs'), false);
    await assert.rejects(store.count('docs'), VectorQueryError);
    await store.close();
  });

  test('[3.1.3] a broken collection file is left out; the others open', async () => {
    const own = vitestKit.tempFolder({
      'broken.json': '{"shape":{"dimension":2',
      'wrong.json': '[1, 2]',
    });
    const store = VectorFaiss.create('broken').configure({ folder: own.path }).attach();
    await store.connect();
    await store.createCollection('docs', { dimension: 2 });
    await store.upsert('docs', [{ id: 'a', vector: [1, 0] }]);
    assert.equal(await store.hasCollection('broken'), false);
    await store.close();
    // Written through a temporary file, which is gone afterwards.
    testMatch.same(readdirSync(own.path).sort(), ['broken.json', 'docs.json', 'wrong.json']);
    testMatch.like(JSON.parse(readFileSync(own.pathOf('docs.json'), 'utf8')), {
      records: [{ id: 'a' }],
    });
    await store.connect();
    assert.equal(await store.count('docs'), 1);
    await store.close();
  });
});

describe('[3.2] config', () => {
  afterEach(() => {
    vectors.$testReset();
    config.$testReset();
    vi.unstubAllEnvs();
  });

  test('[3.2.1] reads VECTOR_FAISS_*', () => {
    vi.stubEnv('VECTOR_FAISS_FOLDER', './data/faiss');
    vi.stubEnv('VECTOR_FAISS_TIMEOUT_MS', '500');
    const store = VectorFaiss.create().configure(VECTOR_FAISS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    testMatch.like(store.$leyyo.options(), { folder: './data/faiss', timeoutMs: 500 });
  });

  test('[3.2.2] a named store reads VECTOR_FAISS_<NAME>_*', () => {
    vi.stubEnv('VECTOR_FAISS_FOLDER', './data/main');
    vi.stubEnv('VECTOR_FAISS_DOCS_FOLDER', './data/docs');
    const store = VectorFaiss.create('docs').configure(VECTOR_FAISS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    testMatch.like(store.$leyyo.options(), { folder: './data/docs' });
  });

  test('[3.2.3] without a folder the store keeps its collections in memory', async () => {
    vi.stubEnv('VECTOR_FAISS_FOLDER', undefined);
    const store = VectorFaiss.create().configure(VECTOR_FAISS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await store.connect();
    await store.createCollection('docs', { dimension: 2 });
    assert.equal(await store.count('docs'), 0);
    await store.close();
  });

  test('[3.2.4] the connection fields are sealed (dsr.9.1), the tuning ones are not', () => {
    const sealed = registry.get(Sealed);
    const fields: (keyof VectorFaissConfig)[] = ['folder', 'timeoutMs'];
    testMatch.same(
      fields.filter((f) => registry.has(VectorFaissConfig, sealed, f)),
      ['folder'],
    );
  });
});

describe('[3.3] errors', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  test('[3.3.1] only a network code is VectorUnavailableError; a file or a Node.js ERR_* code is not', () => {
    const store = VectorFaiss.create('errors').configure({}).attach();
    const withCode = (code: string): Error => Object.assign(new Error(code), { code });
    assert.ok(store.mapError(withCode('ECONNRESET')) instanceof VectorUnavailableError);
    for (const code of ['ERR_INVALID_ARG_TYPE', 'ENOENT', 'ENOSPC', 'EACCES']) {
      const mapped = store.mapError(withCode(code));
      assert.ok(mapped instanceof VectorDatabaseError);
      assert.ok(!(mapped instanceof VectorUnavailableError));
    }
  });
});
