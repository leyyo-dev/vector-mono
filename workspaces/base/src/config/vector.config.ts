import { Config, Field } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `VectorConfig`. */
export const VECTOR_CONFIG = FQN.of('VectorConfig');

/**
 * The settings of every vector store of the process, `VECTOR_*`: operations force the open at
 * start without code. It wins over the same key of a store's own config (`VECTOR_QDRANT_EAGER`)
 * and over its `.configure(...)`.
 */
@Config(VECTOR_CONFIG, { prefix: 'VECTOR' })
export class VectorConfig {
  /**
   * `VECTOR_EAGER`: every vector store opens at start; when unset each store's own `eager` decides
   * (off by default: a store opens on its first call; on for the memory store).
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
}
