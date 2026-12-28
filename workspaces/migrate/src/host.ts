import { config, developerWarnings, Injectable, OnBootstrap, OnVerify } from '@leyyo/core';
import { VectorHost, vectors } from '@leyyo/vector';
import { createStartRuns, migrateHooks } from '@leyyo/migrate';
import { vectorArea } from './area.ts';
import { VectorMigrateConfig, VectorSeedConfig } from './config/migrate.config.ts';

/** The longest timeout a Node.js timer takes: the hooks wait as long as the steps take. */
const MAX_TIMER_MS = 2_147_483_647;

/** The steps of the start, store by store; nothing runs in a task. */
const vectorStartRuns = createStartRuns({
  area: vectorArea,
  label: 'vector store',
  watch: vectors.$leyyo.watch,
  migrate: () => config.get(VectorMigrateConfig),
  seed: () => config.get(VectorSeedConfig),
  warn: (message, params) => {
    developerWarnings.warn('leyyo.vector.migrate.late.source', message, params);
  },
});

/**
 * Applies the migrations at bootstrap when `VECTOR_MIGRATE_ON_START` is on: after `VectorHost`
 * registered the stores, before the ready stage. A store with steps opens here, on the first call
 * of its run (also one that is not eager); one without steps stays as it is. With it off, it checks
 * them instead (`VECTOR_MIGRATE_SHOULD_CHECK`, on by default): a step the history has and the code
 * does not is a warning, so a pod of an older image says its schema is ahead of it. A store
 * attached after it ran gets the same during the start: one attached inside a later bootstrap hook
 * before the seeds, at the end of bootstrap; one attached inside a ready hook at `verify`, before
 * the application counts as running. One attached while the application runs gets none: the
 * application calls `vectorMigrate.migrate(['--<tech>', name])` itself, and a developer warning
 * says so once per store (`leyyo.vector.migrate.late.source`). A run of `leyyo run` skips all of
 * it; the task does its own work. Joins the application when the package is imported.
 */
@Injectable()
export class VectorMigrateHost {
  /**
   * Applies the pending migrations of every attached store, when asked to; checks them against the
   * history otherwise.
   * @throws {BaseError} the error of a required store that cannot open, or of a failing step, which
   * stops the start.
   */
  @OnBootstrap({ after: [VectorHost], timeoutMs: MAX_TIMER_MS })
  async migrate(): Promise<void> {
    await vectorStartRuns.migrate();
  }

  /**
   * Applies the pending migrations, then the pending seeds, of the stores attached inside a ready
   * hook, after every ready hook, and ends the steps of the start; a failing one stops the start,
   * as at bootstrap.
   * @throws {BaseError} the errors of `migrate`.
   */
  @OnVerify({ after: [VectorHost], timeoutMs: MAX_TIMER_MS })
  async finish(): Promise<void> {
    await vectorStartRuns.finish();
  }
}

/**
 * Applies the seeds of `DEPLOY_ENV` at the end of bootstrap when `VECTOR_SEED_ON_START` is on:
 * after the migrations and every other bootstrap hook (but the seeds of the other areas), before
 * the ready stage. A store attached inside a bootstrap hook after `VectorMigrateHost` ran is
 * migrated here first, whether the seeds are on or not. A run of `leyyo run` skips it. Joins the
 * application when the package is imported.
 */
@Injectable()
export class VectorSeedHost {
  /**
   * Applies the pending migrations of the stores attached since `VectorMigrateHost` ran, then the
   * pending seeds of every attached store, when asked to; the stores with steps open for it.
   * @throws {BaseError} the error of a required store that cannot open, or of a failing step, which
   * stops the start.
   */
  @OnBootstrap(migrateHooks.seedHook(() => VectorSeedHost, MAX_TIMER_MS))
  async seed(): Promise<void> {
    await vectorStartRuns.seed();
  }
}
