import { afterAll, afterEach, beforeAll, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { documents } from '@leyyo/document';
import { DocumentMongodb, type DocumentMongodbOptions } from '@leyyo/document-mongodb';
import { VectorQueryError, VectorUnavailableError, vectors } from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector-testing';
import { VECTOR_MONGO_CONFIG, VectorMongo } from '@leyyo/vector-mongo';
import { vitestKit } from '@leyyo/test/vitest';

// Runs against a MongoDB with vector search (Atlas, `mongodb/mongodb-atlas-local`) when
// VECTOR_MONGO_URL is set (mongodb://host:27017/?directConnection=true, with VECTOR_MONGO_DATABASE
// or DOCUMENT_MONGODB_DATABASE); skipped otherwise.
const env = testTool.envOf('VECTOR_MONGO');
const url = env['url'];
const IS_LOCAL = /localhost|127\.0\.0\.1/.test(url ?? '');

/** The server of the tests; the URL is a secret of the config, so it has no fallback. */
const server: DocumentMongodbOptions = {
  url: url ?? 'mongodb://127.0.0.1:1',
  database: env['database'] ?? testTool.envOf('DOCUMENT_MONGODB')['database'] ?? 'leyyo_test',
};

/** A server nobody listens on. */
const NOWHERE: DocumentMongodbOptions = { url: 'mongodb://127.0.0.1:1', database: 'x' };

describe.skipIf(url === undefined)('the shared suite on MongoDB', () => {
  vitestKit.useRealRun({
    package: '@leyyo/vector-mongo',
    target: IS_LOCAL
      ? 'MongoDB Atlas Local 8.0 (mongodb/mongodb-atlas-local:8.0)'
      : 'MongoDB Atlas',
    kind: IS_LOCAL ? 'emulator' : 'account',
  });
  // The vector stores share this attached store (dsr.5.5); attached when the suite runs, so a
  // skipped suite leaves the pool empty.
  let store: DocumentMongodb | undefined;
  beforeAll(() => {
    store = DocumentMongodb.create('vector-suite').configure(server).attach();
  });

  // Registered before the suite's own afterAll, so it runs after it: the suite drops first.
  afterAll(async () => {
    await store?.close();
  });

  vectorSuite(2, {
    attach: (name) => VectorMongo.create(name).configure(server).attach(),
    settleMs: 20_000,
  });

  test('[vector-t270] a collection of the application is no vector collection: never taken over or dropped', async () => {
    const vector = VectorMongo.create('foreign').configure(server).attach();
    await vector.connect();
    const name = `leyyo_orders_${String(process.pid)}`;
    const orders = vector.native.collection<{ _id: string }>(name);
    await orders.insertOne({ _id: 'o1' });
    try {
      assert.equal(await vector.hasCollection(name), false);
      await vector.dropCollection(name);
      await assert.rejects(
        vector.createCollection(name, { dimension: 2 }),
        (e: unknown) => e instanceof VectorQueryError && e.params['reason'] === 'not-a-collection',
      );
      assert.equal(await orders.countDocuments(), 1);
    } finally {
      await orders.drop();
      await vector.close();
    }
  });

  test('[vector-t271] a create that broke off before its index is finished by the next one', async () => {
    const vector = VectorMongo.create('half').configure(server).attach();
    await vector.connect();
    const name = `leyyo_half_${String(process.pid)}`;
    await vector.native.createCollection(name);
    try {
      assert.equal(await vector.hasCollection(name), false);
      await vector.createCollection(name, { dimension: 2 });
      assert.equal(await vector.hasCollection(name), true);
      await vector.upsert(name, [{ id: 'a', vector: [1, 0] }]);
      assert.equal(await vector.count(name), 1);
    } finally {
      await vector.dropCollection(name);
      await vector.close();
    }
  }, 60_000);
});

describe('MongoDB', () => {
  afterEach(() => {
    vectors.$testReset();
    documents.$testReset();
    config.$testReset();
    vi.unstubAllEnvs();
  });

  test('[vector-t144] a server that cannot be reached stops connect', async () => {
    const db = VectorMongo.create()
      .configure(NOWHERE)
      .native({ serverSelectionTimeoutMS: 500 })
      .attach();
    await assert.rejects(db.connect(), VectorUnavailableError);
    assert.equal(db.isConnected, false);
    assert.equal(db.store, undefined);
  });

  test('[vector-t145] shares an attached store with the same parameters', async () => {
    const root = DocumentMongodb.create('app').configure(NOWHERE).attach();
    const opened = vi.spyOn(root, 'connect').mockResolvedValue();
    const shared = VectorMongo.create('shared')
      .configure({ ...NOWHERE, indexWaitMs: 1000 })
      .attach();
    // Shared: the root is opened (the stub leaves it closed, so its client is not there yet).
    await assert.rejects(shared.connect(), testMatch.error({ code: 'leyyo.document.not-open' }));
    assert.equal(opened.mock.calls.length, 1);
  });

  test('[vector-t225] an eager root store is still shared: when it opens is no connection parameter', async () => {
    const root = DocumentMongodb.create('app')
      .configure({ ...NOWHERE, eager: true })
      .attach();
    const opened = vi.spyOn(root, 'connect').mockResolvedValue();
    const own = vi.spyOn(DocumentMongodb.prototype, 'connect');
    const shared = VectorMongo.create('shared').configure(NOWHERE).attach();
    // Shared: the root is opened (the stub leaves it closed, so its client is not there yet).
    await assert.rejects(shared.connect(), testMatch.error({ code: 'leyyo.document.not-open' }));
    assert.equal(opened.mock.calls.length, 1);
    assert.equal(own.mock.calls.length, 0);
  });

  test('[vector-t146] several matching stores stop connect with a developer error', async () => {
    DocumentMongodb.create('one').configure(NOWHERE).attach();
    DocumentMongodb.create('two').configure(NOWHERE).attach();
    const db = VectorMongo.create().configure(NOWHERE).attach();
    await assert.rejects(db.connect(), testMatch.error({ code: 'leyyo.vector.ambiguous-share' }));
  });

  test('[vector-t147] the config falls back to DOCUMENT_MONGODB_*, except the secret URL', () => {
    vi.stubEnv('DOCUMENT_MONGODB_URL', 'mongodb://not-read');
    vi.stubEnv('DOCUMENT_MONGODB_DATABASE', 'app');
    vi.stubEnv('VECTOR_MONGO_URL', 'mongodb://vectors:27017');
    vi.stubEnv('VECTOR_MONGO_DATABASE', undefined);
    vi.stubEnv('VECTOR_MONGO_INDEX_WAIT_MS', '5000');
    vi.stubEnv('VECTOR_MONGO_TIMEOUT_MS', '2000');
    const db = VectorMongo.create().configure(VECTOR_MONGO_CONFIG).attach();
    config.load({ sources: [envSource()] });
    testMatch.like(db.$leyyo.options(), {
      url: 'mongodb://vectors:27017',
      database: 'app',
      indexWaitMs: 5000,
      timeoutMs: 2000,
    });
  });
});

describe('server limits', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  /** A fake database with one collection of a known index: it records the options of each call. */
  const dbOf = () => {
    const options: Record<string, unknown> = {};
    const cursor = (value: unknown[]) => ({ toArray: () => Promise.resolve(value) });
    const collection = {
      listSearchIndexes: () =>
        cursor([
          {
            latestDefinition: {
              fields: [
                { type: 'vector', path: 'embedding', numDimensions: 2, similarity: 'cosine' },
              ],
            },
          },
        ]),
      find: (_filter: unknown, given: unknown) => {
        options['find'] = given;
        return cursor([]);
      },
      aggregate: (_pipeline: unknown, given: unknown) => {
        options['aggregate'] = given;
        return cursor([]);
      },
      countDocuments: (_filter: unknown, given: unknown) => {
        options['count'] = given;
        return Promise.resolve(0);
      },
      deleteMany: (_filter: unknown, given: unknown) => {
        options['delete'] = given;
        return Promise.resolve({});
      },
      bulkWrite: (_operations: unknown, given: unknown) => {
        options['upsert'] = given;
        return Promise.resolve({});
      },
    };
    const db = {
      listCollections: () => cursor([{ name: 'docs' }]),
      collection: () => collection,
    };
    return { db, options };
  };

  /** The protected members of a store the test calls with a fake database. */
  interface Internals {
    fetchRecords(n: unknown, c: string, ids: string[]): Promise<unknown>;
    countRecords(n: unknown, c: string): Promise<unknown>;
    deleteRecords(n: unknown, c: string, ids: string[]): Promise<unknown>;
    upsertRecords(n: unknown, c: string, records: unknown[]): Promise<unknown>;
    searchRecords(n: unknown, c: string, search: unknown): Promise<unknown>;
  }

  /** Every read and write of the store, on a fake database. */
  const callsOf = (store: VectorMongo, db: unknown): Promise<unknown>[] => {
    const s = store as unknown as Internals;
    return [
      s.fetchRecords(db, 'docs', ['a']),
      s.countRecords(db, 'docs'),
      s.deleteRecords(db, 'docs', ['a']),
      s.upsertRecords(db, 'docs', [{ id: 'a', vector: [1, 0] }]),
      s.searchRecords(db, 'docs', { vector: [1, 0], limit: 3, filter: [], includeVectors: false }),
    ];
  };

  test('[vector-t148] every read and write carries timeoutMs as maxTimeMS, so the server stops it; 0 sends none', async () => {
    const store = VectorMongo.create('limits')
      .configure({ ...NOWHERE, timeoutMs: 1500 })
      .attach();
    const { db, options } = dbOf();
    await Promise.all(callsOf(store, db));
    for (const key of ['find', 'aggregate', 'count', 'delete', 'upsert']) {
      testMatch.like(options[key], { maxTimeMS: 1500 }, key);
    }
    const off = VectorMongo.create('no-limit')
      .configure({ ...NOWHERE, timeoutMs: 0 })
      .attach();
    const other = dbOf();
    await Promise.all(callsOf(off, other.db));
    for (const key of ['find', 'aggregate', 'count', 'delete']) {
      assert.equal((other.options[key] as { maxTimeMS?: number }).maxTimeMS, undefined, key);
    }
  });

  test('[vector-t246] a marker is read by its _id from leyyo_vector_markers, never through a search', async () => {
    const store = VectorMongo.create('markers').configure(NOWHERE).attach();
    const collections: string[] = [];
    const calls: string[] = [];
    const db = {
      collection: (name: string) => {
        collections.push(name);
        return {
          findOne: (filter: unknown) => {
            calls.push(`findOne ${JSON.stringify(filter)}`);
            return Promise.resolve({ _id: 'lease', value: 'pod-a' });
          },
          aggregate: () => {
            calls.push('aggregate');
            return { toArray: () => Promise.resolve([]) };
          },
        };
      },
    };
    const internals = store as unknown as {
      readMarker(n: unknown, key: string): Promise<string | undefined>;
    };
    assert.equal(await internals.readMarker(db, 'lease'), 'pod-a');
    testMatch.same(collections, ['leyyo_vector_markers']);
    testMatch.same(calls, ['findOne {"_id":"lease"}']);
  });
});
