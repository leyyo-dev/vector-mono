import { DeveloperError } from '@leyyo/core';
import type * as MilvusModule from '@zilliz/milvus2-sdk-node';

/**
 * The module of `@zilliz/milvus2-sdk-node`, loaded when a store opens: an application whose Milvus stores never
 * open never loads it.
 */
interface MilvusLibrary {
  /** The module once it was loaded; `undefined` before. */
  readonly loaded: typeof MilvusModule | undefined;
  /** Loads the module once; a failed load is tried again by the next call. */
  load(): Promise<typeof MilvusModule>;
  /**
   * The module, loaded by the open of a store.
   * @throws {DeveloperError} `leyyo.vector.milvus.not-loaded` before a store opened.
   */
  module(): typeof MilvusModule;
}

class MilvusLibraryImpl implements MilvusLibrary {
  private _module: Promise<typeof MilvusModule> | undefined;
  private _loaded: typeof MilvusModule | undefined;

  get loaded(): typeof MilvusModule | undefined {
    return this._loaded;
  }

  load(): Promise<typeof MilvusModule> {
    this._module ??= import('@zilliz/milvus2-sdk-node').then(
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

  module(): typeof MilvusModule {
    if (this._loaded === undefined) {
      throw new DeveloperError(
        'leyyo.vector.milvus.not-loaded',
        'The Milvus library is loaded when a store opens',
        {
          hint: 'The driver loads `@zilliz/milvus2-sdk-node` in its open, so importing the driver loads nothing.',
          fix: 'Use the library only on an open store (in open or after it).',
        },
      );
    }
    return this._loaded;
  }
}

/** The module of `@zilliz/milvus2-sdk-node`, loaded on its first use. */
export const milvusLibrary: MilvusLibrary = new MilvusLibraryImpl();
