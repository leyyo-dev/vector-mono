import { Config, Field, Sealed } from '@leyyo/core';
import type { VectorOptions } from '@leyyo/vector';

/** The FQN of `VectorFaissConfig`, its token in `.configure(...)`. */
export const VECTOR_FAISS_CONFIG = 'leyyo.vector.faiss.VectorFaissConfig';

/** The options of a Faiss store. */
export interface VectorFaissOptions extends VectorOptions {
  /**
   * The folder that keeps the collections, one JSON file each, read at connect and written at
   * close; in memory only when missing.
   */
  readonly folder?: string | undefined;
}

/**
 * The config of a Faiss store, `VECTOR_FAISS_*`, read only when a store uses it
 * (`.configure(VECTOR_FAISS_CONFIG)`).
 */
@Config(VECTOR_FAISS_CONFIG, { prefix: 'VECTOR_FAISS', onDemand: true })
export class VectorFaissConfig implements VectorFaissOptions {
  /** `VECTOR_FAISS_FOLDER`: the folder of the collections; in memory only when missing. */
  @Field('text | undefined') @Sealed() folder: string | undefined;
  /** `VECTOR_FAISS_TIMEOUT_MS`: how long a call may take; 5 minutes when missing, `0` for no limit. */
  @Field('integer | undefined') timeoutMs: number | undefined;
}
