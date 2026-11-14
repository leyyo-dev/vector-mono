import { afterEach, describe, expect, it } from 'vitest';
import { DeveloperError, Injectable } from '@leyyo/core';
import {
  InjectVector,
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

/** The key of a developer error, or `undefined` for anything else. */
function codeOf(call: () => unknown): string | undefined {
  try {
    call();
  } catch (e) {
    return e instanceof DeveloperError ? e.code : undefined;
  }
  return undefined;
}

/** The error a promise rejects with, or `undefined`. */
async function errorOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (e: unknown) => e,
  );
}

/** The key of the developer error a promise rejects with. */
async function keyOf(promise: Promise<unknown>): Promise<string | undefined> {
  const error = await errorOf(promise);
  return error instanceof DeveloperError ? error.code : undefined;
}

/** An open fake store. */
async function opened(name?: string): Promise<FakeStore> {
  const store = FakeStore.create(name).configure({}).attach();
  await store.connect();
  return store;
}

afterEach(() => {
  vectors.$testReset();
});

describe('[3.1] pool', () => {
  it('[3.1.1] finds an attached store by its name, `main` without one', () => {
    const main = FakeStore.create('docs').configure({}).attach();
    const unnamed = FakeStore.create().configure({}).attach();
    expect(unnamed.name).toBe('main');
    expect(vectors.get('docs')).toBe(main);
    expect(vectors.get()).toBe(unnamed);
    expect(vectors.find('other')).toBeUndefined();
    expect(vectors.list()).toEqual([main, unnamed]);
  });

  it('[3.1.2] get throws for a missing name', () => {
    expect(codeOf(() => vectors.get('other'))).toBe('leyyo.vector.not-found');
  });

  it('[3.1.3] gets a store typed by its class, and checks the class', () => {
    const main = FakeStore.create('main').configure({}).attach();
    expect(vectors.get(FakeStore, 'main')).toBe(main);
    expect(codeOf(() => vectors.get(OtherStore, 'main'))).toBe('leyyo.vector.wrong-class');
  });

  it('[3.1.4] refuses a second store of the same name', () => {
    FakeStore.create('main').configure({}).attach();
    expect(codeOf(() => FakeStore.create('main').configure({}).attach())).toBe(
      'leyyo.vector.duplicate-name',
    );
  });
});

describe('[3.2] setup', () => {
  it('[3.2.1] a setup is attached once', () => {
    const setup = FakeStore.create('a').configure({});
    setup.attach();
    expect(codeOf(() => setup.attach())).toBe('leyyo.vector.attached');
  });

  it('[3.2.2] each method is called once', () => {
    expect(codeOf(() => FakeStore.create('a').configure({}).configure({}))).toBe(
      'leyyo.vector.repeated-option',
    );
  });

  it('[3.2.3] .configure(...) is required; a store without a config refuses a token', () => {
    expect(codeOf(() => FakeStore.create('a').attach())).toBe('leyyo.vector.missing-options');
    expect(codeOf(() => FakeStore.create('b').configure('leyyo.x.Config').attach())).toBe(
      'leyyo.vector.no-config',
    );
    const db = FakeStore.create('c').configure({ timeoutMs: 5 }).attach();
    expect(db.options).toEqual({ timeoutMs: 5 });
  });

  it('[3.2.4] a name is kebab-case', () => {
    expect(codeOf(() => FakeStore.create('Main').configure({}).attach())).toBe(
      'leyyo.vector.invalid-name',
    );
  });
});

describe('[3.3] host', () => {
  it('[3.3.1] opens every store at bootstrap and closes them at shutdown', async () => {
    const one = FakeStore.create('one').configure({}).attach();
    const two = FakeStore.create('two').configure({}).attach();
    const host = new VectorHost();
    await host.connect();
    expect([one.isConnected, two.isConnected]).toEqual([true, true]);
    const native = one.native;
    await host.close();
    expect([one.isConnected, two.isConnected]).toEqual([false, false]);
    expect(native.isClosed).toBe(true);
  });

  it('[3.3.2] a setup left without attach() and its options stops the bootstrap', async () => {
    FakeStore.create('lost');
    await expect(new VectorHost().connect()).rejects.toThrow(DeveloperError);
  });

  it('[3.3.3] a store that cannot open stops the bootstrap with a mapped error', async () => {
    const db = FakeStore.create('broken').configure({}).attach();
    db.failOpen = fakeLibraryError('other', 'refused');
    const error = await errorOf(new VectorHost().connect());
    expect(error).toBeInstanceOf(VectorDatabaseError);
    expect((error as VectorDatabaseError).params).toMatchObject({
      store: 'broken',
      op: 'connect',
    });
  });

  it('[3.3.4] a client that opens after the timeout of connect is closed when it arrives', async () => {
    const db = FakeStore.create('late').configure({ timeoutMs: 10 }).attach();
    let release = (): void => undefined;
    db.openGate = new Promise((resolve) => {
      release = resolve;
    });
    await expect(db.connect()).rejects.toThrow(VectorUnavailableError);
    release();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(db.opened).toHaveLength(1);
    expect(db.opened[0]?.isClosed).toBe(true);
    expect(db.isConnected).toBe(false);
  });
});

describe('[3.4] calls and errors', () => {
  it('[3.4.1] creates a missing collection, and does nothing for a known one', async () => {
    const store = await opened();
    await store.createCollection('items', { dimension: 2 });
    await store.createCollection('others', { dimension: 2, metric: 'dot' });
    expect(store.native.calls).toEqual(['exists items', 'exists others', 'make others']);
  });

  it('[3.4.2] drops a known collection, and does nothing for a missing one', async () => {
    const store = await opened();
    await store.dropCollection('items');
    await store.dropCollection('others');
    expect(store.native.calls).toEqual(['exists items', 'remove items', 'exists others']);
  });

  it('[3.4.3] runs nothing before connect', async () => {
    const store = FakeStore.create().configure({}).attach();
    await expect(store.count('items')).rejects.toThrow(VectorUnavailableError);
    await expect(store.hasCollection('items')).rejects.toThrow(VectorUnavailableError);
    expect(codeOf(() => store.native)).toBe('leyyo.vector.not-open');
  });

  it('[3.4.4] maps the errors of the library, the original as the cause', async () => {
    const store = await opened();
    const original = fakeLibraryError('quota', 'too many requests');
    store.native.next = original;
    const error = await errorOf(store.count('items'));
    expect(error).toBeInstanceOf(VectorQuotaError);
    expect((error as VectorQuotaError).params).toMatchObject({ store: 'main', op: 'count' });
    expect((error as VectorQuotaError).$causes).toContain(original);
  });

  it('[3.4.5] an unknown error is VectorDatabaseError; an error of the platform stays', () => {
    const store = FakeStore.create().configure({}).attach();
    expect(store.mapError(fakeLibraryError('other'))).toBeInstanceOf(VectorDatabaseError);
    const own = new VectorQueryError({ store: 'x', op: 'y' });
    expect(store.mapError(own)).toBe(own);
    const developer = new DeveloperError('x.y', 'z');
    expect(store.mapError(developer)).toBe(developer);
  });

  it('[3.4.6] a call longer than timeoutMs is VectorTimeoutError', async () => {
    const store = FakeStore.create('slow').configure({ timeoutMs: 20 }).attach();
    await store.connect();
    store.native.hold = new Promise(() => undefined);
    const error = await errorOf(store.count('items'));
    expect(error).toBeInstanceOf(VectorTimeoutError);
    expect((error as VectorTimeoutError).params).toMatchObject({
      op: 'count',
      timeoutMs: 20,
      $status: 504,
    });
    store.native.hold = undefined;
    expect(await store.count('items')).toBe(0);
  });
});

describe('[3.5] records and queries', () => {
  it('[3.5.1] get gives the records in the order of the ids, once each', async () => {
    const store = await opened();
    await store.upsert('items', [
      { id: 'a', vector: [1, 0] },
      { id: 'b', vector: [0, 1], metadata: { lang: 'en' } },
    ]);
    const records = await store.get('items', ['b', 'x', 'a', 'b']);
    expect(records.map((r) => r.id)).toEqual(['b', 'a']);
    expect(store.native.calls).toContain('fetch b,x,a');
  });

  it('[3.5.2] calls nothing for no records or ids', async () => {
    const store = await opened();
    await store.upsert('items', []);
    expect(await store.get('items', [])).toEqual([]);
    await store.delete('items', []);
    expect(store.native.calls).toEqual([]);
    await store.delete('items', ['a', 'a', 'b']);
    expect(store.native.calls).toEqual(['delete a,b']);
  });

  it('[3.5.3] query sorts the matches by distance and keeps the limit', async () => {
    const store = await opened();
    await store.upsert(
      'items',
      ['a', 'b', 'c', 'd'].map((id) => ({ id, vector: [1, 0] })),
    );
    const matches = await store.query('items', { vector: [1, 0], limit: 3 });
    expect(matches.map((m) => m.distance)).toEqual([0, 1, 2]);
  });

  it('[3.5.4] a store without filters refuses them', async () => {
    const store = FakeStore.create().configure({ hasFilter: false }).attach();
    await store.connect();
    const filter = [{ name: 'lang', op: 'eq', values: ['en'] }] as const;
    expect(await keyOf(store.query('items', { vector: [1], limit: 1, filter }))).toBe(
      'leyyo.vector.no-filter',
    );
    expect(await store.query('items', { vector: [1], limit: 1 })).toEqual([]);
  });
});

describe('[3.6] checks of the arguments', () => {
  it('[3.6.1] a collection name is snake_case, 3 to 45 characters', async () => {
    const store = await opened();
    for (const name of ['ab', 'Items', 'my-items', '1items', 'x'.repeat(46)]) {
      expect(await keyOf(store.count(name)), name).toBe('leyyo.vector.invalid-collection');
    }
    expect(await store.count('my_items_2')).toBe(0);
  });

  it('[3.6.2] a spec has a positive dimension, a known metric and named, typed fields', async () => {
    const store = await opened();
    const create = (spec: object): Promise<string | undefined> =>
      keyOf(store.createCollection('others', spec as never));
    expect(await create({ dimension: 0 })).toBe('leyyo.vector.invalid-spec');
    expect(await create({ dimension: 1.5 })).toBe('leyyo.vector.invalid-spec');
    expect(await create({ dimension: 2, metric: 'manhattan' })).toBe('leyyo.vector.invalid-spec');
    expect(await create({ dimension: 2, fields: { _id: 'string' } })).toBe(
      'leyyo.vector.invalid-spec',
    );
    expect(await create({ dimension: 2, fields: { year: 'date' } })).toBe(
      'leyyo.vector.invalid-spec',
    );
    expect(store.native.calls).toEqual([]);
  });

  it('[3.6.3] a record has an id, a vector of finite numbers and scalar metadata', async () => {
    const store = await opened();
    const upsert = (record: object): Promise<string | undefined> =>
      keyOf(store.upsert('items', [record as never]));
    expect(await upsert({ id: '', vector: [1] })).toBe('leyyo.vector.invalid-record');
    expect(await upsert({ id: 'x'.repeat(201), vector: [1] })).toBe('leyyo.vector.invalid-record');
    expect(await upsert({ id: 'a', vector: [] })).toBe('leyyo.vector.invalid-record');
    expect(await upsert({ id: 'a', vector: [1, NaN] })).toBe('leyyo.vector.invalid-record');
    expect(await upsert({ id: 'a', vector: [1], metadata: { 'a-b': 1 } })).toBe(
      'leyyo.vector.invalid-record',
    );
    expect(await upsert({ id: 'a', vector: [1], metadata: { tags: ['x'] } })).toBe(
      'leyyo.vector.invalid-record',
    );
    expect(
      await keyOf(
        store.upsert('items', [
          { id: 'a', vector: [1] },
          { id: 'a', vector: [2] },
        ]),
      ),
    ).toBe('leyyo.vector.invalid-record');
    expect(await keyOf(store.get('items', ['']))).toBe('leyyo.vector.invalid-id');
    expect(await keyOf(store.delete('items', ['']))).toBe('leyyo.vector.invalid-id');
    expect(store.native.calls).toEqual([]);
  });

  it('[3.6.4] a query has a vector, a limit from 1 to 1000 and well-formed conditions', async () => {
    const store = await opened();
    const query = (q: object): Promise<string | undefined> =>
      keyOf(store.query('items', { vector: [1], limit: 1, ...q }));
    expect(await query({ vector: [] })).toBe('leyyo.vector.invalid-query');
    expect(await query({ limit: 0 })).toBe('leyyo.vector.invalid-query');
    expect(await query({ limit: 1001 })).toBe('leyyo.vector.invalid-query');
    const condition = (c: object): Promise<string | undefined> => query({ filter: [c] });
    expect(await condition({ name: 'a-b', op: 'eq', values: [1] })).toBe(
      'leyyo.vector.invalid-query',
    );
    expect(await condition({ name: 'a', op: 'like', values: ['x'] })).toBe(
      'leyyo.vector.invalid-query',
    );
    expect(await condition({ name: 'a', op: 'eq', values: [1, 2] })).toBe(
      'leyyo.vector.invalid-query',
    );
    expect(await condition({ name: 'a', op: 'in', values: [] })).toBe('leyyo.vector.invalid-query');
    expect(await condition({ name: 'a', op: 'in', values: [null] })).toBe(
      'leyyo.vector.invalid-query',
    );
    expect(await condition({ name: 'a', op: 'gt', values: ['x'] })).toBe(
      'leyyo.vector.invalid-query',
    );
    expect(store.native.calls).toEqual([]);
  });
});

describe('[3.7] injection', () => {
  it('[3.7.1] injects a store by its name and by its class', () => {
    @Injectable()
    class SearchService {
      @InjectVector() accessor main!: VectorBase;
      @InjectVector('docs') accessor docs!: VectorBase;
      @InjectVector(FakeStore, 'docs') accessor typed!: FakeStore;
      @InjectVector(OtherStore, 'docs') accessor wrong!: OtherStore;
    }
    const service = new SearchService();
    const main = FakeStore.create().configure({}).attach();
    const docs = FakeStore.create('docs').configure({}).attach();
    expect(service.main).toBe(main);
    expect(service.docs).toBe(docs);
    expect(service.typed).toBe(docs);
    expect(codeOf(() => service.wrong)).toBe('leyyo.vector.wrong-class');
  });
});

describe('[3.8] metrics', () => {
  it('[3.8.1] a store refuses a metric it does not have', async () => {
    const store = FakeStore.create()
      .configure({ metrics: ['cosine', 'euclidean'] })
      .attach();
    await store.connect();
    expect(await keyOf(store.createCollection('others', { dimension: 2, metric: 'dot' }))).toBe(
      'leyyo.vector.unsupported-metric',
    );
    await store.createCollection('others', { dimension: 2, metric: 'euclidean' });
    expect(store.native.calls).toEqual(['exists others', 'make others']);
  });
});
