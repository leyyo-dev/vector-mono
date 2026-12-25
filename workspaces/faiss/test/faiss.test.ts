import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { afterAll, afterEach, describe, onTestFinished, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { testMatch } from '@leyyo/core/testing';
import {
  backgroundWork,
  config,
  DeveloperError,
  envSource,
  logger,
  registry,
  Sealed,
} from '@leyyo/core';
import {
  VectorDatabaseError,
  VectorQueryError,
  vectors,
  VectorUnavailableError,
} from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector-testing';
import {
  VECTOR_FAISS_CONFIG,
  VECTOR_FAISS_DEFAULT_SAVE_INTERVAL_MS,
  VectorFaiss,
  VectorFaissConfig,
} from '@leyyo/vector-faiss';
import { testKit } from '@leyyo/test';
import { vitestKit } from '@leyyo/test/vitest';

// Faiss runs in the process, so the shared suite always runs, in memory.
vectorSuite(2, {
  attach: (name) => VectorFaiss.create(name).configure({}).attach(),
  gaps: {
    '3.3': 'Faiss has no filters',
    '3.4': 'Faiss has no filters',
    '3.5': 'Faiss has no filters',
    '3.6': 'Faiss has no filters',
  },
});

describe('Faiss', () => {
  const folder = testKit.tempFolder();

  afterEach(() => {
    vectors.$testReset();
  });

  afterAll(() => {
    folder.remove();
  });

  test('[vector-t280] a connect during a close opens what the close wrote, and a second close waits for the first', async () => {
    const own = testKit.tempFolder();
    onTestFinished(() => {
      own.remove();
    });
    const store = VectorFaiss.create('reopened')
      .configure({ folder: own.path, saveIntervalMs: 60_000 })
      .attach();
    await store.connect();
    await store.createCollection('docs', { dimension: 2 });
    await store.upsert(
      'docs',
      Array.from({ length: 500 }, (_, index) => ({ id: `d${String(index)}`, vector: [1, index] })),
    );
    const closing = store.close();
    await store.connect();
    await closing;
    assert.equal((await store.get('docs', ['d1'])).length, 1);
    void store.close();
    await store.close();
    const file = readdirSync(own.path).filter((f) => f.startsWith('docs'));
    testMatch.same(file, ['docs.json']);
  });

  test('[vector-t108] refuses filters', async () => {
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

  test('[vector-t109] keeps the collections in its folder between close and connect', async () => {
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

  test('[vector-t110] a broken collection file is refused and kept; the others open', async () => {
    const own = vitestKit.tempFolder({
      'broken.json': '{"shape":{"dimension":2',
      'cut_off.json':
        '{"shape":{"dimension":2,"metric":"cosine","fields":{}},"records":[\n{"id":"a","vector":[1,0]},',
      'uneven.json':
        '{"shape":{"dimension":2,"metric":"cosine","fields":{}},"records":[{"id":"a","vector":[1]}]}',
      'wrong.json': '[1, 2]',
    });
    const kept = readFileSync(own.pathOf('broken.json'), 'utf8');
    const store = VectorFaiss.create('broken').configure({ folder: own.path }).attach();
    await store.connect();
    await store.createCollection('docs', { dimension: 2 });
    await store.upsert('docs', [{ id: 'a', vector: [1, 0] }]);
    for (const name of ['broken', 'cut_off', 'uneven']) {
      for (const call of [
        () => store.hasCollection(name),
        () => store.createCollection(name, { dimension: 2 }),
        () => store.dropCollection(name),
        () => store.count(name),
      ]) {
        await assert.rejects(
          call(),
          (e: unknown) => e instanceof VectorDatabaseError && e.params['reason'] === 'broken-file',
        );
      }
    }
    await store.close();
    assert.equal(readFileSync(own.pathOf('broken.json'), 'utf8'), kept);
    // Written through a temporary file, which is gone afterwards.
    testMatch.same(readdirSync(own.path).sort(), [
      'broken.json',
      'cut_off.json',
      'docs.json',
      'uneven.json',
      'wrong.json',
    ]);
    testMatch.like(JSON.parse(readFileSync(own.pathOf('docs.json'), 'utf8')), {
      records: [{ id: 'a' }],
    });
    await store.connect();
    assert.equal(await store.count('docs'), 1);
    await store.close();
  });

  test('[vector-t273] a file is written a record per line and read back, also one of an earlier version', async () => {
    const own = vitestKit.tempFolder({
      'old.json':
        '{"shape":{"dimension":2,"metric":"cosine","fields":{}},"records":[{"id":"o","vector":[1,0],"metadata":{}}]}',
    });
    const store = VectorFaiss.create('lines').configure({ folder: own.path }).attach();
    await store.connect();
    assert.equal(await store.count('old'), 1);
    await store.createCollection('docs', { dimension: 2 });
    const text = 'a\nb\u2028c\u2029d],[';
    // More than one piece of the file (1 MB).
    const records = Array.from({ length: 3000 }, (_, index) => ({
      id: `r${String(index)}`,
      vector: [index, 1],
      metadata: { text: `${text}${'x'.repeat(500)}` },
    }));
    await store.upsert('docs', records);
    await store.createCollection('none', { dimension: 2 });
    await store.close();
    assert.equal(readFileSync(own.pathOf('docs.json'), 'utf8').split('\n').length, 3003);
    await store.connect();
    assert.equal(await store.count('docs'), 3000);
    assert.equal(await store.count('none'), 0);
    testMatch.same(await store.get('docs', ['r2999']), [records[2999]]);
    await store.close();
  });

  test('[vector-t274] a collection that cannot be made into text never stops the others from being written', async () => {
    const own = vitestKit.tempFolder({});
    const store = VectorFaiss.create('unwritable')
      .configure({ folder: own.path, saveIntervalMs: 20 })
      .attach();
    await store.connect();
    await store.createCollection('huge', { dimension: 2 });
    await store.createCollection('small', { dimension: 2 });
    await store.upsert('small', [{ id: 'a', vector: [1, 0] }]);
    const metadata = {
      toJSON: () => {
        throw new RangeError('Invalid string length');
      },
    };
    store.native.get('huge')?.records.set('h', { id: 'h', vector: [1, 0], metadata } as never);
    const lines = logger.$testCapture();
    try {
      await vi.waitFor(() => {
        assert.equal(existsSync(own.pathOf('small.json')), true);
      });
      // Tried again without another change.
      await vi.waitFor(() => {
        assert.ok(lines.filter((l) => l.level === 'error').length > 1);
      });
      store.native.get('huge')?.records.delete('h');
      await vi.waitFor(() => {
        assert.equal(existsSync(own.pathOf('huge.json')), true);
      });
    } finally {
      logger.$testReset();
      await store.close();
    }
  });

  test('[vector-t275] with a folder the markers outlive the process, written after the collections before them', async () => {
    const own = vitestKit.tempFolder({});
    const store = VectorFaiss.create('first').configure({ folder: own.path }).attach();
    await store.connect();
    await store.createCollection('docs', { dimension: 2 });
    await store.upsert('docs', [{ id: 'a', vector: [1, 0] }]);
    assert.equal(await store.setMarkerIf('history', undefined, 'v1'), true);
    assert.equal(await store.setMarkerIf('history', undefined, 'v2'), false);
    // Never closed, as after a crash: the marker is there, and so are the records before it.
    const next = VectorFaiss.create('next').configure({ folder: own.path }).attach();
    await next.connect();
    assert.equal(await next.getMarker('history'), 'v1');
    assert.equal(await next.count('docs'), 1);
    assert.equal(await next.hasCollection('docs'), true);
    assert.equal(await next.setMarkerIf('history', 'v1', undefined), true);
    await next.close();
    await next.connect();
    assert.equal(await next.getMarker('history'), undefined);
    await next.close();
    writeFileSync(own.pathOf('leyyo-markers.json'), '{"history":');
    // Without its history every migration would run again: the store does not open.
    await assert.rejects(
      next.connect(),
      (e: unknown) => e instanceof VectorDatabaseError && e.params['reason'] === 'broken-file',
    );
  });

  test('[vector-t276] a marker is not set when the collections before it, or the marker, cannot be written', async () => {
    const own = vitestKit.tempFolder({});
    const store = VectorFaiss.create('refusing')
      .configure({ folder: own.path, saveIntervalMs: 0 })
      .attach();
    await store.connect();
    await store.createCollection('docs', { dimension: 2 });
    for (const blocked of ['docs.json.tmp', 'leyyo-markers.json.tmp']) {
      mkdirSync(own.pathOf(blocked));
      await assert.rejects(store.setMarkerIf('history', undefined, 'v1'), VectorDatabaseError);
      assert.equal(await store.getMarker('history'), undefined);
      rmSync(own.pathOf(blocked), { recursive: true });
    }
    assert.equal(await store.setMarkerIf('history', undefined, 'v1'), true);
    await store.close();
  });

  test('[vector-t111] writes the changed collections saveIntervalMs after a change, before any close', async () => {
    assert.equal(VECTOR_FAISS_DEFAULT_SAVE_INTERVAL_MS, 60_000);
    const own = vitestKit.tempFolder({});
    const store = VectorFaiss.create('saved')
      .configure({ folder: own.path, saveIntervalMs: 20 })
      .attach();
    await store.connect();
    await store.createCollection('docs', { dimension: 2 });
    await store.upsert('docs', [{ id: 'a', vector: [1, 0] }]);
    // Not yet: the write waits for the interval.
    assert.equal(existsSync(own.pathOf('docs.json')), false);
    await vi.waitFor(() => {
      testMatch.like(JSON.parse(readFileSync(own.pathOf('docs.json'), 'utf8')), {
        records: [{ id: 'a' }],
      });
    });
    await store.delete('docs', ['a']);
    await vi.waitFor(() => {
      const saved = JSON.parse(readFileSync(own.pathOf('docs.json'), 'utf8')) as {
        records: unknown[];
      };
      assert.equal(saved.records.length, 0);
    });
    // What a crash leaves: the files of the last write, no temporary one.
    testMatch.same(readdirSync(own.path), ['docs.json']);
    const reopened = VectorFaiss.create('reopened').configure({ folder: own.path }).attach();
    await reopened.connect();
    assert.equal(await reopened.count('docs'), 0);
    await reopened.close();
    await store.close();
  });

  test('[vector-t233] the planned write is deferred work, so the stop of the application waits for it', async () => {
    const own = vitestKit.tempFolder({});
    const defer = vi.spyOn(backgroundWork, 'defer');
    onTestFinished(() => {
      defer.mockRestore();
    });
    const store = VectorFaiss.create('deferred')
      .configure({ folder: own.path, saveIntervalMs: 20 })
      .attach();
    await store.connect();
    await store.createCollection('docs', { dimension: 2 });
    await store.upsert('docs', [{ id: 'a', vector: [1, 0] }]);
    await vi.waitFor(() => {
      assert.equal(defer.mock.calls.length > 0, true);
    });
    await backgroundWork.settle();
    assert.equal(existsSync(own.pathOf('docs.json')), true);
    await store.close();
  });

  test('[vector-t248] the planned write never keeps the process alive: its timer is unref', async () => {
    const own = vitestKit.tempFolder({});
    const original = globalThis.setTimeout;
    const planned: { delayMs: number | undefined; timer: ReturnType<typeof setTimeout> }[] = [];
    const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
      run: () => void,
      delayMs?: number,
    ) => {
      const timer = original(run, delayMs);
      planned.push({ delayMs, timer });
      return timer;
    }) as typeof setTimeout);
    onTestFinished(() => {
      spy.mockRestore();
    });
    const store = VectorFaiss.create('unref')
      .configure({ folder: own.path, saveIntervalMs: 60_000 })
      .attach();
    await store.connect();
    await store.createCollection('docs', { dimension: 2 });
    const writes = planned.filter((i) => i.delayMs === 60_000);
    assert.equal(writes.length, 1);
    assert.equal(writes[0]?.timer.hasRef(), false);
    spy.mockRestore();
    await store.close();
    assert.equal(existsSync(own.pathOf('docs.json')), true);
  });

  test('[vector-t112] with saveIntervalMs 0 the collections are written only at close', async () => {
    const own = vitestKit.tempFolder({});
    const store = VectorFaiss.create('closing')
      .configure({ folder: own.path, saveIntervalMs: 0 })
      .attach();
    await store.connect();
    await store.createCollection('docs', { dimension: 2 });
    await store.upsert('docs', [{ id: 'a', vector: [1, 0] }]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(existsSync(own.pathOf('docs.json')), false);
    await store.close();
    assert.equal(existsSync(own.pathOf('docs.json')), true);
  });

  test('[vector-t113] a write that fails is logged, leaves the others, and is tried again after the interval', async () => {
    const own = vitestKit.tempFolder({});
    const store = VectorFaiss.create('failing')
      .configure({ folder: own.path, saveIntervalMs: 20 })
      .attach();
    await store.connect();
    // A folder where the temporary file goes: its write fails.
    mkdirSync(own.pathOf('bad.json.tmp'));
    const lines = logger.$testCapture();
    try {
      await store.createCollection('bad', { dimension: 2 });
      await store.createCollection('good', { dimension: 2 });
      await vi.waitFor(() => {
        assert.equal(existsSync(own.pathOf('good.json')), true);
        assert.ok(lines.some((l) => l.level === 'error'));
      });
      testMatch.like(
        lines.find((l) => l.level === 'error'),
        {
          message: 'A collection of Faiss could not be written to its file',
          fields: { store: 'failing', collection: 'bad' },
        },
      );
      rmSync(own.pathOf('bad.json.tmp'), { recursive: true });
      await vi.waitFor(() => {
        assert.equal(existsSync(own.pathOf('bad.json')), true);
      });
    } finally {
      logger.$testReset();
    }
    await store.close();
  });

  test('[vector-t114] a temporary file a crash left is removed at the next connect; the collections open', async () => {
    const own = vitestKit.tempFolder({});
    const store = VectorFaiss.create('swept').configure({ folder: own.path }).attach();
    await store.connect();
    await store.createCollection('docs', { dimension: 2 });
    await store.upsert('docs', [{ id: 'a', vector: [1, 0] }]);
    await store.close();
    writeFileSync(own.pathOf('docs.json.tmp'), '{"shape":');
    await store.connect();
    testMatch.same(readdirSync(own.path).sort(), ['docs.json']);
    assert.equal(await store.count('docs'), 1);
    await store.close();
  });

  test('[vector-t115] a saveIntervalMs that is no whole number from 0 to 2147483647 is refused at connect', async () => {
    for (const saveIntervalMs of [-1, 0.5, 2_147_483_648]) {
      const store = VectorFaiss.create('wrong-interval')
        .configure({ folder: folder.path, saveIntervalMs })
        .attach();
      const error = await store.connect().then(
        () => undefined,
        (e: unknown) => e,
      );
      assert.ok(error instanceof DeveloperError);
      assert.equal(error.code, 'leyyo.vector.invalid-option');
      testMatch.like(error.params, { field: 'saveIntervalMs' });
      vectors.$testReset();
    }
  });
});

describe('config', () => {
  afterEach(() => {
    vectors.$testReset();
    config.$testReset();
    vi.unstubAllEnvs();
  });

  test('[vector-t116] reads VECTOR_FAISS_*', () => {
    vi.stubEnv('VECTOR_FAISS_FOLDER', './data/faiss');
    vi.stubEnv('VECTOR_FAISS_TIMEOUT_MS', '500');
    const store = VectorFaiss.create().configure(VECTOR_FAISS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    testMatch.like(store.$leyyo.options(), { folder: './data/faiss', timeoutMs: 500 });
  });

  test('[vector-t117] a named store reads VECTOR_FAISS_<NAME>_*', () => {
    vi.stubEnv('VECTOR_FAISS_FOLDER', './data/main');
    vi.stubEnv('VECTOR_FAISS_DOCS_FOLDER', './data/docs');
    const store = VectorFaiss.create('docs').configure(VECTOR_FAISS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    testMatch.like(store.$leyyo.options(), { folder: './data/docs' });
  });

  test('[vector-t118] without a folder the store keeps its collections in memory', async () => {
    vi.stubEnv('VECTOR_FAISS_FOLDER', undefined);
    const store = VectorFaiss.create().configure(VECTOR_FAISS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await store.connect();
    await store.createCollection('docs', { dimension: 2 });
    assert.equal(await store.count('docs'), 0);
    await store.close();
  });

  test('[vector-t119] the connection fields are sealed (dsr.9.1), the tuning ones are not', () => {
    const sealed = registry.get(Sealed);
    const fields: (keyof VectorFaissConfig)[] = ['folder', 'timeoutMs'];
    testMatch.same(
      fields.filter((f) => registry.has(VectorFaissConfig, sealed, f)),
      ['folder'],
    );
  });

  test('[vector-t120] reads VECTOR_FAISS_SAVE_INTERVAL_MS, a tuning field that is not sealed', () => {
    vi.stubEnv('VECTOR_FAISS_SAVE_INTERVAL_MS', '5000');
    const store = VectorFaiss.create().configure(VECTOR_FAISS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    testMatch.like(store.$leyyo.options(), { saveIntervalMs: 5000 });
    assert.equal(registry.has(VectorFaissConfig, registry.get(Sealed), 'saveIntervalMs'), false);
  });
});

describe('errors', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  test('[vector-t121] only a network code is VectorUnavailableError; a file or a Node.js ERR_* code is not', () => {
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
