import { DeveloperError } from '@leyyo/core';
import type * as WeaviateModule from 'weaviate-client';

/**
 * The module of `weaviate-client`, loaded when a store opens: an application whose Weaviate stores never
 * open never loads it.
 */
interface WeaviateLibrary {
  /** The module once it was loaded; `undefined` before. */
  readonly loaded: typeof WeaviateModule | undefined;
  /** Loads the module once; a failed load is tried again by the next call. */
  load(): Promise<typeof WeaviateModule>;
  /**
   * The module, loaded by the open of a store.
   * @throws {DeveloperError} `leyyo.vector.weaviate.not-loaded` before a store opened.
   */
  module(): typeof WeaviateModule;
}

class WeaviateLibraryImpl implements WeaviateLibrary {
  private _module: Promise<typeof WeaviateModule> | undefined;
  private _loaded: typeof WeaviateModule | undefined;

  get loaded(): typeof WeaviateModule | undefined {
    return this._loaded;
  }

  load(): Promise<typeof WeaviateModule> {
    this._module ??= import('weaviate-client').then(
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

  module(): typeof WeaviateModule {
    if (this._loaded === undefined) {
      throw new DeveloperError(
        'leyyo.vector.weaviate.not-loaded',
        'The Weaviate library is loaded when a store opens',
        {
          hint: 'The driver loads `weaviate-client` in its open, so importing the driver loads nothing.',
          fix: 'Use the library only on an open store (in open or after it).',
        },
      );
    }
    return this._loaded;
  }
}

/** The module of `weaviate-client`, loaded on its first use. */
export const weaviateLibrary: WeaviateLibrary = new WeaviateLibraryImpl();
