import {
  dataSourcePools,
  DeveloperError,
  type DataSourceClass,
  type DataSourcePool,
} from '@leyyo/core';
import type { VectorBase } from './base.ts';
import { vectorHooks, type VectorHook } from './hooks.ts';

/**
 * A class of vector stores, abstract ones included. Only its prototype and name are needed, so
 * classes with a protected constructor (every driver) fit too.
 */
export type VectorBaseClass<D extends VectorBase> = DataSourceClass<D>;

/**
 * The vector stores of the process, by name: the pool of `@leyyo/core`.
 * A read attaches the setups left without `.attach()` first.
 */
export type VectorPool = DataSourcePool<VectorBase, VectorHook>;

/** The vector stores of the process: `vectors.get('docs')`. */
export const vectors: VectorPool = dataSourcePools.create<VectorBase, VectorHook>({
  hooks: vectorHooks,
  resetKey: 'leyyo.vector.vectors',
  errors: {
    notFound: (name) =>
      new DeveloperError('leyyo.vector.not-found', 'No vector store of this name', {
        name,
        hint: 'vectors.get(...) finds only the stores of the setups created in the process; the default name is main.',
        fix: `Create the setup before reading it, e.g. VectorQdrant.named('${name}').configure(...), or ask for the name of a setup that exists.\nUse vectors.find('${name}') when the store is optional.`,
      }),
    wrongClass: (name, expected, found) =>
      new DeveloperError(
        'leyyo.vector.wrong-class',
        'The vector store of this name is of another class',
        {
          name,
          expected,
          actual: found.constructor.name,
          hint: 'vectors.get(Class, name) checks that the store of the name is of that class (or a subclass).',
          fix: `Ask for the class the "${name}" store was created with, vectors.get(${found.constructor.name}, '${name}'), or for the name of a ${expected} store.\nUse vectors.get('${name}') when the base API is enough.`,
        },
      ),
    duplicateName: (store) =>
      new DeveloperError(
        'leyyo.vector.duplicate-name',
        'A vector store of this name is already attached',
        {
          name: store.name,
          hint: 'A store name is unique in the process; vectors.get(name) and @InjectVector(name) find one store by it.',
          fix: `Give each setup its own name, e.g. VectorQdrant.named('${store.name}') once and VectorQdrant.named('other-name') for the second store.`,
        },
      ),
  },
});
