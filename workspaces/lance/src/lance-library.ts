import { DeveloperError } from '@leyyo/core';
import type * as LancedbModule from '@lancedb/lancedb';
import type * as ArrowModule from 'apache-arrow';

/** The modules the driver uses: LanceDB and Apache Arrow. */
interface LanceModules {
  /** `@lancedb/lancedb`. */
  readonly lancedb: typeof LancedbModule;
  /** `apache-arrow`. */
  readonly arrow: typeof ArrowModule;
}

/**
 * The modules of `@lancedb/lancedb` and `apache-arrow`, loaded when a store opens: an application
 * whose LanceDB stores never open never loads them.
 */
interface LanceLibrary {
  /** The modules once they were loaded; `undefined` before. */
  readonly loaded: LanceModules | undefined;
  /** Loads the modules once; a failed load is tried again by the next call. */
  load(): Promise<LanceModules>;
  /**
   * The modules, loaded by the open of a store.
   * @throws {DeveloperError} `leyyo.vector.lance.not-loaded` before a store opened.
   */
  modules(): LanceModules;
}

class LanceLibraryImpl implements LanceLibrary {
  private _modules: Promise<LanceModules> | undefined;
  private _loaded: LanceModules | undefined;

  get loaded(): LanceModules | undefined {
    return this._loaded;
  }

  load(): Promise<LanceModules> {
    this._modules ??= Promise.all([import('@lancedb/lancedb'), import('apache-arrow')]).then(
      ([lancedb, arrow]) => {
        this._loaded = { lancedb, arrow };
        return this._loaded;
      },
      (e: unknown) => {
        this._modules = undefined;
        throw e;
      },
    );
    return this._modules;
  }

  modules(): LanceModules {
    if (this._loaded === undefined) {
      throw new DeveloperError(
        'leyyo.vector.lance.not-loaded',
        'The LanceDB library is loaded when a store opens',
        {
          hint: 'The driver loads `@lancedb/lancedb` and `apache-arrow` in its open, so importing the driver loads nothing.',
          fix: 'Use the library only on an open store (in open or after it).',
        },
      );
    }
    return this._loaded;
  }
}

/** The modules of LanceDB and Apache Arrow, loaded on their first use. */
export const lanceLibrary: LanceLibrary = new LanceLibraryImpl();
