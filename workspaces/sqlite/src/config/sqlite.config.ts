import { Config, Field } from '@leyyo/core';
import { SqlSqliteConfig, type SqlSqliteOptions } from '@leyyo/sql-sqlite';
import type { VectorOptions } from '@leyyo/vector';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `VectorSqliteConfig`, its token in `.configure(...)`. */
export const VECTOR_SQLITE_CONFIG = FQN.of('VectorSqliteConfig');

/** The options of a SQLite vector store: those of the connection of `@leyyo/sql-sqlite` it runs on. */
export interface VectorSqliteOptions extends SqlSqliteOptions, VectorOptions {}

/**
 * The config of a SQLite vector store, `VECTOR_SQLITE_*`, read only when a store uses it
 * (`.configure(VECTOR_SQLITE_CONFIG)`). It is `SqlSqliteConfig` under its own prefix: a key that is
 * not set falls back to `SQL_SQLITE_*`.
 */
@Config(VECTOR_SQLITE_CONFIG, {
  prefix: 'VECTOR_SQLITE',
  onDemand: true,
  fallback: 'SQL_SQLITE',
})
export class VectorSqliteConfig extends SqlSqliteConfig implements VectorSqliteOptions {
  /** `VECTOR_SQLITE_TIMEOUT_MS`: how long a call may take; 5 minutes when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  timeoutMs: number | undefined;
  /**
   * `VECTOR_SQLITE_EAGER`: the store opens at start; off when missing (it opens on its first call).
   * `VECTOR_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  override eager: boolean | undefined = undefined;
}
