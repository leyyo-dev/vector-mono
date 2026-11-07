import {
  VectorQuotaError,
  VectorSetup,
  VectorStore,
  type VectorErrorClass,
  type VectorMatch,
  type VectorMetric,
  type VectorRecord,
  type VectorSearch,
  type VectorSetupOptions,
} from '@leyyo/vector';

/** A fake native client: what was called, and what the next call throws. */
export interface FakeClient {
  readonly calls: string[];
  readonly records: Map<string, VectorRecord>;
  /** The next call fails with it. */
  next?: Error | undefined;
  /** Calls wait for it. */
  hold?: Promise<void> | undefined;
  isClosed: boolean;
}

/** An error of the fake library, with the kind the fake maps it by. */
export class FakeLibraryError extends Error {
  readonly kind: 'quota' | 'other';

  constructor(kind: 'quota' | 'other', message = '') {
    super(message);
    this.kind = kind;
  }
}

/** The options of the fake driver's own methods. */
export interface FakeOptions {
  readonly hasFilter?: boolean;
  readonly metrics?: readonly VectorMetric[];
}

/** Options a fake setup collects, by setup method. */
export interface FakeSetupOptions extends VectorSetupOptions {
  readonly fake?: FakeOptions;
  readonly other?: FakeOptions;
}

/** The setup of `FakeStore`: `.fake(...)` or `.other(...)`, never both. */
export class FakeSetup extends VectorSetup<FakeStore, FakeSetupOptions> {
  /** The fake's own options. */
  fake(options: FakeOptions): this {
    return this.set('fake', options);
  }

  /** The fake's second mode. */
  other(options: FakeOptions): this {
    return this.set('other', options);
  }
}

/** A vector driver over the fake client, for the tests of the base; it has one collection, `items`. */
export class FakeStore extends VectorStore<FakeClient> {
  /** When set, `open` fails with it. */
  failOpen: Error | undefined;
  /** The options the setup collected. */
  readonly options: Readonly<FakeSetupOptions>;
  override readonly hasFilter: boolean;
  override readonly metrics: readonly VectorMetric[];

  static create(name?: string): FakeSetup {
    return new FakeSetup(name, (o, n) => new FakeStore(n, o), ['fake', 'other']);
  }

  protected constructor(name: string | undefined, options: Readonly<FakeSetupOptions>) {
    super('fake', name, options.vector?.timeoutMs);
    this.options = options;
    this.hasFilter = (options.fake ?? options.other)?.hasFilter ?? true;
    this.metrics = (options.fake ?? options.other)?.metrics ?? ['cosine', 'euclidean', 'dot'];
  }

  protected open(): Promise<FakeClient> {
    if (this.failOpen !== undefined) {
      return Promise.reject(this.failOpen);
    }
    return Promise.resolve({ calls: [], records: new Map(), isClosed: false });
  }

  protected shut(native: FakeClient): Promise<void> {
    native.isClosed = true;
    return Promise.resolve();
  }

  protected check(native: FakeClient): Promise<void> {
    return this._next(native, 'check', undefined);
  }

  protected existsCollection(native: FakeClient, collection: string): Promise<boolean> {
    return this._next(native, `exists ${collection}`, collection === 'items');
  }

  protected makeCollection(native: FakeClient, collection: string): Promise<void> {
    return this._next(native, `make ${collection}`, undefined);
  }

  protected removeCollection(native: FakeClient, collection: string): Promise<void> {
    return this._next(native, `remove ${collection}`, undefined);
  }

  protected upsertRecords(
    native: FakeClient,
    _collection: string,
    records: readonly VectorRecord[],
  ): Promise<void> {
    for (const record of records) {
      native.records.set(record.id, record);
    }
    return this._next(native, `upsert ${records.map((r) => r.id).join(',')}`, undefined);
  }

  protected fetchRecords(
    native: FakeClient,
    _collection: string,
    ids: readonly string[],
  ): Promise<VectorRecord[]> {
    const found = [...native.records.values()].filter((r) => ids.includes(r.id)).reverse();
    return this._next(native, `fetch ${ids.join(',')}`, found);
  }

  protected deleteRecords(
    native: FakeClient,
    _collection: string,
    ids: readonly string[],
  ): Promise<void> {
    return this._next(native, `delete ${ids.join(',')}`, undefined);
  }

  protected searchRecords(
    native: FakeClient,
    _collection: string,
    search: VectorSearch,
  ): Promise<VectorMatch[]> {
    // Unsorted and more than the limit, as a driver may give them.
    const matches = [...native.records.values()].map((r, index) => ({
      id: r.id,
      distance: (index * 7) % 5,
      metadata: r.metadata ?? {},
    }));
    return this._next(native, `search ${String(search.limit)}`, matches);
  }

  protected countRecords(native: FakeClient): Promise<number> {
    return this._next(native, 'count', native.records.size);
  }

  protected errorClassOf(e: unknown): VectorErrorClass | undefined {
    return e instanceof FakeLibraryError && e.kind === 'quota' ? VectorQuotaError : undefined;
  }

  /** Records the call, waits for `hold`, then throws `next` once or gives the value. */
  private async _next<T>(native: FakeClient, call: string, value: T): Promise<T> {
    native.calls.push(call);
    await native.hold;
    const error = native.next;
    native.next = undefined;
    if (error !== undefined) {
      throw error;
    }
    return value;
  }
}

/** Another driver class, for the class checks of the pool. */
export class OtherStore extends FakeStore {
  static override create(name?: string): FakeSetup {
    return new FakeSetup(name, (o, n) => new OtherStore(n, o), ['fake', 'other']);
  }
}
