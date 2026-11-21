import { DeveloperError, type HookTransport, type HookAddOptions, testResets } from '@leyyo/core';
import { VECTOR_DEFAULT_NAME, type VectorBase } from './base.ts';
import { vectorHooks, type VectorHook } from './hooks.ts';

/**
 * A class of vector stores, abstract ones included. Only its prototype and name are needed, so
 * classes with a protected constructor (every driver) fit too.
 */
export interface VectorBaseClass<D extends VectorBase> {
  /** The prototype every connection of the class has. */
  readonly prototype: D;
  /** The class name, for messages. */
  readonly name: string;
}

/** The vector stores of the process, by name. */
export interface VectorPool {
  /**
   * The connection of the name (`main` when none is given).
   * @throws {DeveloperError} `leyyo.vector.not-found` when there is none.
   */
  get(name?: string): VectorBase;
  /**
   * The connection of the name, typed by its class (`main` when no name is given).
   * @throws {DeveloperError} `leyyo.vector.not-found` when there is none, `leyyo.vector.wrong-class`
   * when it is of another class.
   */
  get<D extends VectorBase>(cls: VectorBaseClass<D>, name?: string): D;
  /** The connection of the name, or `undefined`. */
  find(name?: string): VectorBase | undefined;
  /** Every connection, in the order they were attached. */
  list(): VectorBase[];
  /**
   * Attaches a hook that is told when a connection opens and closes (`docs/hooks.md` of
   * leyyo/common-mono): a `VectorHook`, or a transport that sends its events on `vector.opened` and
   * `vector.closed`. `options.digestKey` digests the secrets of the options; without it they are
   * left out. It takes the events of every store without hooks of its own (`.hook(...)` of its
   * setup); with `options.override` also of those, and their own hooks are skipped then. Only the
   * application attaches.
   * @throws {DeveloperError} `leyyo.core.pool.attach-in-construction`,
   * `leyyo.core.pool.attach-from-package`.
   */
  hook(hookOrTransport: VectorHook | HookTransport, options?: HookAddOptions): void;
  /** Only for tests: forgets every connection, setup and hook without closing them. */
  $testReset(): void;
  /**
   * Members only leyyo packages use.
   * @internal
   */
  readonly $leyyo: VectorPoolLeyyo;
}

/**
 * The members of `VectorPool` only leyyo packages use: its `$leyyo` view.
 * @internal
 */
interface VectorPoolLeyyo {
  /** Remembers a setup until it is attached. */
  track(setup: object): void;

  /** Forgets a setup that was built outside the pool (`VectorSetup.$leyyo.build()`). */
  untrack(setup: object): void;

  /**
   * Adds an attached connection.
   * @throws {DeveloperError} `leyyo.vector.duplicate-name`.
   */
  add(setup: object, store: VectorBase): void;

  /**
   * Attaches every setup left without `.attach()`, in the order they were created; the host calls
   * it before it opens the connections.
   */
  verify(): void;
}

/** The pool with the methods the package uses itself; not exported from the package. */
class VectorPoolImpl implements VectorPool {
  private _view: VectorPoolLeyyo | undefined;

  /**
   * Members only leyyo packages use.
   * @internal
   */
  get $leyyo(): VectorPoolLeyyo {
    this._view ??= {
      track: (setup) => {
        this._track(setup);
      },
      untrack: (setup) => {
        this._untrack(setup);
      },
      add: (setup, store) => {
        this._add(setup, store);
      },
      verify: () => {
        this._verify();
      },
    };
    return this._view;
  }

  private readonly _stores = new Map<string, VectorBase>();
  private readonly _pending = new Set<object>();

  /** The connection of the name. */
  get(name?: string): VectorBase;
  /** The connection of the name, typed by its class. */
  get<D extends VectorBase>(cls: VectorBaseClass<D>, name?: string): D;
  get<D extends VectorBase>(
    clsOrName?: string | VectorBaseClass<D>,
    name?: string,
  ): VectorBase | D {
    const cls = typeof clsOrName === 'string' ? undefined : clsOrName;
    const given = (typeof clsOrName === 'string' ? clsOrName : name) ?? VECTOR_DEFAULT_NAME;
    const found = this._stores.get(given);
    if (found === undefined) {
      throw new DeveloperError('leyyo.vector.not-found', 'No vector store of this name', {
        name: given,
        hint: 'vectors.get(...) finds only the stores of the setups created in the process; the default name is main.',
        fix: `Create the setup before reading it, e.g. VectorQdrant.named('${given}').configure(...), or ask for the name of a setup that exists.\nUse vectors.find('${given}') when the store is optional.`,
      });
    }
    if (cls !== undefined && !Object.prototype.isPrototypeOf.call(cls.prototype, found)) {
      throw new DeveloperError(
        'leyyo.vector.wrong-class',
        'The vector store of this name is of another class',
        {
          name: given,
          expected: cls.name,
          actual: found.constructor.name,
          hint: 'vectors.get(Class, name) checks that the store of the name is of that class (or a subclass).',
          fix: `Ask for the class the "${given}" store was created with, vectors.get(${found.constructor.name}, '${given}'), or for the name of a ${cls.name} store.\nUse vectors.get('${given}') when the base API is enough.`,
        },
      );
    }
    return found;
  }

  find(name = VECTOR_DEFAULT_NAME): VectorBase | undefined {
    return this._stores.get(name);
  }

  list(): VectorBase[] {
    return [...this._stores.values()];
  }

  hook(hookOrTransport: VectorHook | HookTransport, options?: HookAddOptions): void {
    vectorHooks.add(hookOrTransport, options);
  }

  $testReset(): void {
    this._stores.clear();
    this._pending.clear();
    vectorHooks.$testReset();
  }

  /** Remembers a setup until it is attached. */
  private _track(setup: object): void {
    this._pending.add(setup);
  }

  /** Forgets a setup that was built outside the pool (`VectorSetup.$leyyo.build()`). */
  private _untrack(setup: object): void {
    this._pending.delete(setup);
  }

  /**
   * Adds an attached connection.
   * @throws {DeveloperError} `leyyo.vector.duplicate-name`.
   */
  private _add(setup: object, store: VectorBase): void {
    this._pending.delete(setup);
    if (this._stores.has(store.name)) {
      throw new DeveloperError(
        'leyyo.vector.duplicate-name',
        'A vector store of this name is already attached',
        {
          name: store.name,
          hint: 'A store name is unique in the process; vectors.get(name) and @InjectVector(name) find one store by it.',
          fix: `Give each setup its own name, e.g. VectorQdrant.named('${store.name}') once and VectorQdrant.named('other-name') for the second store.`,
        },
      );
    }
    this._stores.set(store.name, store);
  }

  /**
   * Attaches every setup left without `.attach()`, in the order they were created; the host calls
   * it before it opens the connections.
   */
  private _verify(): void {
    for (const setup of [...this._pending]) {
      (setup as { attach(): unknown }).attach();
    }
  }
}

/** The vector stores of the process: `vectors.get('docs')`. */
export const vectors: VectorPool = new VectorPoolImpl();

// Back to the start in a test: testResets.$testRun() of @leyyo/core.
testResets.register('leyyo.vector.vectors', () => {
  vectors.$testReset();
});
