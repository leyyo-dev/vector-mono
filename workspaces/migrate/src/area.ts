import {
  createStepBooks,
  migrateRunner,
  type MigrateArea,
  type MigrateCheck,
  type MigrateReport,
} from '@leyyo/migrate';
import { vectors, type VectorBase } from '@leyyo/vector';
import { VectorMigrateTarget } from './migrate-target.ts';

const books = createStepBooks<VectorBase>('vector');

/**
 * The migrations of the vector stores, written in code:
 * `vectorMigrations.define({ connection, version, name, up })`: collections, and the records
 * embedded again into a new collection when the model changes.
 */
export const vectorMigrations = books.migrations;

/**
 * The seeds of the vector stores, written in code:
 * `vectorSeeds.define({ connection, environments, version, name, run })`.
 */
export const vectorSeeds = books.seeds;

/**
 * The search area of `@leyyo/migrate`: the attached stores of `@leyyo/search` and their steps in
 * code (an store has no files of statements), under the lock of `migrateLock` per store, or from
 * one task on an store without markers.
 */
export const vectorArea: MigrateArea<VectorBase, VectorBase> = {
  area: 'vector',
  migrations: vectorMigrations,
  seeds: vectorSeeds,
  /** The attached vector stores. */
  connections: () => vectors.list(),
  /** The target of an store: its lock, its history and how a step runs. */
  target: (store) => new VectorMigrateTarget(store),
};

/** Runs the migrations and the seeds of the attached vector stores. */
export interface VectorMigrate {
  /**
   * Applies the pending migrations: of the stores `args` names (`--<tech> [name]`, repeated; the
   * name `main` when it is left out), or of every attached store that has migrations.
   * @throws {DeveloperError} the developer errors of `migrateRunner.run` of `@leyyo/migrate`,
   * `leyyo.vector.migrate.task-only` on an store without markers outside a task.
   * @throws {MigrateLockTimeoutError} when another process held an store's lock too long.
   * @throws {BaseError} the error of a failing step; the steps before it stay applied.
   */
  migrate(args?: readonly string[]): Promise<readonly MigrateReport[]>;
  /**
   * Applies the pending seeds of `DEPLOY_ENV`, selected as `migrate` selects.
   * @throws {DeveloperError} the developer errors of `migrate`.
   * @throws {BaseError} the error of a failing step; the steps before it stay applied.
   */
  seed(args?: readonly string[]): Promise<readonly MigrateReport[]>;
  /**
   * Checks the migrations of every attached store that has some against its history, without
   * the lock: a step the history has and the code does not is logged as a warning (`The history
   * has steps the code does not`). `VectorMigrateHost` runs it at bootstrap where the migrations
   * do not run. A history that cannot be read is logged at `debug` and skipped.
   * @throws {DeveloperError} the developer errors of the steps (`leyyo.migrate.duplicate-version`).
   */
  check(): Promise<readonly MigrateCheck[]>;
}

class VectorMigrateImpl implements VectorMigrate {
  migrate(args: readonly string[] = []): Promise<readonly MigrateReport[]> {
    return migrateRunner.run(vectorArea, 'migration', args);
  }

  seed(args: readonly string[] = []): Promise<readonly MigrateReport[]> {
    return migrateRunner.run(vectorArea, 'seed', args);
  }

  check(): Promise<readonly MigrateCheck[]> {
    return migrateRunner.check(vectorArea, 'migration');
  }
}

/** The migrations and the seeds of the attached vector stores. */
export const vectorMigrate: VectorMigrate = new VectorMigrateImpl();

// `leyyo run vector.migrate` and `leyyo run vector.seed` (`leyyo migrate vector`).
migrateRunner.defineTasks(vectorArea);
