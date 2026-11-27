import { DeveloperError } from '@leyyo/core';
import type * as PineconeModule from '@pinecone-database/pinecone';

/**
 * The module of `@pinecone-database/pinecone`, loaded when a store opens: an application whose Pinecone stores never
 * open never loads it.
 */
interface PineconeLibrary {
  /** The module once it was loaded; `undefined` before. */
  readonly loaded: typeof PineconeModule | undefined;
  /** Loads the module once; a failed load is tried again by the next call. */
  load(): Promise<typeof PineconeModule>;
  /**
   * The module, loaded by the open of a store.
   * @throws {DeveloperError} `leyyo.vector.pinecone.not-loaded` before a store opened.
   */
  module(): typeof PineconeModule;
}

class PineconeLibraryImpl implements PineconeLibrary {
  private _module: Promise<typeof PineconeModule> | undefined;
  private _loaded: typeof PineconeModule | undefined;

  get loaded(): typeof PineconeModule | undefined {
    return this._loaded;
  }

  load(): Promise<typeof PineconeModule> {
    this._module ??= import('@pinecone-database/pinecone').then(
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

  module(): typeof PineconeModule {
    if (this._loaded === undefined) {
      throw new DeveloperError(
        'leyyo.vector.pinecone.not-loaded',
        'The Pinecone library is loaded when a store opens',
        {
          hint: 'The driver loads `@pinecone-database/pinecone` in its open, so importing the driver loads nothing.',
          fix: 'Use the library only on an open store (in open or after it).',
        },
      );
    }
    return this._loaded;
  }
}

/** The module of `@pinecone-database/pinecone`, loaded on its first use. */
export const pineconeLibrary: PineconeLibrary = new PineconeLibraryImpl();
