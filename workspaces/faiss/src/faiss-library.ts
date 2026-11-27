import { DeveloperError } from '@leyyo/core';
import type FaissNode from 'faiss-node';

/** The module of faiss-node (CommonJS: what its default export holds). */
type FaissModule = typeof FaissNode;

/**
 * The module of `faiss-node`, loaded when a store opens: an application whose Faiss stores never
 * open never loads it.
 */
interface FaissLibrary {
  /** The module once it was loaded; `undefined` before. */
  readonly loaded: FaissModule | undefined;
  /** Loads the module once; a failed load is tried again by the next call. */
  load(): Promise<FaissModule>;
  /**
   * The module, loaded by the open of a store.
   * @throws {DeveloperError} `leyyo.vector.faiss.not-loaded` before a store opened.
   */
  module(): FaissModule;
}

class FaissLibraryImpl implements FaissLibrary {
  private _module: Promise<FaissModule> | undefined;
  private _loaded: FaissModule | undefined;

  get loaded(): FaissModule | undefined {
    return this._loaded;
  }

  load(): Promise<FaissModule> {
    this._module ??= import('faiss-node').then(
      ({ default: m }) => {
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

  module(): FaissModule {
    if (this._loaded === undefined) {
      throw new DeveloperError(
        'leyyo.vector.faiss.not-loaded',
        'The Faiss library is loaded when a store opens',
        {
          hint: 'The driver loads `faiss-node` in its open, so importing the driver loads nothing.',
          fix: 'Use the library only on an open store (in open or after it).',
        },
      );
    }
    return this._loaded;
  }
}

/** The module of `faiss-node`, loaded on its first use. */
export const faissLibrary: FaissLibrary = new FaissLibraryImpl();
