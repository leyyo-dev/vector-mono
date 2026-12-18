import { config, Injectable, OnBootstrap, tasks } from '@leyyo/core';
import { VectorHost } from '@leyyo/vector';
import { migrateHooks } from '@leyyo/migrate';
import { vectorMigrate } from './area.ts';
import { VectorMigrateConfig, VectorSeedConfig } from './config.ts';

/** The longest timeout a Node.js timer takes: the hooks wait as long as the steps take. */
const MAX_TIMER_MS = 2_147_483_647;

/**
 * Applies the migrations at bootstrap when `VECTOR_MIGRATE_ON_START` is on: after `VectorHost`
 * registered the connections, before the ready stage. A store with migrations opens there, at
 * start, on its first call (its history), also one that is not eager; a store
 * without migrations stays for its own first call. With it off, it checks them
 * instead (`VECTOR_MIGRATE_SHOULD_CHECK`, on by default): a step the history has and the code
 * does not is a warning, so a pod of an older image says its schema is ahead of it. A run of
 * `leyyo run` skips both. Joins the
 * application when the package is imported.
 */
@Injectable()
export class VectorMigrateHost {
  /**
   * Applies the pending migrations of every attached connection, when asked to; checks them
   * against the history otherwise.
   */
  @OnBootstrap({ after: [VectorHost], timeoutMs: MAX_TIMER_MS })
  async migrate(): Promise<void> {
    if (tasks.isTask) {
      return;
    }
    const options = config.get(VectorMigrateConfig);
    if (options.onStart) {
      await vectorMigrate.migrate();
    } else if (options.shouldCheck) {
      await vectorMigrate.check();
    }
  }
}

/**
 * Applies the seeds of `DEPLOY_ENV` at the end of bootstrap when `VECTOR_SEED_ON_START` is on:
 * after the migrations and every other bootstrap hook (but the seeds of the other areas), before the
 * ready stage. A run of `leyyo run` skips it. Joins the application when the package is imported.
 */
@Injectable()
export class VectorSeedHost {
  /** Applies the pending seeds of every attached connection, when asked to. */
  @OnBootstrap(migrateHooks.seedHook(() => VectorSeedHost, MAX_TIMER_MS))
  async seed(): Promise<void> {
    if (!tasks.isTask && config.get(VectorSeedConfig).onStart) {
      await vectorMigrate.seed();
    }
  }
}
