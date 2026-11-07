import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { documents } from '@leyyo/document';
import { MongoStore } from '@leyyo/document-mongodb';
import { VectorUnavailableError, vectors } from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector/testing';
import { MongoVectorStore } from '@leyyo/vector-mongo';

// Runs against a MongoDB with vector search (Atlas, `mongodb/mongodb-atlas-local`) when
// MONGO_VECTOR_URL is set (mongodb://host:27017/database?directConnection=true); skipped otherwise.
const url = process.env['MONGO_VECTOR_URL'];

/** The store's options from a connection URL. */
function storeOf(value: string): { url: string; database: string } {
  const parsed = new URL(value);
  return {
    url: `${parsed.protocol}//${parsed.host}/${parsed.search}`,
    database: parsed.pathname.slice(1),
  };
}

describe.skipIf(url === undefined)('[2] the shared suite on MongoDB', () => {
  const store = MongoStore.create('vector-suite')
    .mongo(storeOf(url ?? 'mongodb://127.0.0.1:1/x'))
    .attach();

  // Registered before the suite's own afterAll, so it runs after it: the suite drops first.
  afterAll(async () => {
    await store.close();
  });

  vectorSuite(2, {
    attach: (name) => MongoVectorStore.create(name).store(store).attach(),
    settleMs: 20_000,
  });
});

describe('[3.1] MongoDB', () => {
  afterEach(() => {
    vectors.$testReset();
    documents.$testReset();
  });

  it('[3.1.1] a server that cannot be reached stops connect', async () => {
    const store = MongoStore.create()
      .mongo({ url: 'mongodb://127.0.0.1:1', database: 'x', serverSelectionTimeoutMS: 500 })
      .attach();
    const db = MongoVectorStore.create().store(store).attach();
    await expect(db.connect()).rejects.toThrow(VectorUnavailableError);
  });

  it('[3.1.2] a missing store stops connect with a developer error', async () => {
    const db = MongoVectorStore.create().store('missing').attach();
    await expect(db.connect()).rejects.toMatchObject({ code: 'leyyo.document.not-found' });
  });
});
