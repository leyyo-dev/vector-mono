import { DeveloperError } from '@leyyo/core';
import type { VectorStore } from './store.ts';

/**
 * A class of vector stores, abstract ones included. Only its prototype and name are needed, so
 * classes with a protected constructor (every driver) fit too.
 */
export interface VectorStoreClass<D extends VectorStore> {
  /** The prototype every connection of the class has. */
  readonly prototype: D;
  /** The class name, for messages. */
  readonly name: string;
}

/** The vector stores of the process, by name. */
export interface VectorPool {
  /**
   * The connection of the name (`default` when none is given).
   * @throws {DeveloperError} `leyyo.vector.not-found` when there is none.
   */
  get(name?: string): VectorStore;
  /**
   * The connection of the name, typed by its class (`default` when no name is given).
   * @throws {DeveloperError} `leyyo.vector.not-found` when there is none, `leyyo.vector.wrong-class`
   * when it is of another class.
   */
  get<D extends VectorStore>(cls: VectorStoreClass<D>, name?: string): D;
  /** The connection of the name, or `undefined`. */
  find(name?: string): VectorStore | undefined;
  /** Every connection, in the order they were attached. */
  list(): VectorStore[];
  /** Only for tests: forgets every connection and setup without closing them. */
  $testReset(): void;
}

/** The pool with the methods the package uses itself; not exported from the package. */
export class VectorPoolImpl implements VectorPool {
  private readonly _stores = new Map<string, VectorStore>();
  private readonly _pending = new Set<object>();

  /** The connection of the name. */
  get(name?: string): VectorStore;
  /** The connection of the name, typed by its class. */
  get<D extends VectorStore>(cls: VectorStoreClass<D>, name?: string): D;
  get<D extends VectorStore>(
    clsOrName?: string | VectorStoreClass<D>,
    name?: string,
  ): VectorStore | D {
    const cls = typeof clsOrName === 'string' ? undefined : clsOrName;
    const given = (typeof clsOrName === 'string' ? clsOrName : name) ?? 'default';
    const found = this._stores.get(given);
    if (found === undefined) {
      throw new DeveloperError('leyyo.vector.not-found', 'No vector store of this name', {
        name: given,
      });
    }
    if (cls !== undefined && !Object.prototype.isPrototypeOf.call(cls.prototype, found)) {
      throw new DeveloperError(
        'leyyo.vector.wrong-class',
        'The vector store of this name is of another class',
        { name: given, expected: cls.name, actual: found.constructor.name },
      );
    }
    return found;
  }

  find(name = 'default'): VectorStore | undefined {
    return this._stores.get(name);
  }

  list(): VectorStore[] {
    return [...this._stores.values()];
  }

  $testReset(): void {
    this._stores.clear();
    this._pending.clear();
  }

  /** Remembers a setup until it is attached. */
  track(setup: object): void {
    this._pending.add(setup);
  }

  /**
   * Adds an attached connection.
   * @throws {DeveloperError} `leyyo.vector.duplicate-name`.
   */
  add(setup: object, store: VectorStore): void {
    this._pending.delete(setup);
    if (this._stores.has(store.name)) {
      throw new DeveloperError(
        'leyyo.vector.duplicate-name',
        'A vector store of this name is already attached',
        { name: store.name },
      );
    }
    this._stores.set(store.name, store);
  }

  /**
   * Stops the start when a setup was created and never attached.
   * @throws {DeveloperError} `leyyo.vector.not-attached`.
   */
  verify(): void {
    if (this._pending.size > 0) {
      throw new DeveloperError(
        'leyyo.vector.not-attached',
        'A vector setup was created but never attached',
        { count: this._pending.size },
      );
    }
  }
}

/** The vector stores of the process: `vectors.get('docs')`. */
export const vectors: VectorPool = new VectorPoolImpl();
