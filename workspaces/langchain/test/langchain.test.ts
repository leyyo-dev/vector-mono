import { afterEach, beforeEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testMatch } from '@leyyo/core/testing';
import { Document } from '@langchain/core/documents';
import { Embeddings } from '@langchain/core/embeddings';
import { VectorMemory, vectors } from '@leyyo/vector';
import { LangChainVectorStore } from '@leyyo/vector-langchain';

/** Embeds a text by the counts of the letters a, b and c in it. */
class LetterEmbeddings extends Embeddings {
  constructor() {
    super({});
  }

  embedDocuments(texts: string[]): Promise<number[][]> {
    return Promise.all(texts.map((t) => this.embedQuery(t)));
  }

  embedQuery(text: string): Promise<number[]> {
    return Promise.resolve(['a', 'b', 'c'].map((l) => text.split(l).length - 1));
  }
}

describe('LangChain', () => {
  beforeEach(async () => {
    const store = VectorMemory.create('docs').configure({}).attach();
    await store.connect();
    await store.createCollection('articles', { dimension: 3, fields: { lang: 'string' } });
  });

  afterEach(async () => {
    await vectors.get('docs').close();
    vectors.$testReset();
  });

  test('[vector-t130] adds texts and finds the closest documents with their distances', async () => {
    const store = await LangChainVectorStore.fromTexts(
      ['aaa', 'bbb', 'aab'],
      [{ lang: 'en' }, { lang: 'tr' }, { lang: 'en', loc: { line: 1 } }],
      new LetterEmbeddings(),
      { store: 'docs', collection: 'articles' },
    );
    const found = await store.similaritySearchWithScore('aaaa', 2);
    testMatch.same(
      found.map(([d]) => d.pageContent),
      ['aaa', 'aab'],
    );
    assert.ok(Math.abs((found[0]?.[1] ?? NaN) - 0) < 10 ** -5 / 2);
    testMatch.same(found[1]?.[0].metadata, { lang: 'en' });
  });

  test('[vector-t131] takes a filter, keeps given ids and deletes by id', async () => {
    const store = new LangChainVectorStore(new LetterEmbeddings(), {
      store: vectors.get('docs'),
      collection: 'articles',
      textKey: 'body',
    });
    const ids = await store.addDocuments(
      [
        new Document({ pageContent: 'abc', metadata: { lang: 'en' } }),
        new Document({ id: 'own', pageContent: 'abb', metadata: { lang: 'tr' } }),
      ],
      { ids: ['first'] },
    );
    testMatch.same(ids, ['first', 'own']);
    const filtered = await store.similaritySearch('abc', 5, [
      { name: 'lang', op: 'eq', values: ['tr'] },
    ]);
    testMatch.same(
      filtered.map((d) => d.id),
      ['own'],
    );
    await store.delete({ ids: ['own'] });
    assert.equal(await vectors.get('docs').count('articles'), 1);
    const retriever = store.asRetriever(1);
    testMatch.same(
      (await retriever.invoke('abc')).map((d) => d.pageContent),
      ['abc'],
    );
  });

  test('[vector-t132] uses the store named main when none is given', async () => {
    const main = VectorMemory.create().configure({}).attach();
    await main.connect();
    await main.createCollection('articles', { dimension: 3 });
    const store = new LangChainVectorStore(new LetterEmbeddings(), { collection: 'articles' });
    await store.addDocuments([new Document({ pageContent: 'abc' })]);
    assert.equal(store.store, main);
    assert.equal(await main.count('articles'), 1);
    await main.close();
  });
});
