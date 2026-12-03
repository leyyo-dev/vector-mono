import { Config, Field } from '@leyyo/core';

/** The FQN of `VectorMigrateConfig`. */
export const VECTOR_MIGRATE_CONFIG = 'leyyo.vector.migrate.VectorMigrateConfig';

/** The FQN of `VectorSeedConfig`. */
export const VECTOR_SEED_CONFIG = 'leyyo.vector.migrate.VectorSeedConfig';

/** Whether the migrations of the vector stores run at start, `VECTOR_MIGRATE_*`. */
@Config(VECTOR_MIGRATE_CONFIG, { prefix: 'VECTOR_MIGRATE' })
export class VectorMigrateConfig {
  /**
   * `VECTOR_MIGRATE_ON_START` (`leyyo start --migrate`): applies the pending migrations of every
   * attached vector store at bootstrap, once it is open and before anything serves.
   */
  @Field('boolean')
  onStart = false;
}

/** Whether the seeds of the vector stores run at start, `VECTOR_SEED_*`. */
@Config(VECTOR_SEED_CONFIG, { prefix: 'VECTOR_SEED' })
export class VectorSeedConfig {
  /**
   * `VECTOR_SEED_ON_START` (`leyyo start --seed`): applies the pending seeds of `DEPLOY_ENV` on
   * every attached vector store at the end of bootstrap, after the migrations, before anything
   * serves.
   */
  @Field('boolean')
  onStart = false;
}
