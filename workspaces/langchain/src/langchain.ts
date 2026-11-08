import { randomUUID } from 'node:crypto';
import { Document, type DocumentInterface } from '@langchain/core/documents';
import type { EmbeddingsInterface } from '@langchain/core/embeddings';
import { VectorStore as BaseVectorStore } from '@langchain/core/vectorstores';
import {
  VECTOR_DEFAULT_NAME,
  vectors,
  type VectorFilter,
  type VectorMetadata,
  type VectorRecord,
  type VectorBase,
} from '@leyyo/vector';

/** The options of a LangChain vector store. */
export interface LangChainVectorOptions {
  /** The Leyyo vector store, by its name in the pool (`vectors`) or itself; `main` when missing. */
  readonly store?: string | VectorBase;
  /** The collection of the documents; it must exist. */
  readonly collection: string;
  /** The metadata field that keeps the text of a document; `text` when missing. */
  readonly textKey?: string;
}

const FIELD = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

/**
 * A LangChain vector store over a collection of a Leyyo vector store, so retrievers and chains of
 * LangChain run on any driver: `new LangChainVectorStore(embeddings, { store: 'docs', collection:
 * 'articles' })`. A document is a record: its id (or a new UUID), its embedding, its metadata and
 * its text in the field `textKey`. Metadata that is not a text, a finite number or a boolean, or
 * whose name is not a letter followed by letters, digits or `_`, is left out. A filter is a
 * `VectorFilter`; the score of a match is its distance, lower is closer.
 */
export class LangChainVectorStore extends BaseVectorStore {
  declare FilterType: VectorFilter;
  private readonly _store: string | VectorBase;
  private readonly _collection: string;
  private readonly _textKey: string;

  /** Takes the embeddings that turn texts into vectors and where the documents are. */
  constructor(embeddings: EmbeddingsInterface, options: LangChainVectorOptions) {
    super(embeddings, options);
    this._store = options.store ?? VECTOR_DEFAULT_NAME;
    this._collection = options.collection;
    this._textKey = options.textKey ?? 'text';
  }

  /** Creates a store and adds the texts, with their metadata. */
  static override async fromTexts(
    texts: string[],
    metadatas: object[] | object,
    embeddings: EmbeddingsInterface,
    options: LangChainVectorOptions,
  ): Promise<LangChainVectorStore> {
    const docs = texts.map(
      (text, index) =>
        new Document({
          pageContent: text,
          metadata: ((Array.isArray(metadatas) ? metadatas[index] : metadatas) ?? {}) as Record<
            string,
            unknown
          >,
        }),
    );
    return LangChainVectorStore.fromDocuments(docs, embeddings, options);
  }

  /** Creates a store and adds the documents. */
  static override async fromDocuments(
    docs: DocumentInterface[],
    embeddings: EmbeddingsInterface,
    options: LangChainVectorOptions,
  ): Promise<LangChainVectorStore> {
    const store = new LangChainVectorStore(embeddings, options);
    await store.addDocuments(docs);
    return store;
  }

  /** The type of the store, for LangChain. */
  _vectorstoreType(): string {
    return 'leyyo';
  }

  /** The Leyyo store under it. */
  get store(): VectorBase {
    return typeof this._store === 'string' ? vectors.get(this._store) : this._store;
  }

  /** Embeds the documents and writes them; the ids come from `options.ids`, the documents or new. */
  async addDocuments(
    documents: DocumentInterface[],
    options?: { ids?: string[] },
  ): Promise<string[]> {
    const embedded = await this.embeddings.embedDocuments(documents.map((d) => d.pageContent));
    return this.addVectors(embedded, documents, options);
  }

  /** Writes documents with their vectors; the ids come from `options.ids`, the documents or new. */
  async addVectors(
    vectorList: number[][],
    documents: DocumentInterface[],
    options?: { ids?: string[] },
  ): Promise<string[]> {
    const records = documents.map((doc, index): VectorRecord => {
      const id = options?.ids?.[index] ?? doc.id ?? randomUUID();
      return {
        id,
        vector: vectorList[index] ?? [],
        metadata: { ...this._metadataOf(doc.metadata), [this._textKey]: doc.pageContent },
      };
    });
    await this.store.upsert(this._collection, records);
    return records.map((r) => r.id);
  }

  /** The closest documents with their distances, lower is closer. */
  async similaritySearchVectorWithScore(
    query: number[],
    k: number,
    filter?: VectorFilter,
  ): Promise<[DocumentInterface, number][]> {
    const matches = await this.store.query(this._collection, {
      vector: query,
      limit: k,
      ...(filter === undefined ? {} : { filter }),
    });
    return matches.map((m) => {
      const { [this._textKey]: text, ...metadata } = m.metadata;
      return [
        new Document({ id: m.id, pageContent: typeof text === 'string' ? text : '', metadata }),
        m.distance,
      ];
    });
  }

  /** Deletes the documents of the ids. */
  override async delete(params?: { ids?: string[] }): Promise<void> {
    await this.store.delete(this._collection, params?.ids ?? []);
  }

  /** The metadata a record can keep. */
  private _metadataOf(metadata: Record<string, unknown>): VectorMetadata {
    return Object.fromEntries(
      Object.entries(metadata).filter(
        ([k, v]) =>
          FIELD.test(k) &&
          (typeof v === 'string' ||
            typeof v === 'boolean' ||
            (typeof v === 'number' && Number.isFinite(v))),
      ),
    ) as VectorMetadata;
  }
}
