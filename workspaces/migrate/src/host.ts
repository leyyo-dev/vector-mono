import { config, developerWarnings, Injectable, logger, OnBootstrap, tasks } from '@leyyo/core';
import { VectorHost, vectors, type VectorBase } from '@leyyo/vector';
import { migrateHooks } from '@leyyo/migrate';
import { vectorMigrate } from './area.ts';
import { VectorMigrateConfig, VectorSeedConfig } from './config.ts';

/** The longest timeout a Node.js timer takes: the hooks wait as long as the steps take. */
const MAX_TIMER_MS = 2_147_483_647;

const log = logger.named('leyyo.vector-migrate.VectorLateSources');

/**
 * Says which connections missed a pass of the start: the migrations and the seeds run once each, at
 * bootstrap, over the connections attached by then, and one attached after a pass (inside a later
 * hook, or while the application runs) gets none of it. Nothing runs for it here; it is warned of,
 * once per connection (`leyyo.vector.migrate.late-source`, record-39).
 */
class VectorLateSources {
  /** Whether the migrate pass of this start ran. */
  private _isMigrated = false;
  /** Whether the seed pass of this start ran. */
  private _isSeeded = false;

  /**
   * A start begins: no pass ran yet, and the pool tells of every connection attached from now on
   * (`observe` of its watch, after `VectorHost` took it). `VectorHost` ends it as it stops.
   */
  begin(): void {
    this._isMigrated = false;
    this._isSeeded = false;
    vectors.$leyyo.watch.observe(this._warn, (e) => {
      log.error('The warning of a vector store attached after the start failed', e);
    });
  }

  /** The migrate pass ran: a connection attached from now on gets no migrations by itself. */
  migrated(): void {
    this._isMigrated = true;
  }

  /** The seed pass ran: a connection attached from now on gets no seeds by itself. */
  seeded(): void {
    this._isSeeded = true;
  }

  /**
   * Says once per connection which steps of the start one attached after their pass did not get;
   * nothing is run and nothing is opened for it. A field, so the same function observes once
   * however often the host starts.
   */
  private readonly _warn = (connection: VectorBase): void => {
    const skipped = [
      ...(this._isMigrated && config.get(VectorMigrateConfig).onStart ? ['migrations'] : []),
      ...(this._isSeeded && config.get(VectorSeedConfig).onStart ? ['seeds'] : []),
    ];
    if (skipped.length === 0) {
      // Its pass is still to come, or nothing runs at start (the check alone is not worth it).
      return;
    }
    developerWarnings.warn(
      'leyyo.vector.migrate.late-source',
      `The vector store ${connection.name} (${connection.tech}) was attached after the start ran its ${skipped.join(' and ')}: they did not run for it`,
      {
        connection: connection.name,
        driver: connection.tech,
        skipped,
        hint: 'The steps of the start (VECTOR_MIGRATE_ON_START, VECTOR_SEED_ON_START) run once, at bootstrap, for the connections attached by then; one attached after a pass gets none of it, and nothing counted its pending steps: that needs its history, so an open connection.',
        fix: `Call await vectorMigrate.migrate(['--${connection.tech}', '${connection.name}']) (and vectorMigrate.seed with the same arguments) after the attach, or attach it before the start runs the steps (@OnBootstrap({ before: [VectorHost] })).`,
      },
    );
  };
}

const vectorLateSources = new VectorLateSources();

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
   * against the history otherwise. One pass: a connection attached after it gets no migrations in
   * this start, and a developer warning says so (`leyyo.vector.migrate.late-source`).
   */
  @OnBootstrap({ after: [VectorHost], timeoutMs: MAX_TIMER_MS })
  async migrate(): Promise<void> {
    if (tasks.isTask) {
      return;
    }
    vectorLateSources.begin();
    const options = config.get(VectorMigrateConfig);
    if (options.onStart) {
      await vectorMigrate.migrate();
    } else if (options.shouldCheck) {
      await vectorMigrate.check();
    }
    vectorLateSources.migrated();
  }
}

/**
 * Applies the seeds of `DEPLOY_ENV` at the end of bootstrap when `VECTOR_SEED_ON_START` is on:
 * after the migrations and every other bootstrap hook (but the seeds of the other areas), before the
 * ready stage. A run of `leyyo run` skips it. Joins the application when the package is imported.
 */
@Injectable()
export class VectorSeedHost {
  /**
   * Applies the pending seeds of every attached connection, when asked to. One pass: a connection
   * attached after it gets no seeds, and the same developer warning says so.
   */
  @OnBootstrap(migrateHooks.seedHook(() => VectorSeedHost, MAX_TIMER_MS))
  async seed(): Promise<void> {
    if (tasks.isTask) {
      return;
    }
    if (config.get(VectorSeedConfig).onStart) {
      await vectorMigrate.seed();
    }
    vectorLateSources.seeded();
  }
}
