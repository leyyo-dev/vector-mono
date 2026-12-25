import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { DeveloperError, errorTexts, Injectable, logger } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  InjectVector,
  VectorAuthenticationError,
  type VectorBase,
  VectorDatabaseError,
  VectorHost,
  VectorQueryError,
  VectorQuotaError,
  vectors,
  VectorTimeoutError,
  VectorUnavailableError,
} from '@leyyo/vector';
import { fakeLibraryError, FakeStore, OtherStore } from './fake.ts';

/** An open fake store. */
async function opened(name?: string): Promise<FakeStore> {
  const store = FakeStore.create(name).configure({}).attach();
  await store.connect();
  return store;
}

afterEach(() => {
  vectors.$testReset();
});

describe('pool', () => {
  test('[vector-t64] gets a store typed by its class, and checks the class', () => {
    const main = FakeStore.create('main').configure({}).attach();
    assert.equal(vectors.get(FakeStore, 'main'), main);
    assert.equal(
      testTool.codeOf(() => vectors.get(OtherStore, 'main')),
      'leyyo.vector.wrong-class',
    );
  });
});

describe('setup', () => {
  test('[vector-t65] each method is called once', () => {
    assert.equal(
      testTool.codeOf(() => FakeStore.create('a').configure({}).configure({})),
      'leyyo.core.setup.repeated-option',
    );
  });

  test('[vector-t66] .configure(...) is required; a store without a config refuses a token', () => {
    assert.equal(
      testTool.codeOf(() => FakeStore.create('a').attach()),
      'leyyo.vector.missing-options',
    );
    assert.equal(
      testTool.codeOf(() => FakeStore.create('b').configure('leyyo.x.Config').attach()),
      'leyyo.core.config.no-config',
    );
    const db = FakeStore.create('c').configure({ timeoutMs: 5 }).attach();
    testMatch.same(db.options, { timeoutMs: 5 });
  });

  test('[vector-t214] a setup whose attach failed reports its own error at the start, not as attached', () => {
    assert.equal(
      testTool.codeOf(() => FakeStore.create('d').configure('leyyo.x.Config').attach()),
      'leyyo.core.config.no-config',
    );
    assert.equal(
      testTool.codeOf(() => {
        vectors.$leyyo.verify();
      }),
      'leyyo.core.config.no-config',
    );
  });
});

describe('host', () => {
  test('[vector-t67] a store that cannot open stops the bootstrap with a mapped error', async () => {
    // Eager: a store opens at bootstrap only then (broker-308); a lazy one fails its first call.
    const db = FakeStore.create('broken').configure({ eager: true }).attach();
    db.failOpen = fakeLibraryError('other', 'refused');
    const error = await testTool.rejectionOf(new VectorHost().connect());
    assert.ok(error instanceof VectorDatabaseError);
    testMatch.like(error.params, {
      connection: 'broken',
      op: 'connect',
    });
  });

  test('[vector-t68] a client that opens after the timeout of connect is closed when it arrives', async () => {
    const db = FakeStore.create('late').configure({ timeoutMs: 10 }).attach();
    let release = (): void => undefined;
    db.openGate = new Promise((resolve) => {
      release = resolve;
    });
    await assert.rejects(db.connect(), VectorUnavailableError);
    release();
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(db.opened.length, 1);
    assert.equal(db.opened[0]?.isClosed, true);
    assert.equal(db.isConnected, false);
  });

  test('[vector-t69] a connection that fails to close is logged with its name; the others still close', async () => {
    const broken = FakeStore.create('broken').configure({}).attach();
    const other = FakeStore.create('other').configure({}).attach();
    await broken.connect();
    await other.connect();
    const client = other.native;
    broken.failClose = fakeLibraryError('other', 'disk full');
    const lines = logger.$testCapture();
    try {
      await new VectorHost().close();
    } finally {
      logger.$testReset();
    }
    assert.equal(client.isClosed, true);
    const failed = lines.filter((l) => l.level === 'warn');
    assert.equal(failed.length, 1);
    testMatch.like(failed[0], {
      message: 'a vector store failed to close',
      fields: { store: 'broken' },
    });
    assert.notEqual(failed[0]?.error, undefined);
  });

  test('[vector-t249] a connection that does not close in time is named in a warning; the others still close', async () => {
    const hung = FakeStore.create('hung').configure({}).attach();
    const other = FakeStore.create('other').configure({}).attach();
    await hung.connect();
    await other.connect();
    vi.spyOn(hung, 'close').mockReturnValue(new Promise<void>(() => undefined));
    const lines = logger.$testCapture();
    try {
      const signal = new AbortController().signal;
      await new VectorHost().close({ stage: 'shutdown', signal, timeoutMs: 20 });
    } finally {
      logger.$testReset();
      vi.restoreAllMocks();
    }
    assert.equal(other.isConnected, false);
    const late = lines.filter((l) => l.level === 'warn');
    assert.equal(late.length, 1);
    testMatch.like(late[0], {
      message: 'a vector store did not close in time',
      fields: { area: 'vector', connection: 'hung', timeoutMs: 10 },
    });
  });

  test('[vector-t266] an open its caller aborts fails at once, so the next connect opens again; the late client is closed', async () => {
    const db = FakeStore.create('aborted').configure({}).attach();
    let release = (): void => undefined;
    db.openGate = new Promise((resolve) => {
      release = resolve;
    });
    const controller = new AbortController();
    const connecting = db.connect(controller.signal);
    // The open is on its way.
    await new Promise((resolve) => setTimeout(resolve, 1));
    controller.abort();
    const error = await testTool.rejectionOf(connecting);
    assert.ok(error instanceof VectorUnavailableError);
    testMatch.like(error.params, { connection: 'aborted', op: 'connect' });
    db.openGate = undefined;
    // Aborted before it begins: nothing is opened.
    await assert.rejects(db.connect(controller.signal), VectorUnavailableError);
    assert.equal(db.opened.length, 0);
    await db.connect();
    const live = db.native;
    release();
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(db.opened.length, 2);
    assert.equal(db.native, live);
    assert.equal(live.isClosed, false);
    testMatch.same(
      db.opened.map((c) => c.isClosed),
      [false, true],
    );
    await db.close();
  });

  test('[vector-t267] a name of the stores own tables is refused before any call', async () => {
    const store = await opened();
    const native = store.native;
    for (const call of [
      () => store.dropCollection('leyyo_vector_markers'),
      () => store.hasCollection('leyyo_vector_collections'),
      () => store.createCollection('leyyo_vector_x', { dimension: 2 }),
    ]) {
      await assert.rejects(call(), testMatch.error({ code: 'leyyo.vector.reserved-collection' }));
    }
    testMatch.same(native.calls, []);
  });

  test('[vector-t70] a second connect shares the open in flight; close waits for it and closes its client', async () => {
    const db = FakeStore.create('slow').configure({}).attach();
    let release = (): void => undefined;
    db.openGate = new Promise((resolve) => {
      release = resolve;
    });
    const connecting = db.connect();
    const second = db.connect();
    const closing = db.close();
    release();
    await Promise.all([connecting, second, closing]);
    assert.equal(db.opened.length, 1);
    assert.equal(db.opened[0]?.isClosed, true);
    assert.equal(db.isConnected, false);
  });

  test('[vector-t71] a late client that fails to close is logged as a warning', async () => {
    const store = FakeStore.create('late-broken').configure({ timeoutMs: 10 }).attach();
    let release = (): void => undefined;
    store.openGate = new Promise((resolve) => {
      release = resolve;
    });
    await assert.rejects(store.connect(), VectorUnavailableError);
    store.failClose = fakeLibraryError('other', 'disk full');
    const lines = logger.$testCapture();
    try {
      release();
      await new Promise((resolve) => setTimeout(resolve, 5));
    } finally {
      logger.$testReset();
    }
    const failed = lines.filter((l) => l.message.includes('opened after the timeout'));
    assert.equal(failed.length, 1);
    testMatch.like(failed[0], { level: 'warn', fields: { store: 'late-broken', op: 'connect' } });
  });
});

describe('calls and errors', () => {
  test('[vector-t72] creates a missing collection, and does nothing for a known one', async () => {
    const store = await opened();
    await store.createCollection('items', { dimension: 2 });
    await store.createCollection('others', { dimension: 2, metric: 'dot' });
    testMatch.same(store.native.calls, ['exists items', 'exists others', 'make others']);
  });

  test('[vector-t73] drops a known collection, and does nothing for a missing one', async () => {
    const store = await opened();
    await store.dropCollection('items');
    await store.dropCollection('others');
    testMatch.same(store.native.calls, ['exists items', 'remove items', 'exists others']);
  });

  test('[vector-t74] runs nothing before connect', async () => {
    const store = FakeStore.create().configure({}).attach();
    await assert.rejects(store.count('items'), VectorUnavailableError);
    await assert.rejects(store.hasCollection('items'), VectorUnavailableError);
    assert.equal(
      testTool.codeOf(() => store.native),
      'leyyo.vector.not-open',
    );
  });

  test('[vector-t75] maps the errors of the library, the original as the cause', async () => {
    const store = await opened();
    const original = fakeLibraryError('quota', 'too many requests');
    store.native.next = original;
    const error = await testTool.rejectionOf(store.count('items'));
    assert.ok(error instanceof VectorQuotaError);
    testMatch.like(error.params, { connection: 'main', driver: 'fake', op: 'count' });
    assert.ok(error.$causes.includes(original));
  });

  test('[vector-t76] an unknown error is VectorDatabaseError; an error of the platform stays', () => {
    const store = FakeStore.create().configure({}).attach();
    assert.ok(store.mapError(fakeLibraryError('other')) instanceof VectorDatabaseError);
    const own = new VectorQueryError({ connection: 'x', op: 'y' });
    assert.equal(store.mapError(own), own);
    const developer = new DeveloperError('x.y', 'z');
    assert.equal(store.mapError(developer), developer);
  });

  test('[vector-t260] a refused call answers a caller with no connection, driver or collection, while the service reads them all', async () => {
    const store = await opened();
    store.native.next = fakeLibraryError('quota', 'too many requests');
    const error = await testTool.rejectionOf(store.count('items'));
    assert.ok(error instanceof VectorQuotaError);
    testMatch.like(error.params, { connection: 'main', driver: 'fake', op: 'count' });
    assert.ok(error.message.includes('main'));
    const json = error.toPublicJSON();
    assert.deepEqual(json.params, { op: 'count' });
    assert.equal(json.message, 'Vector store refused the call: a limit was reached (count)');
    assert.equal(errorTexts.localize(error), json.message);
  });

  test('[vector-t261] every error class of the package keeps the same params out of an answer', () => {
    const params = {
      connection: 'main',
      driver: 'fake',
      collection: 'items',
      op: 'query',
      field: 'color',
      reason: 'no-collection',
    };
    for (const cls of [
      VectorAuthenticationError,
      VectorDatabaseError,
      VectorQueryError,
      VectorQuotaError,
      VectorTimeoutError,
      VectorUnavailableError,
    ]) {
      const error = new cls(params);
      assert.deepEqual(
        error.toPublicJSON().params,
        { op: 'query', field: 'color', reason: 'no-collection' },
        cls.name,
      );
      assert.equal(error.params['collection'], 'items', cls.name);
    }
  });

  test('[vector-t77] a call longer than timeoutMs is VectorTimeoutError', async () => {
    const store = FakeStore.create('slow').configure({ timeoutMs: 20 }).attach();
    await store.connect();
    store.native.hold = new Promise(() => undefined);
    const error = await testTool.rejectionOf(store.count('items'));
    assert.ok(error instanceof VectorTimeoutError);
    testMatch.like(error.params, {
      op: 'count',
      timeoutMs: 20,
      $status: 504,
    });
    store.native.hold = undefined;
    assert.equal(await store.count('items'), 0);
  });

  test('[vector-t78] without timeoutMs a call has a 5-minute limit (dsr.10.3); 0 turns it off', async () => {
    vi.useFakeTimers();
    try {
      /** A count that never answers: its error once it ends, `done` if it answers. */
      const hung = async (store: FakeStore): Promise<{ outcome: Promise<unknown> }> => {
        await store.connect();
        store.native.hold = new Promise(() => undefined);
        const outcome = store.count('items').then(
          () => 'done',
          (e: unknown) => e,
        );
        return { outcome };
      };
      /** How a call stands after `ms` more: its result, or `pending`. */
      const after = async (call: { outcome: Promise<unknown> }, ms: number): Promise<unknown> => {
        await vi.advanceTimersByTimeAsync(ms);
        return Promise.race([call.outcome, Promise.resolve('pending')]);
      };
      const plain = await hung(FakeStore.create('ceiling').configure({}).attach());
      assert.equal(await after(plain, 299_000), 'pending');
      const late = await after(plain, 1000);
      assert.ok(late instanceof VectorTimeoutError);
      testMatch.like(late.params, { op: 'count', timeoutMs: 300_000 });
      const off = await hung(FakeStore.create('no-ceiling').configure({ timeoutMs: 0 }).attach());
      assert.equal(await after(off, 3_600_000), 'pending');
    } finally {
      vi.useRealTimers();
    }
  });

  test('[vector-t79] a timeoutMs that is no whole number from 0 to 2147483647 is refused at connect', async () => {
    for (const timeoutMs of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2_147_483_648]) {
      const store = FakeStore.create('wrong-limit').configure({ timeoutMs }).attach();
      const error = await testTool.rejectionOf(store.connect());
      assert.ok(error instanceof DeveloperError);
      assert.equal(error.code, 'leyyo.vector.invalid-option');
      testMatch.like(error.params, {
        connection: 'wrong-limit',
        field: 'timeoutMs',
        max: 2_147_483_647,
      });
      assert.equal(store.isConnected, false);
      vectors.$testReset();
    }
    const longest = FakeStore.create('longest').configure({ timeoutMs: 2_147_483_647 }).attach();
    await longest.connect();
    assert.equal(longest.isConnected, true);
  });
});

describe('records and queries', () => {
  test('[vector-t80] get gives the records in the order of the ids, once each', async () => {
    const store = await opened();
    await store.upsert('items', [
      { id: 'a', vector: [1, 0] },
      { id: 'b', vector: [0, 1], metadata: { lang: 'en' } },
    ]);
    const records = await store.get('items', ['b', 'x', 'a', 'b']);
    testMatch.same(
      records.map((r) => r.id),
      ['b', 'a'],
    );
    assert.ok(store.native.calls.includes('fetch b,x,a'));
  });

  test('[vector-t81] calls nothing for no records or ids', async () => {
    const store = await opened();
    await store.upsert('items', []);
    testMatch.same(await store.get('items', []), []);
    await store.delete('items', []);
    testMatch.same(store.native.calls, []);
    await store.delete('items', ['a', 'a', 'b']);
    testMatch.same(store.native.calls, ['delete a,b']);
  });

  test('[vector-t82] query sorts the matches by distance and keeps the limit', async () => {
    const store = await opened();
    await store.upsert(
      'items',
      ['a', 'b', 'c', 'd'].map((id) => ({ id, vector: [1, 0] })),
    );
    const matches = await store.query('items', { vector: [1, 0], limit: 3 });
    testMatch.same(
      matches.map((m) => m.distance),
      [0, 1, 2],
    );
  });

  test('[vector-t83] a store without filters refuses them', async () => {
    const store = FakeStore.create().configure({ hasFilter: false }).attach();
    await store.connect();
    const filter = [{ name: 'lang', op: 'eq', values: ['en'] }] as const;
    assert.equal(
      await testTool.rejectionCodeOf(store.query('items', { vector: [1], limit: 1, filter })),
      'leyyo.vector.no-filter',
    );
    testMatch.same(await store.query('items', { vector: [1], limit: 1 }), []);
  });
});

describe('checks of the arguments', () => {
  test('[vector-t84] a collection name is snake_case, 3 to 45 characters', async () => {
    const store = await opened();
    for (const name of ['ab', 'Items', 'my-items', '1items', 'x'.repeat(46)]) {
      assert.equal(
        await testTool.rejectionCodeOf(store.count(name)),
        'leyyo.vector.invalid-collection',
        name,
      );
    }
    assert.equal(await store.count('my_items_2'), 0);
  });

  test('[vector-t85] a spec has a positive dimension, a known metric and named, typed fields', async () => {
    const store = await opened();
    const create = (spec: object): Promise<string | undefined> =>
      testTool.rejectionCodeOf(store.createCollection('others', spec as never));
    assert.equal(await create({ dimension: 0 }), 'leyyo.vector.invalid-spec');
    assert.equal(await create({ dimension: 1.5 }), 'leyyo.vector.invalid-spec');
    assert.equal(await create({ dimension: 2, metric: 'manhattan' }), 'leyyo.vector.invalid-spec');
    assert.equal(
      await create({ dimension: 2, fields: { _id: 'string' } }),
      'leyyo.vector.invalid-spec',
    );
    assert.equal(
      await create({ dimension: 2, fields: { year: 'date' } }),
      'leyyo.vector.invalid-spec',
    );
    testMatch.same(store.native.calls, []);
  });

  test('[vector-t86] a record has an id, a vector of finite numbers and scalar metadata', async () => {
    const store = await opened();
    const upsert = (record: object): Promise<string | undefined> =>
      testTool.rejectionCodeOf(store.upsert('items', [record as never]));
    assert.equal(await upsert({ id: '', vector: [1] }), 'leyyo.vector.invalid-record');
    assert.equal(await upsert({ id: 'x'.repeat(201), vector: [1] }), 'leyyo.vector.invalid-record');
    assert.equal(await upsert({ id: 'a', vector: [] }), 'leyyo.vector.invalid-record');
    assert.equal(await upsert({ id: 'a', vector: [1, NaN] }), 'leyyo.vector.invalid-record');
    assert.equal(
      await upsert({ id: 'a', vector: [1], metadata: { 'a-b': 1 } }),
      'leyyo.vector.invalid-record',
    );
    assert.equal(
      await upsert({ id: 'a', vector: [1], metadata: { tags: ['x'] } }),
      'leyyo.vector.invalid-record',
    );
    assert.equal(
      await testTool.rejectionCodeOf(
        store.upsert('items', [
          { id: 'a', vector: [1] },
          { id: 'a', vector: [2] },
        ]),
      ),
      'leyyo.vector.invalid-record',
    );
    assert.equal(
      await testTool.rejectionCodeOf(store.get('items', [''])),
      'leyyo.vector.invalid-id',
    );
    assert.equal(
      await testTool.rejectionCodeOf(store.delete('items', [''])),
      'leyyo.vector.invalid-id',
    );
    testMatch.same(store.native.calls, []);
  });

  test('[vector-t87] a query has a vector, a limit from 1 to 1000 and well-formed conditions', async () => {
    const store = await opened();
    const query = (q: object): Promise<string | undefined> =>
      testTool.rejectionCodeOf(store.query('items', { vector: [1], limit: 1, ...q }));
    assert.equal(await query({ vector: [] }), 'leyyo.vector.invalid-query');
    assert.equal(await query({ limit: 0 }), 'leyyo.vector.invalid-query');
    assert.equal(await query({ limit: 1001 }), 'leyyo.vector.invalid-query');
    const condition = (c: object): Promise<string | undefined> => query({ filter: [c] });
    assert.equal(
      await condition({ name: 'a-b', op: 'eq', values: [1] }),
      'leyyo.vector.invalid-query',
    );
    assert.equal(
      await condition({ name: 'a', op: 'like', values: ['x'] }),
      'leyyo.vector.invalid-query',
    );
    assert.equal(
      await condition({ name: 'a', op: 'eq', values: [1, 2] }),
      'leyyo.vector.invalid-query',
    );
    assert.equal(
      await condition({ name: 'a', op: 'in', values: [] }),
      'leyyo.vector.invalid-query',
    );
    assert.equal(
      await condition({ name: 'a', op: 'in', values: [null] }),
      'leyyo.vector.invalid-query',
    );
    assert.equal(
      await condition({ name: 'a', op: 'gt', values: ['x'] }),
      'leyyo.vector.invalid-query',
    );
    testMatch.same(store.native.calls, []);
  });
});

describe('injection', () => {
  test('[vector-t88] injects a store by its name and by its class', () => {
    @Injectable()
    class SearchService {
      @InjectVector()
      accessor main!: VectorBase;
      @InjectVector('docs')
      accessor docs!: VectorBase;
      @InjectVector(FakeStore, 'docs')
      accessor typed!: FakeStore;
      @InjectVector(OtherStore, 'docs')
      accessor wrong!: OtherStore;
    }
    const service = new SearchService();
    const main = FakeStore.create().configure({}).attach();
    const docs = FakeStore.create('docs').configure({}).attach();
    assert.equal(service.main, main);
    assert.equal(service.docs, docs);
    assert.equal(service.typed, docs);
    assert.equal(
      testTool.codeOf(() => service.wrong),
      'leyyo.vector.wrong-class',
    );
  });
});

describe('metrics', () => {
  test('[vector-t89] a store refuses a metric it does not have', async () => {
    const store = FakeStore.create()
      .configure({ metrics: ['cosine', 'euclidean'] })
      .attach();
    await store.connect();
    assert.equal(
      await testTool.rejectionCodeOf(
        store.createCollection('others', { dimension: 2, metric: 'dot' }),
      ),
      'leyyo.vector.unsupported-metric',
    );
    await store.createCollection('others', { dimension: 2, metric: 'euclidean' });
    testMatch.same(store.native.calls, ['exists others', 'make others']);
  });
});

describe('the signal of a call', () => {
  test('[vector-t90] a call gets a signal of its own, aborted with its VectorTimeoutError at the deadline', async () => {
    const store = FakeStore.create('signal').configure({ timeoutMs: 30 }).attach();
    await store.connect();
    store.native.hold = new Promise(() => undefined);
    const error = await testTool.rejectionOf(store.count('items'));
    assert.ok(error instanceof VectorTimeoutError);
    const signal = store.seen?.signal;
    assert.ok(signal !== undefined);
    assert.equal(signal.aborted, true);
    assert.equal(signal.reason, error);
    const left = store.seen?.timeLeftMs;
    assert.ok(left !== undefined && left > 0 && left <= 30);
  });

  test('[vector-t91] every call has a new signal, so nothing piles up on one; a call that ends leaves it unaborted', async () => {
    const store = await opened();
    await store.count('items');
    const first = store.seen?.signal;
    await store.count('items');
    const second = store.seen?.signal;
    assert.ok(first !== undefined && second !== undefined);
    assert.notEqual(first, second);
    assert.equal(first.aborted, false);
  });

  test('[vector-t92] without a limit (timeoutMs 0) there is no signal and no time left', async () => {
    const store = FakeStore.create('unlimited').configure({ timeoutMs: 0 }).attach();
    await store.connect();
    await store.count('items');
    testMatch.same(store.seen, { signal: undefined, timeLeftMs: undefined });
  });

  test('[vector-t93] a driver call that throws at once fails that call only, leaving no timer behind', async () => {
    const store = FakeStore.create('throws').configure({ timeoutMs: 20 }).attach();
    await store.connect();
    store.throwNow = fakeLibraryError('quota', 'at once');
    await assert.rejects(store.count('items'), VectorQuotaError);
    await testTool.settle(40);
    assert.equal(await store.count('items'), 0);
  });
});
