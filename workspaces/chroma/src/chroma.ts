import {
  ChromaClient,
  type ChromaClientArgs,
  type Collection,
  type Metadata,
  type Where,
} from 'chromadb';
import {
  VectorAuthenticationError,
  VectorQueryError,
  VectorQuotaError,
  VectorSetup,
  VectorStore,
  VectorUnavailableError,
  type VectorCollectionShape,
  type VectorCondition,
  type VectorErrorClass,
  type VectorMatch,
  type VectorMetadata,
  type VectorMetric,
  type VectorRecord,
  type VectorSearch,
  type VectorSetupOptions,
} from '@leyyo/vector';

/** Options a Chroma setup collects, by setup method. */
export interface ChromaVectorSetupOptions extends VectorSetupOptions {
  readonly chroma?: ChromaClientArgs;
}

/** The setup of `ChromaVectorStore`: `.vector(...)`, `.chroma({ host, port })`, `.attach()`. */
export class ChromaVectorSetup extends VectorSetup<ChromaVectorStore, ChromaVectorSetupOptions> {
  /** The options of Chroma's `ChromaClient`, passed through; required. */
  chroma(options: ChromaClientArgs): this {
    return this.set('chroma', options);
  }
}

/** The distance spaces of Chroma. */
type ChromaSpace = 'cosine' | 'l2' | 'ip';

const SPACES: Readonly<Record<VectorMetric, ChromaSpace>> = {
  cosine: 'cosine',
  euclidean: 'l2',
  dot: 'ip',
};

const OPERATORS = {
  eq: '$eq',
  'not-eq': '$ne',
  gt: '$gt',
  gte: '$gte',
  lt: '$lt',
  lte: '$lte',
  in: '$in',
  'not-in': '$nin',
} as const;

const ERRORS: Readonly<Record<string, VectorErrorClass>> = {
  ChromaConnectionError: VectorUnavailableError,
  ChromaServerError: VectorUnavailableError,
  ChromaUnauthorizedError: VectorAuthenticationError,
  ChromaForbiddenError: VectorAuthenticationError,
  ChromaQuotaExceededError: VectorQuotaError,
  ChromaRateLimitError: VectorQuotaError,
  ChromaNotFoundError: VectorQueryError,
  ChromaValueError: VectorQueryError,
  ChromaClientError: VectorQueryError,
  ChromaUniqueError: VectorQueryError,
  InvalidArgumentError: VectorQueryError,
  InvalidCollectionError: VectorQueryError,
};

/**
 * A Chroma store: `ChromaVectorStore.create('docs').chroma({ host, port }).attach()`. A collection
 * is a Chroma collection without an embedding function; the vectors come from the application.
 */
export class ChromaVectorStore extends VectorStore<ChromaClient> {
  private readonly _options: ChromaClientArgs;

  /** The setup of a Chroma store. */
  static create(name?: string): ChromaVectorSetup {
    return new ChromaVectorSetup(name, (o, n) => new ChromaVectorStore(n, o), ['chroma']);
  }

  protected constructor(name: string | undefined, options: Readonly<ChromaVectorSetupOptions>) {
    super('chroma', name, options.vector?.timeoutMs);
    // attach() checks that .chroma(...) was called.
    this._options = options.chroma ?? {};
  }

  protected async open(): Promise<ChromaClient> {
    const client = new ChromaClient(this._options);
    await client.heartbeat();
    return client;
  }

  protected shut(): Promise<void> {
    return Promise.resolve();
  }

  protected async check(native: ChromaClient): Promise<void> {
    await native.heartbeat();
  }

  protected async existsCollection(native: ChromaClient, collection: string): Promise<boolean> {
    try {
      await native.getCollection({ name: collection });
      return true;
    } catch (e) {
      if (e instanceof Error && e.name === 'ChromaNotFoundError') {
        return false;
      }
      throw e;
    }
  }

  protected async makeCollection(
    native: ChromaClient,
    collection: string,
    shape: VectorCollectionShape,
  ): Promise<void> {
    await native.createCollection({
      name: collection,
      embeddingFunction: null,
      configuration: { hnsw: { space: SPACES[shape.metric] } },
    });
  }

  protected async removeCollection(native: ChromaClient, collection: string): Promise<void> {
    await native.deleteCollection({ name: collection });
  }

  protected async upsertRecords(
    native: ChromaClient,
    collection: string,
    records: readonly VectorRecord[],
  ): Promise<void> {
    const target = await native.getCollection({ name: collection });
    const ids = records.map((r) => r.id);
    // Chroma's upsert merges the metadata of a known id, so the records are replaced instead.
    await target.delete({ ids });
    await target.add({
      ids,
      embeddings: records.map((r) => [...r.vector]),
      // Chroma refuses empty metadata; `null` keeps none.
      metadatas: records.map((r) =>
        Object.keys(r.metadata ?? {}).length === 0 ? null : { ...r.metadata },
      ) as Metadata[],
    });
  }

  protected async fetchRecords(
    native: ChromaClient,
    collection: string,
    ids: readonly string[],
  ): Promise<VectorRecord[]> {
    const target = await native.getCollection({ name: collection });
    const result = await target.get({ ids: [...ids], include: ['embeddings', 'metadatas'] });
    return result.ids.map((id, index) => ({
      id,
      vector: result.embeddings[index] ?? [],
      metadata: (result.metadatas[index] ?? {}) as VectorMetadata,
    }));
  }

  protected async deleteRecords(
    native: ChromaClient,
    collection: string,
    ids: readonly string[],
  ): Promise<void> {
    const target = await native.getCollection({ name: collection });
    await target.delete({ ids: [...ids] });
  }

  protected async searchRecords(
    native: ChromaClient,
    collection: string,
    search: VectorSearch,
  ): Promise<VectorMatch[]> {
    const target = await native.getCollection({ name: collection });
    const result = await target.query({
      queryEmbeddings: [[...search.vector]],
      nResults: search.limit,
      include: search.includeVectors
        ? ['distances', 'metadatas', 'embeddings']
        : ['distances', 'metadatas'],
      ...(search.filter.length === 0 ? {} : { where: this._whereOf(search.filter) }),
    });
    const space = this._spaceOf(target);
    const ids = result.ids[0] ?? [];
    return ids.map((id, index) => {
      const vector = result.embeddings[0]?.[index];
      return {
        id,
        distance: this._distanceOf(space, result.distances[0]?.[index] ?? 0),
        metadata: (result.metadatas[0]?.[index] ?? {}) as VectorMetadata,
        ...(search.includeVectors ? { vector: vector ?? [] } : {}),
      };
    });
  }

  protected async countRecords(native: ChromaClient, collection: string): Promise<number> {
    return (await native.getCollection({ name: collection })).count();
  }

  protected errorClassOf(e: unknown): VectorErrorClass | undefined {
    if (!(e instanceof Error)) {
      return undefined;
    }
    return ERRORS[e.name] ?? (e instanceof TypeError ? VectorUnavailableError : undefined);
  }

  /** The conditions in Chroma's form, joined with `$and` when there are several. */
  private _whereOf(filter: readonly VectorCondition[]): Where {
    const parts = filter.map(({ name, op, values }): Where => {
      const operator = OPERATORS[op];
      const value = op === 'in' || op === 'not-in' ? [...values] : values[0];
      return { [name]: { [operator]: value } } as Where;
    });
    const [first] = parts;
    return parts.length === 1 && first !== undefined ? first : { $and: parts };
  }

  /** The distance space of a collection. */
  private _spaceOf(collection: Collection): ChromaSpace {
    const hnsw = collection.configuration.hnsw as { space?: ChromaSpace } | null | undefined;
    return hnsw?.space ?? 'l2';
  }

  /** The distance in the form of the metric: Chroma gives the squared L2 and `1 - dot`. */
  private _distanceOf(space: ChromaSpace, distance: number): number {
    switch (space) {
      case 'cosine':
        return distance;
      case 'l2':
        return Math.sqrt(Math.max(distance, 0));
      case 'ip':
        return distance - 1;
    }
  }
}
