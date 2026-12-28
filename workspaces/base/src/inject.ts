import { builtin, connections, registry } from '@leyyo/core';
import type { VectorBase } from './base.ts';
import { vectors, type VectorBaseClass } from './pool.ts';
import { FQN } from './leyyo/namespace.ts';

/** What `@InjectVector` was given. */
interface InjectVectorOptions {
  readonly cls?: VectorBaseClass<VectorBase>;
  readonly name?: string;
}

const injectVectorDef = builtin(FQN.of('InjectVector'), () =>
  registry.define<InjectVectorOptions, 'accessor'>({
    fqn: FQN.of('InjectVector'),
    targets: ['accessor'],
    category: 'di',
    tags: ['vector'],
    replace: ({ cls, name }) => ({
      get(this: object): VectorBase {
        const store = cls === undefined ? vectors.get(name) : vectors.get(cls, name);
        // The class that injects it uses it (`usedBy` of /infra/ready).
        connections.find('vector', store.name)?.use(this.constructor.name);
        return store;
      },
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
 * bootstrap does not matter: `@InjectVector('docs') accessor store!: VectorBase`, typed with
 * `@InjectVector(VectorQdrant, 'docs') accessor qdrant!: VectorQdrant`. Without a name it is
 * `main`; a missing connection, or one of another class, throws on access.
 */
export const InjectVector = injectVectorDef.factory(
  <D extends VectorBase = VectorBase>(
    clsOrName?: VectorBaseClass<D> | string,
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
