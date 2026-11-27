import { DeveloperError } from '@leyyo/core';
import type * as ChromaModule from 'chromadb';

/**
 * The module of `chromadb`, loaded when a store opens: an application whose Chroma stores never
 * open never loads it.
 */
interface ChromaLibrary {
  /** The module once it was loaded; `undefined` before. */
  readonly loaded: typeof ChromaModule | undefined;
  /** Loads the module once; a failed load is tried again by the next call. */
  load(): Promise<typeof ChromaModule>;
  /**
   * The module, loaded by the open of a store.
   * @throws {DeveloperError} `leyyo.vector.chroma.not-loaded` before a store opened.
   */
  module(): typeof ChromaModule;
}

class ChromaLibraryImpl implements ChromaLibrary {
  private _module: Promise<typeof ChromaModule> | undefined;
  private _loaded: typeof ChromaModule | undefined;

  get loaded(): typeof ChromaModule | undefined {
    return this._loaded;
  }

  load(): Promise<typeof ChromaModule> {
    this._module ??= import('chromadb').then(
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

  module(): typeof ChromaModule {
    if (this._loaded === undefined) {
      throw new DeveloperError(
        'leyyo.vector.chroma.not-loaded',
        'The Chroma library is loaded when a store opens',
        {
          hint: 'The driver loads `chromadb` in its open, so importing the driver loads nothing.',
          fix: 'Use the library only on an open store (in open or after it).',
        },
      );
    }
    return this._loaded;
  }
}

/** The module of `chromadb`, loaded on its first use. */
export const chromaLibrary: ChromaLibrary = new ChromaLibraryImpl();
