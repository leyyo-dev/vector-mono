import { DeveloperError } from '@leyyo/core';
import type * as SqliteModule from 'sqlite-vec';

/**
 * The module of `sqlite-vec`, loaded when a store opens: an application whose SQLite stores never
 * open never loads it.
 */
interface SqliteLibrary {
  /** The module once it was loaded; `undefined` before. */
  readonly loaded: typeof SqliteModule | undefined;
  /** Loads the module once; a failed load is tried again by the next call. */
  load(): Promise<typeof SqliteModule>;
  /**
   * The module, loaded by the open of a store.
   * @throws {DeveloperError} `leyyo.vector.sqlite.not-loaded` before a store opened.
   */
  module(): typeof SqliteModule;
}

class SqliteLibraryImpl implements SqliteLibrary {
  private _module: Promise<typeof SqliteModule> | undefined;
  private _loaded: typeof SqliteModule | undefined;

  get loaded(): typeof SqliteModule | undefined {
    return this._loaded;
  }

  load(): Promise<typeof SqliteModule> {
    this._module ??= import('sqlite-vec').then(
      (m) => {
        this._loaded = m;
        return m;
      },
      (e: unknown) => {
        this._module = undefined;
        throw e;
      },
    );
    return this._module;
  }

  module(): typeof SqliteModule {
    if (this._loaded === undefined) {
      throw new DeveloperError(
        'leyyo.vector.sqlite.not-loaded',
        'The SQLite library is loaded when a store opens',
        {
          hint: 'The driver loads `sqlite-vec` in its open, so importing the driver loads nothing.',
          fix: 'Use the library only on an open store (in open or after it).',
        },
      );
    }
    return this._loaded;
  }
}

/** The module of `sqlite-vec`, loaded on its first use. */
export const sqliteLibrary: SqliteLibrary = new SqliteLibraryImpl();
