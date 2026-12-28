import { Config, Field, Sealed } from '@leyyo/core';
import type { VectorOptions } from '@leyyo/vector';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `VectorFaissConfig`, its token in `.configure(...)`. */
export const VECTOR_FAISS_CONFIG = FQN.of('VectorFaissConfig');

/** The options of a Faiss store. */
export interface VectorFaissOptions extends VectorOptions {
  /**
   * The folder that keeps the collections, one JSON file each, read at connect, written after a
   * change (`saveIntervalMs`) and at close; in memory only when missing.
   */
  readonly folder?: string | undefined;
  /**
   * How long after a change the changed collections are written to the folder, in milliseconds:
   * the most writes a crash can lose. `VECTOR_FAISS_DEFAULT_SAVE_INTERVAL_MS` (60000) when
   * missing; `0` writes only at close.
   */
  readonly saveIntervalMs?: number | undefined;
}

/** The default of `saveIntervalMs`: a minute, so a crash loses at most the writes of the last one. */
export const VECTOR_FAISS_DEFAULT_SAVE_INTERVAL_MS = 60_000;

/**
 * The config of a Faiss store, `VECTOR_FAISS_*`, read only when a store uses it
 * (`.configure(VECTOR_FAISS_CONFIG)`).
 */
@Config(VECTOR_FAISS_CONFIG, { prefix: 'VECTOR_FAISS', onDemand: true })
export class VectorFaissConfig implements VectorFaissOptions {
  /** `VECTOR_FAISS_FOLDER`: the folder of the collections; in memory only when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  folder: string | undefined;
  /** `VECTOR_FAISS_TIMEOUT_MS`: how long a call may take; 5 minutes when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  timeoutMs: number | undefined;
  /**
   * `VECTOR_FAISS_EAGER`: the store opens at start; off when missing (it opens on its first call).
   * `VECTOR_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /**
   * `VECTOR_FAISS_SAVE_INTERVAL_MS`: how long after a change the collections are written; 60000
   * when missing, `0` to write only at close.
   */
  @Field('leyyo.core.Integer | undefined')
  saveIntervalMs: number | undefined;
}
