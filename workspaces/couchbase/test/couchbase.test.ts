import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { documents } from '@leyyo/document';
import { CouchbaseStore } from '@leyyo/document-couchbase';
import { vectors } from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector/testing';
import { CouchbaseVectorStore } from '@leyyo/vector-couchbase';

// Runs against Couchbase 8 when COUCHBASE_VECTOR_URL is set
// (couchbase://user:password@host/bucket, the scope `_default`); skipped otherwise.
const url = process.env['COUCHBASE_VECTOR_URL'];

/** The store's options from a connection URL. */
function storeOf(value: string): {
  url: string;
  username: string;
  password: string;
  bucket: string;
} {
  const parsed = new URL(value);
  return {
    url: `${parsed.protocol}//${parsed.host}`,
    username: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    bucket: parsed.pathname.slice(1),
  };
}

describe.skipIf(url === undefined)('[2] the shared suite on Couchbase', () => {
  const store = CouchbaseStore.create('vector-suite')
    .couchbase(storeOf(url ?? 'couchbase://x:x@127.0.0.1/x'))
    .attach();

  // Registered before the suite's own afterAll, so it runs after it: the suite drops first.
  afterAll(async () => {
    await store.close();
  });

  vectorSuite(2, {
    attach: (name) => CouchbaseVectorStore.create(name).store(store).attach(),
  });
});

describe('[3.1] Couchbase', () => {
  afterEach(() => {
    vectors.$testReset();
    documents.$testReset();
  });

  it('[3.1.1] a missing store stops connect with a developer error', async () => {
    const store = CouchbaseVectorStore.create().store('missing').attach();
    await expect(store.connect()).rejects.toMatchObject({ code: 'leyyo.document.not-found' });
  });
});
