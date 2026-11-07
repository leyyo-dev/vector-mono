import { attachGuard, DeveloperError } from '@leyyo/core';
import type { VectorStore } from './store.ts';
import { vectors, type VectorPoolImpl } from './pool.ts';

// The pool with the methods the package uses itself.
const storePool = vectors as VectorPoolImpl;

/** The options of `.vector(...)`, the same for every driver. */
export interface VectorOptions {
  /**
   * How long a call may take; it fails with `VectorUnavailableError` after that, while the store
   * may still finish it.
   */
  readonly timeoutMs?: number;
}

/** Options a setup collects, by setup method; a driver adds its own methods'. */
export interface VectorSetupOptions {
  /** The options of `.vector(...)`. */
  readonly vector?: VectorOptions;
}

/** Creates the connection from the collected options; a driver passes a closure over its constructor. */
export type VectorFactory<D extends VectorStore, O extends VectorSetupOptions> = (
  options: Readonly<O>,
  name: string | undefined,
) => D;

/**
 * The setup of a vector store: `.vector(...)`, the driver's own method, `.attach()`. Exactly one
 * of the driver's own methods is required, when the driver names any. Each method is called at
 * most once; a setup is attached once, and one never attached stops the start.
 */
export class VectorSetup<D extends VectorStore, O extends VectorSetupOptions> {
  private readonly _name: string | undefined;
  private readonly _create: VectorFactory<D, O>;
  private readonly _required: readonly (keyof O & string)[];
  private readonly _options: Partial<O> = {};
  private _isUsed = false;

  /**
   * Takes the name given to `create`, how the connection is made and the driver's methods of
   * which exactly one must be called (`['qdrant']`; none for `[]`).
   */
  constructor(
    name: string | undefined,
    create: VectorFactory<D, O>,
    required: readonly (keyof O & string)[],
  ) {
    this._name = name;
    this._create = create;
    this._required = required;
    storePool.track(this);
  }

  /**
   * The Leyyo options, the same for every driver; optional.
   * @throws {DeveloperError} `leyyo.vector.repeated-option`, `leyyo.vector.attached`.
   */
  vector(options: VectorOptions): this {
    return this.set('vector', options);
  }

  /**
   * Creates the connection and adds it to the pool; it opens at bootstrap.
   * @throws {DeveloperError} `leyyo.core.pool.attach-in-construction`,
   * `leyyo.core.pool.attach-from-package` (`attachGuard`), `leyyo.vector.missing-options`
   * without one of the driver's methods, `leyyo.vector.conflicting-options` with more than one,
   * `leyyo.vector.attached`, `leyyo.vector.duplicate-name` and the checks of the connection.
   */
  attach(): D {
    this._assertOpen();
    const name = this._name ?? 'default';
    attachGuard.check({ kind: 'vector store', name, owner: '@leyyo/vector' });
    const given = this._required.filter((k) => Object.hasOwn(this._options, k));
    if (this._required.length > 0 && given.length === 0) {
      throw new DeveloperError(
        'leyyo.vector.missing-options',
        'A vector setup needs the method of its driver before .attach()',
        { name, methods: this._required },
      );
    }
    if (given.length > 1) {
      throw new DeveloperError(
        'leyyo.vector.conflicting-options',
        'A vector setup takes only one of the methods of its driver',
        { name, methods: given },
      );
    }
    this._isUsed = true;
    const store = this._create(this._options as O, this._name);
    storePool.add(this, store);
    return store;
  }

  /**
   * Stores the options of one setup method.
   * @throws {DeveloperError} `leyyo.vector.repeated-option`, `leyyo.vector.attached`.
   */
  protected set<K extends keyof O>(key: K, value: O[K]): this {
    this._assertOpen();
    if (Object.hasOwn(this._options, key)) {
      throw new DeveloperError(
        'leyyo.vector.repeated-option',
        `.${String(key)}() can be called once on a vector setup`,
        { method: String(key) },
      );
    }
    this._options[key] = value;
    return this;
  }

  private _assertOpen(): void {
    if (this._isUsed) {
      throw new DeveloperError(
        'leyyo.vector.attached',
        'This vector setup is already attached; create a new one',
      );
    }
  }
}
