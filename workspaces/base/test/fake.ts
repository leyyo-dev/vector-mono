import type { HookSet } from '@leyyo/core';
import {
  VectorAuthenticationError,
  VectorBase,
  type VectorErrorClass,
  type VectorHook,
  type VectorMatch,
  type VectorMetric,
  type VectorOptions,
  VectorQuotaError,
  type VectorRecord,
  type VectorSearch,
  type VectorSettings,
  VectorSetup,
  VectorTimeoutError,
  VectorUnavailableError,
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
export type FakeLibraryError = Error & { readonly kind: FakeErrorKind };

/** The kinds of errors of the fake library, by which the fake maps them. */
export type FakeErrorKind = 'quota' | 'auth' | 'timeout' | 'other';

/** An error of the fake library, as the library would throw it. */
export function fakeLibraryError(kind: FakeErrorKind, message = ''): FakeLibraryError {
  return Object.assign(new Error(message), { kind });
}

/** The error classes of the kinds of the fake library; `other` has none. */
const CLASSES: Readonly<Record<string, VectorErrorClass>> = {
  quota: VectorQuotaError,
  auth: VectorAuthenticationError,
  timeout: VectorTimeoutError,
};

/** The options of the fake driver's own methods. */
export interface FakeOptions extends VectorOptions {
  readonly hasFilter?: boolean | undefined;
  readonly metrics?: readonly VectorMetric[] | undefined;
}

/** The setup of `FakeStore`: `.configure(...)` with its options only. */
export class FakeSetup extends VectorSetup<FakeStore, FakeOptions> {}

/** A vector driver over the fake client, for the tests of the base; it has one collection, `items`. */
export class FakeStore extends VectorBase<FakeClient, FakeOptions> {
  /** When set, `open` fails with it. */
  failOpen: Error | undefined;
  /** When set, `shut` fails with it. */
  failClose: Error | undefined;
  /** When set, the open client's store does not answer, as after a network cut or a restart. */
  isDropped = false;
  /** When set, `open` waits for it before it gives the client. */
  openGate: Promise<void> | undefined;
  /** Every client `open` gave. */
  readonly opened: FakeClient[] = [];
  /** The `callSignal` and `callTimeLeftMs` the last call of the client saw. */
  seen: { signal: AbortSignal | undefined; timeLeftMs: number | undefined } | undefined;
  /** When set, the next call throws it synchronously, before any promise. */
  throwNow: Error | undefined;
  override readonly hasFilter: boolean;
  override readonly metrics: readonly VectorMetric[];

  static create(name?: string): FakeSetup {
    return new FakeSetup(
      name,
      (settings, n, _library, hooks) => new FakeStore(n, settings, hooks),
      undefined,
    );
  }

  protected constructor(
    name: string,
    settings: VectorSettings<FakeOptions, FakeOptions>,
    hooks?: HookSet<VectorHook>,
  ) {
    super('fake', name, settings, undefined, hooks);
    const options = 'options' in settings ? settings.options : {};
    this.hasFilter = options.hasFilter ?? true;
    this.metrics = options.metrics ?? ['cosine', 'euclidean', 'dot'];
  }

  /** The options of the store, for the tests. */
  get options(): FakeOptions {
    return this.resolved();
  }

  protected async open(): Promise<FakeClient> {
    await this.openGate;
    if (this.failOpen !== undefined) {
      throw this.failOpen;
    }
    const client: FakeClient = { calls: [], records: new Map(), isClosed: false };
    this.opened.push(client);
    return client;
  }

  protected shut(native: FakeClient): Promise<void> {
    if (this.failClose !== undefined) {
      return Promise.reject(this.failClose);
    }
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
    const kind = e instanceof Error ? (e as { kind?: unknown }).kind : undefined;
    return typeof kind === 'string' ? CLASSES[kind] : undefined;
  }

  /** Records the call, waits for `hold`, then throws `next` once or gives the value. */
  private _next<T>(native: FakeClient, call: string, value: T): Promise<T> {
    if (this.isDropped) {
      return Promise.reject(
        new VectorUnavailableError({ connection: this.name, driver: this.tech, op: call }),
      );
    }
    const now = this.throwNow;
    this.throwNow = undefined;
    if (now !== undefined) {
      throw now;
    }
    this.seen = { signal: this.callSignal, timeLeftMs: this.callTimeLeftMs };
    return this._answer(native, call, value);
  }

  private async _answer<T>(native: FakeClient, call: string, value: T): Promise<T> {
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
    return new FakeSetup(
      name,
      (settings, n, _library, hooks) => new OtherStore(n, settings, hooks),
      undefined,
    );
  }
}
