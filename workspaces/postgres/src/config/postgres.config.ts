import { Config, Field, Sealed } from '@leyyo/core';
import { SqlPostgresConfig, type SqlPostgresOptions } from '@leyyo/sql-postgres';
import type { VectorOptions } from '@leyyo/vector';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `VectorPostgresConfig`, its token in `.configure(...)`. */
export const VECTOR_POSTGRES_CONFIG = FQN.of('VectorPostgresConfig');

/**
 * The options of a PostgreSQL vector store: those of the connection of `@leyyo/sql-postgres` it
 * runs on, and where its collection tables are.
 */
export interface VectorPostgresOptions extends SqlPostgresOptions, VectorOptions {
  /** The schema of the collection tables; `public` when missing. */
  readonly schema?: string | undefined;
}

/**
 * The config of a PostgreSQL vector store, `VECTOR_POSTGRES_*`, read only when a store uses it
 * (`.configure(VECTOR_POSTGRES_CONFIG)`). It is `SqlPostgresConfig` under its own prefix: a key that
 * is not set falls back to `SQL_POSTGRES_*` (after pg's own aliases), except the password, which is
 * a secret (`VECTOR_POSTGRES_PASSWORD` is set on its own).
 */
@Config(VECTOR_POSTGRES_CONFIG, {
  prefix: 'VECTOR_POSTGRES',
  onDemand: true,
  fallback: 'SQL_POSTGRES',
})
export class VectorPostgresConfig extends SqlPostgresConfig implements VectorPostgresOptions {
  /** `VECTOR_POSTGRES_SCHEMA`: the schema of the collection tables; `public` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  schema: string | undefined;
  /** `VECTOR_POSTGRES_TIMEOUT_MS`: how long a call may take; 5 minutes when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  timeoutMs: number | undefined;
  /**
   * `VECTOR_POSTGRES_EAGER`: the store opens at start; off when missing (it opens on its first call).
   * `VECTOR_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  override eager: boolean | undefined = undefined;
}
