import { DeveloperError } from '@leyyo/core';
import type * as AwsModule from '@aws-sdk/client-s3vectors';

/**
 * The module of `@aws-sdk/client-s3vectors`, loaded when a store opens: an application whose S3 Vectors stores never
 * open never loads it.
 */
interface AwsLibrary {
  /** The module once it was loaded; `undefined` before. */
  readonly loaded: typeof AwsModule | undefined;
  /** Loads the module once; a failed load is tried again by the next call. */
  load(): Promise<typeof AwsModule>;
  /**
   * The module, loaded by the open of a store.
   * @throws {DeveloperError} `leyyo.vector.aws.not-loaded` before a store opened.
   */
  module(): typeof AwsModule;
}

class AwsLibraryImpl implements AwsLibrary {
  private _module: Promise<typeof AwsModule> | undefined;
  private _loaded: typeof AwsModule | undefined;

  get loaded(): typeof AwsModule | undefined {
    return this._loaded;
  }

  load(): Promise<typeof AwsModule> {
    this._module ??= import('@aws-sdk/client-s3vectors').then(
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

  module(): typeof AwsModule {
    if (this._loaded === undefined) {
      throw new DeveloperError(
        'leyyo.vector.aws.not-loaded',
        'The S3 Vectors library is loaded when a store opens',
        {
          hint: 'The driver loads `@aws-sdk/client-s3vectors` in its open, so importing the driver loads nothing.',
          fix: 'Use the library only on an open store (in open or after it).',
        },
      );
    }
    return this._loaded;
  }
}

/** The module of `@aws-sdk/client-s3vectors`, loaded on its first use. */
export const awsLibrary: AwsLibrary = new AwsLibraryImpl();
