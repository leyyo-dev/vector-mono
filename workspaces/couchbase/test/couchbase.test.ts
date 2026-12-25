import { afterAll, afterEach, beforeAll, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { documents } from '@leyyo/document';
import { DocumentCouchbase, type DocumentCouchbaseOptions } from '@leyyo/document-couchbase';
import { couchbase } from '@leyyo/document-couchbase/sdk';
import { VectorQueryError, VectorQuotaError, VectorUnavailableError, vectors } from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector-testing';
import { VECTOR_COUCHBASE_CONFIG, VectorCouchbase } from '@leyyo/vector-couchbase';
import { vitestKit } from '@leyyo/test/vitest';

// Runs against Couchbase 8 when VECTOR_COUCHBASE_URL (or DOCUMENT_COUCHBASE_URL) is set, with
// the username and bucket of the same keys and VECTOR_COUCHBASE_PASSWORD; skipped otherwise.

/** A key of the tests: `VECTOR_COUCHBASE_*`, else `DOCUMENT_COUCHBASE_*`, as the config falls back. */
const ownEnv = testTool.envOf('VECTOR_COUCHBASE');
const sharedEnv = testTool.envOf('DOCUMENT_COUCHBASE');
const key = (field: string): string | undefined => ownEnv[field] ?? sharedEnv[field];

const url = key('url');

/** The server of the tests; the password only from `VECTOR_COUCHBASE_PASSWORD`, like a secret. */
const server: DocumentCouchbaseOptions | undefined =
  url === undefined
    ? undefined
    : {
        url,
        username: key('username') ?? 'Administrator',
        password: ownEnv['password'],
        bucket: key('bucket') ?? 'leyyo_test',
      };

/** A cluster nobody listens on. */
const NOWHERE: DocumentCouchbaseOptions = {
  url: 'couchbase://127.0.0.1:1',
  username: 'x',
  password: 'x',
  bucket: 'x',
};

describe.skipIf(server === undefined)('the shared suite on Couchbase', () => {
  vitestKit.useRealRun({
    package: '@leyyo/vector-couchbase',
    target: 'Couchbase Server 8.0.3 (couchbase/server:8.0.3)',
    kind: 'container',
  });
  // The vector stores share this attached store (dsr.5.5); attached when the suite runs, so a
  // skipped suite leaves the pool empty.
  let store: DocumentCouchbase | undefined;
  beforeAll(() => {
    store = DocumentCouchbase.create('vector-suite')
      .configure(server ?? NOWHERE)
      .attach();
  });

  // Registered before the suite's own afterAll, so it runs after it: the suite drops first.
  afterAll(async () => {
    await store?.close();
  });

  vectorSuite(2, {
    attach: (name) =>
      VectorCouchbase.create(name)
        .configure(server ?? NOWHERE)
        .attach(),
  });

  test('[vector-t272] a collection of the application is never taken over or dropped; a create that broke off is finished', async () => {
    const vector = VectorCouchbase.create('foreign')
      .configure(server ?? NOWHERE)
      .attach();
    await vector.connect();
    const { bucket, scope } = vector.native;
    const name = `leyyo_orders_${String(process.pid)}`;
    const names = async (): Promise<string[]> =>
      (await bucket.collections().getAllScopes())
        .filter((s) => s.name === scope.name)
        .flatMap((s) => s.collections.map((c) => c.name));
    await bucket.collections().createCollection(name, scope.name);
    try {
      await vi.waitFor(async () => {
        assert.ok((await names()).includes(name));
      }, 10_000);
      await assert.rejects(
        vector.createCollection(name, { dimension: 2 }),
        (e: unknown) => e instanceof VectorQueryError && e.params['reason'] === 'not-a-collection',
      );
      await vector.dropCollection(name);
      assert.ok((await names()).includes(name));
      // What a create that broke off leaves: the entry, marked, and maybe the collection.
      const list = scope.collection('leyyo_vector_collections');
      await list.upsert(name, { dimension: 2, metric: 'cosine', isMaking: true });
      assert.equal(await vector.hasCollection(name), false);
      await vector.createCollection(name, { dimension: 2 });
      assert.equal(await vector.hasCollection(name), true);
      await vector.dropCollection(name);
      assert.ok(!(await names()).includes(name));
    } finally {
      if ((await names()).includes(name)) {
        await bucket.collections().dropCollection(name, scope.name);
      }
      await vector.close();
    }
  }, 60_000);
});

describe('Couchbase', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vectors.$testReset();
    documents.$testReset();
    config.$testReset();
    vi.unstubAllEnvs();
  });

  test('[vector-t104] shares an attached store with the same parameters, else opens its own', async () => {
    const root = DocumentCouchbase.create('app').configure(NOWHERE).attach();
    const opened = vi.spyOn(root, 'connect').mockResolvedValue();
    const shared = VectorCouchbase.create('shared').configure(NOWHERE).attach();
    // Shared: the root is opened (the stub leaves it closed, so its cluster is not there yet).
    await assert.rejects(shared.connect(), testMatch.error({ code: 'leyyo.document.not-open' }));
    assert.equal(opened.mock.calls.length, 1);
    // Another bucket: a store of its own, opened with the SDK's options of .native(...).
    const own = vi.spyOn(DocumentCouchbase.prototype, 'connect').mockResolvedValue();
    const other = VectorCouchbase.create('other')
      .configure({ ...NOWHERE, bucket: 'y' })
      .native({ timeouts: { connectTimeout: 500 } })
      .attach();
    await assert.rejects(other.connect(), testMatch.error({ code: 'leyyo.document.not-open' }));
    assert.equal(own.mock.calls.length, 1);
    const ownStore = own.mock.contexts[0] as DocumentCouchbase;
    assert.notEqual(ownStore, root);
    testMatch.same(ownStore.$leyyo.library, { timeouts: { connectTimeout: 500 } });
    assert.equal(opened.mock.calls.length, 1);
  });

  test('[vector-t105] several matching stores stop connect with a developer error', async () => {
    DocumentCouchbase.create('one').configure(NOWHERE).attach();
    DocumentCouchbase.create('two').configure(NOWHERE).attach();
    const store = VectorCouchbase.create().configure(NOWHERE).attach();
    await assert.rejects(
      store.connect(),
      testMatch.error({ code: 'leyyo.vector.ambiguous-share' }),
    );
  });

  test('[vector-t106] the config falls back to DOCUMENT_COUCHBASE_*, except the secret password', () => {
    vi.stubEnv('DOCUMENT_COUCHBASE_URL', 'couchbase://db');
    vi.stubEnv('DOCUMENT_COUCHBASE_USERNAME', 'app');
    vi.stubEnv('DOCUMENT_COUCHBASE_PASSWORD', 'not-read');
    vi.stubEnv('DOCUMENT_COUCHBASE_BUCKET', 'app');
    vi.stubEnv('VECTOR_COUCHBASE_BUCKET', 'vectors');
    vi.stubEnv('VECTOR_COUCHBASE_TIMEOUT_MS', '2000');
    for (const field of ['URL', 'USERNAME', 'PASSWORD', 'SCOPE']) {
      vi.stubEnv(`VECTOR_COUCHBASE_${field}`, undefined);
    }
    const store = VectorCouchbase.create().configure(VECTOR_COUCHBASE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    const options = store.$leyyo.options();
    testMatch.like(options, {
      url: 'couchbase://db',
      username: 'app',
      bucket: 'vectors',
      scope: '_default',
      timeoutMs: 2000,
    });
    assert.equal(options.password, undefined);
  });
});

describe('errors', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  test('[vector-t107] a busy server (tmpfail) is VectorQuotaError and never marks the store down; a closed cluster is', () => {
    const store = VectorCouchbase.create('errors')
      .configure({ url: 'couchbase://127.0.0.1:1', username: 'x', bucket: 'x' })
      .attach();
    assert.ok(store.mapError(new couchbase.TemporaryFailureError()) instanceof VectorQuotaError);
    assert.ok(store.mapError(new couchbase.ClusterClosedError()) instanceof VectorUnavailableError);
  });
});
