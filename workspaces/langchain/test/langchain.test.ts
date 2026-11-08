import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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

describe('[2.1] LangChain', () => {
  beforeEach(async () => {
    const store = VectorMemory.create('docs').configure({}).attach();
    await store.connect();
    await store.createCollection('articles', { dimension: 3, fields: { lang: 'string' } });
  });

  afterEach(async () => {
    await vectors.get('docs').close();
    vectors.$testReset();
  });

  it('[2.1.1] adds texts and finds the closest documents with their distances', async () => {
    const store = await LangChainVectorStore.fromTexts(
      ['aaa', 'bbb', 'aab'],
      [{ lang: 'en' }, { lang: 'tr' }, { lang: 'en', loc: { line: 1 } }],
      new LetterEmbeddings(),
      { store: 'docs', collection: 'articles' },
    );
    const found = await store.similaritySearchWithScore('aaaa', 2);
    expect(found.map(([d]) => d.pageContent)).toEqual(['aaa', 'aab']);
    expect(found[0]?.[1]).toBeCloseTo(0, 5);
    expect(found[1]?.[0].metadata).toEqual({ lang: 'en' });
  });

  it('[2.1.2] takes a filter, keeps given ids and deletes by id', async () => {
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
    expect(ids).toEqual(['first', 'own']);
    const filtered = await store.similaritySearch('abc', 5, [
      { name: 'lang', op: 'eq', values: ['tr'] },
    ]);
    expect(filtered.map((d) => d.id)).toEqual(['own']);
    await store.delete({ ids: ['own'] });
    expect(await vectors.get('docs').count('articles')).toBe(1);
    const retriever = store.asRetriever(1);
    expect((await retriever.invoke('abc')).map((d) => d.pageContent)).toEqual(['abc']);
  });

  it('[2.1.3] uses the store named main when none is given', async () => {
    const main = VectorMemory.create().configure({}).attach();
    await main.connect();
    await main.createCollection('articles', { dimension: 3 });
    const store = new LangChainVectorStore(new LetterEmbeddings(), { collection: 'articles' });
    await store.addDocuments([new Document({ pageContent: 'abc' })]);
    expect(store.store).toBe(main);
    expect(await main.count('articles')).toBe(1);
    await main.close();
  });
});
