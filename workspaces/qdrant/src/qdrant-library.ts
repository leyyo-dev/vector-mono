import { DeveloperError } from '@leyyo/core';
import type * as QdrantModule from '@qdrant/js-client-rest';

/**
 * The module of `@qdrant/js-client-rest`, loaded when a store opens: an application whose Qdrant stores never
 * open never loads it.
 */
interface QdrantLibrary {
  /** The module once it was loaded; `undefined` before. */
  readonly loaded: typeof QdrantModule | undefined;
  /** Loads the module once; a failed load is tried again by the next call. */
  load(): Promise<typeof QdrantModule>;
  /**
   * The module, loaded by the open of a store.
   * @throws {DeveloperError} `leyyo.vector.qdrant.not-loaded` before a store opened.
   */
  module(): typeof QdrantModule;
}

class QdrantLibraryImpl implements QdrantLibrary {
  private _module: Promise<typeof QdrantModule> | undefined;
  private _loaded: typeof QdrantModule | undefined;

  get loaded(): typeof QdrantModule | undefined {
    return this._loaded;
  }

  load(): Promise<typeof QdrantModule> {
    this._module ??= import('@qdrant/js-client-rest').then(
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

  module(): typeof QdrantModule {
    if (this._loaded === undefined) {
      throw new DeveloperError(
        'leyyo.vector.qdrant.not-loaded',
        'The Qdrant library is loaded when a store opens',
        {
          hint: 'The driver loads `@qdrant/js-client-rest` in its open, so importing the driver loads nothing.',
          fix: 'Use the library only on an open store (in open or after it).',
        },
      );
    }
    return this._loaded;
  }
}

/** The module of `@qdrant/js-client-rest`, loaded on its first use. */
export const qdrantLibrary: QdrantLibrary = new QdrantLibraryImpl();
