import {
  attachGuard,
  connections,
  DeveloperError,
  HookSet,
  sourceSettings,
  type ConfigClass,
  type ConfigRef,
  type HookTransport,
  type TransportHookOptions,
} from '@leyyo/core';
import { VECTOR_DEFAULT_NAME, type VectorBase, type VectorSettings } from './base.ts';
import type { VectorHook } from './hooks.ts';
import { vectors, type VectorPoolImpl } from './pool.ts';

// The pool with the methods the package uses itself.
const storePool = vectors as VectorPoolImpl;

/**
 * Creates a vector store from where its settings come from, its name, `.native(...)` and its own
 * hooks (`.hook(...)`).
 */
export type VectorFactory<D extends VectorBase, O extends object, C extends object, L> = (
  settings: VectorSettings<O, C>,
  name: string,
  native: L | undefined,
  hooks: HookSet<VectorHook> | undefined,
) => D;

/**
 * What only the packages of leyyo use of a setup (`nam.1.6`).
 * @internal
 */
export interface VectorSetupLeyyo<D extends VectorBase> {
  /**
   * Creates the connection without adding it to the pool, for a package that owns it: no
   * `attachGuard`, no name in `vectors`; the package opens and closes it.
   * @throws {DeveloperError} `leyyo.vector.missing-options`, `leyyo.vector.no-config`,
   * `leyyo.vector.attached`.
   */
  build(): D;
}

/**
 * The setup of a vector store: `.configure(...)` (required), `.native(...)` and `.hook(...)`
 * (optional), `.attach()` (optional). Each method but `.hook(...)` is called at most once; a setup
 * is attached once, and one left without `.attach()` is attached at the start. `L` is the type of
 * the library's own options.
 */
export class VectorSetup<D extends VectorBase, O extends object, C extends object = O, L = never> {
  private readonly _name: string;
  private readonly _create: VectorFactory<D, O, C, L>;
  private readonly _own: ConfigClass<C> | undefined;
  private _given: { readonly value: O | ConfigRef<C> } | undefined;
  private _native: { readonly value: L } | undefined;
  private _hooks: HookSet<VectorHook> | undefined;
  private _isUsed = false;
  private _isOptional = false;
  private _leyyo: VectorSetupLeyyo<D> | undefined;

  /**
   * Takes the name given to `create`, how the connection is made and the driver's own config class
   * (none for a driver without one).
   */
  constructor(
    name: string | undefined,
    create: VectorFactory<D, O, C, L>,
    own: ConfigClass<C> | undefined,
  ) {
    this._name = name ?? VECTOR_DEFAULT_NAME;
    this._create = create;
    this._own = own;
    attachGuard.check({
      kind: 'vector store',
      name: this._name,
      owner: '@leyyo/vector',
      skipCreator: true,
    });
    storePool.track(this);
  }

  /**
   * The settings of the store: its options (`{ url, apiKey }`), or its config, read at bootstrap
   * from the environment and the config files: the FQN token (`VECTOR_QDRANT_CONFIG`), the config
   * class, or an arrow returning it. A store named other than `main` reads `<PREFIX>_<NAME>_*`
   * (`VECTOR_QDRANT_DOCS_URL`).
   * @throws {DeveloperError} `leyyo.vector.repeated-option`, `leyyo.vector.attached`.
   */
  configure(value: O | ConfigRef<C>): this {
    this._assertOpen();
    this._assertOnce(this._given, 'configure');
    this._given = { value };
    return this;
  }

  /**
   * The library's own options, which no environment variable carries (TLS objects, credentials,
   * timeouts of the client). Leyyo's own settings win over them; the driver says which.
   * @throws {DeveloperError} `leyyo.vector.repeated-option`, `leyyo.vector.attached`.
   */
  native(options: L): this {
    this._assertOpen();
    this._assertOnce(this._native, 'native');
    this._native = { value: options };
    return this;
  }

  /**
   * Makes the store optional: the application starts without it. When it cannot open, it is
   * logged once as down and tried again in the background; its operations fail at once with
   * `VectorUnavailableError` until it is back. Every store is required otherwise.
   * @throws {DeveloperError} `leyyo.vector.repeated-option`, `leyyo.vector.attached`.
   */
  optional(): this {
    this._assertOpen();
    this._assertOnce(this._isOptional ? true : undefined, 'optional');
    this._isOptional = true;
    connections.markOptional('vector', this._name);
    return this;
  }

  /**
   * Attaches a hook of this store only (`docs/hooks.md` of leyyo/common-mono, section 1.1): a
   * `VectorHook`, or a transport that sends its events on `vector.opened` and `vector.closed`. The
   * one setup method that may be called several times; each call adds a hook. A store with hooks
   * of its own sends only to them, not to the hooks of the pool or of every data source, unless
   * one of those was attached with `override: true`. `options.digestKey` digests the secrets of
   * the options. Only the application attaches.
   * @throws {DeveloperError} `leyyo.core.pool.attach-in-construction`,
   * `leyyo.core.pool.attach-from-package`, `leyyo.vector.attached`.
   */
  hook(value: VectorHook | HookTransport, options?: TransportHookOptions): this {
    this._assertOpen();
    this._hooks ??= new HookSet<VectorHook>('vector', '@leyyo/vector');
    this._hooks.add(value, options);
    return this;
  }

  /**
   * Creates the connection and adds it to the pool; it opens at bootstrap.
   * @throws {DeveloperError} `leyyo.core.pool.attach-in-construction`,
   * `leyyo.core.pool.attach-from-package` (`attachGuard`), `leyyo.vector.missing-options` without
   * `.configure(...)`, `leyyo.vector.no-config`, `leyyo.vector.attached`,
   * `leyyo.vector.duplicate-name` and the checks of the connection.
   */
  attach(): D {
    this._assertOpen();
    attachGuard.check({
      kind: 'vector store',
      name: this._name,
      owner: '@leyyo/vector',
    });
    const database = this._build();
    storePool.add(this, database);
    return database;
  }

  /**
   * The view of the setup for the packages of leyyo.
   * @internal
   */
  get $leyyo(): VectorSetupLeyyo<D> {
    this._leyyo ??= {
      build: () => {
        this._assertOpen();
        const database = this._build();
        storePool.untrack(this);
        return database;
      },
    };
    return this._leyyo;
  }

  /** Creates the connection from what the setup was given. */
  private _build(): D {
    if (this._given === undefined) {
      throw new DeveloperError(
        'leyyo.vector.missing-options',
        'A vector setup needs .configure(...) before .attach()',
        {
          name: this._name,
          method: 'configure',
          hint: 'A store is built from its settings: the options themselves or the config section read at bootstrap.',
          fix: `Configure the "${this._name}" setup before it is attached: .configure({ ... }) with the driver's options, or .configure(VECTOR_QDRANT_CONFIG) (the FQN of the driver's config).\nOr start with the static form: VectorQdrant.named('${this._name}').configure(...).`,
        },
      );
    }
    this._isUsed = true;
    const settings = sourceSettings.of(
      this._given.value,
      this._own,
      { area: 'vector', name: this._name },
      VECTOR_DEFAULT_NAME,
    );
    return this._create(settings, this._name, this._native?.value, this._hooks);
  }

  private _assertOnce(value: unknown, method: string): void {
    if (value !== undefined) {
      throw new DeveloperError(
        'leyyo.vector.repeated-option',
        `.${method}() can be called once on a vector setup`,
        {
          method,
          hint: `Each setup method sets one group of settings; a second .${method}(...) would silently replace the first.`,
          fix: `Call .${method}(...) once on the "${this._name}" setup with everything it needs; for a second store create another setup, e.g. VectorQdrant.named('other-name').configure(...).`,
        },
      );
    }
  }

  private _assertOpen(): void {
    if (this._isUsed) {
      throw new DeveloperError(
        'leyyo.vector.attached',
        'This vector setup is already attached; create a new one',
        {
          hint: 'A setup builds its store once, at .attach() or at bootstrap; changing it afterwards would not reach the store.',
          fix: `Call .configure(...), .native(...) and .hook(...) before .attach() on the "${this._name}" setup; for another store create a new setup, e.g. VectorQdrant.named('other-name').configure(...).`,
        },
      );
    }
  }
}
