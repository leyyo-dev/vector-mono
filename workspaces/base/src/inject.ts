import { builtin, registry } from '@leyyo/core';
import type { VectorStore } from './store.ts';
import { vectors, type VectorStoreClass } from './pool.ts';

/** What `@InjectVector` was given. */
interface InjectVectorOptions {
  readonly cls?: VectorStoreClass<VectorStore>;
  readonly name?: string;
}

const injectVectorDef = builtin('leyyo.vector.InjectVector', () =>
  registry.define<InjectVectorOptions>({
    fqn: 'leyyo.vector.InjectVector',
    targets: ['accessor'],
    category: 'di',
    tags: ['vector'],
    replace: ({ cls, name }) => ({
      get: (): VectorStore => (cls === undefined ? vectors.get(name) : vectors.get(cls, name)),
    }),
  }),
);

/** The accessor decorator of `@InjectVector`. */
type VectorAccessorDecorator<T> = <This>(
  target: ClassAccessorDecoratorTarget<This, T>,
  context: ClassAccessorDecoratorContext<This, T>,
) => ClassAccessorDecoratorResult<This, T>;

/**
 * Injects a vector store of the pool, read on every access, so the order of setup and
 * bootstrap does not matter: `@InjectVector('docs') accessor store!: VectorStore`, typed with
 * `@InjectVector(QdrantVectorStore, 'docs') accessor qdrant!: QdrantVectorStore`. Without a name it is
 * `default`; a missing connection, or one of another class, throws on access.
 */
export const InjectVector = injectVectorDef.factory(
  <D extends VectorStore = VectorStore>(
    clsOrName?: VectorStoreClass<D> | string,
    name?: string,
  ): VectorAccessorDecorator<D> => {
    const options: InjectVectorOptions =
      typeof clsOrName === 'string'
        ? { name: clsOrName }
        : clsOrName === undefined
          ? {}
          : { cls: clsOrName, ...(name === undefined ? {} : { name }) };
    return injectVectorDef.decorate(options) as unknown as VectorAccessorDecorator<D>;
  },
);
