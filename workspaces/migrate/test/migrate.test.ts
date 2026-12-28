import { afterEach, beforeEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  config,
  OnBootstrap,
  OnReady,
  Injectable,
  logger,
  connections,
  developerWarnings,
  Logger,
  tasks,
  type DeveloperError,
  type HookSet,
} from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  VectorHost,
  vectors,
  type VectorBase,
  type VectorHook,
  type VectorMemoryOptions,
  type VectorSettings,
  VectorUnavailableError,
} from '@leyyo/vector';
import { VectorMemory, VectorMemorySetup } from '@leyyo/vector/testing';
import { locks } from '@leyyo/lock';
import { fakeLockClock } from '@leyyo/lock-testing';
import {
  VECTOR_MIGRATE_HISTORY_KEY,
  VECTOR_MIGRATE_COLLECTION,
  vectorMigrate,
  VectorMigrateHost,
  VectorMigrateTarget,
  VectorSeedHost,
  vectorMigrations,
  vectorSeeds,
} from '@leyyo/vector-migrate';

/** A memory store without records, as Qdrant or Pinecone are. */
class PlainMemory extends VectorMemory {
  protected override readonly keepsMarkersInProcess: boolean = false;

  static override create(name?: string): VectorMemorySetup {
    return new VectorMemorySetup(
      name,
      (settings, n, _library, hooks) => new PlainMemory(n, settings, hooks),
      undefined,
    );
  }

  protected constructor(
    name: string,
    settings: VectorSettings<VectorMemoryOptions, VectorMemoryOptions>,
    hooks?: HookSet<VectorHook>,
  ) {
    super(name, settings, hooks);
  }
}

/** An open memory store: the product embeddings of Velo. */
async function embeddings(name?: string, plain = false): Promise<VectorBase> {
  const store = (plain ? PlainMemory : VectorMemory).create(name).configure({}).attach();
  await store.connect();
  return store;
}

/** A migration that makes the products index and notes it ran. */
function productsMigration(ran: string[], version = 1): void {
  vectorMigrations.define({
    connection: 'main',
    version,
    name: `products-${String(version)}`,
    up: async (store) => {
      await store.createCollection(`products_v${String(version)}`, { dimension: 3 });
      ran.push(String(version));
    },
  });
}

beforeEach(() => {
  config.load({ sources: [testTool.source({ DEPLOY_ENV: 'test' }, 'env')] });
  locks.attachMemory();
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await Promise.allSettled(vectors.list().map((e) => e.close()));
  vectors.$testReset();
  vectorMigrations.$testReset();
  vectorSeeds.$testReset();
  connections.$testReset();
  config.$testReset();
  locks.$testReset();
});

describe('a store with markers', () => {
  test('[vector-t133] steps run once, by version, recorded in the history marker', async () => {
    const store = await embeddings();
    const ran: string[] = [];
    productsMigration(ran, 2);
    productsMigration(ran, 1);
    const [report] = await vectorMigrate.migrate();
    assert.equal(report?.area, 'vector');
    testMatch.same(ran, ['1', '2']);
    testMatch.same((await vectorMigrate.migrate())[0]?.applied, []);
    assert.equal(await store.hasCollection('products_v2'), true);
    const history = JSON.parse(
      (await store.getMarker(VECTOR_MIGRATE_HISTORY_KEY)) ?? '{}',
    ) as Record<string, { name: string }>;
    testMatch.same(Object.keys(history).sort(), ['migration:1', 'migration:2']);
    // The lock is freed after the run.
    assert.notEqual(await locks.tryAcquire('migrate:memory/main'), undefined);
  });

  test('[vector-t234] the run holds migrate:<tech>/<name> of the lock store: it waits for another pod, and takes the lock of a dead one once its lease ends', async () => {
    locks.$testReset();
    const clock = fakeLockClock(1_000_000);
    locks.attachMemory('main', { clock });
    await embeddings();
    // A pod that died while it held the lock: its lease is never renewed.
    assert.notEqual(await locks.tryAcquire('migrate:memory/main', { leaseMs: 90_000 }), undefined);
    const ran: string[] = [];
    productsMigration(ran);
    const run = vectorMigrate.migrate();
    await sleep(100);
    testMatch.same(ran, []);
    clock.advance(90_001);
    await run;
    testMatch.same(ran, ['1']);
  });

  test('[vector-t135] seeds of DEPLOY_ENV on the stores named, and the tasks of the area', async () => {
    await embeddings();
    await embeddings('reviews');
    const seeded: string[] = [];
    vectorSeeds.define({
      connection: 'reviews',
      environments: ['test'],
      version: 1,
      name: 'demo-reviews',
      run: (store) => {
        seeded.push(store.name);
        return Promise.resolve();
      },
    });
    const reports = await vectorMigrate.seed(['--memory', 'reviews']);
    assert.equal(reports.length, 1);
    testMatch.same(seeded, ['reviews']);
    assert.ok(tasks.find('vector.migrate') !== undefined);
    assert.ok(tasks.find('vector.seed') !== undefined);
  });
});

describe('a store without markers', () => {
  test('[vector-t136] runs only from a task; the history is a record of leyyo_migrations', async () => {
    const store = await embeddings(undefined, true);
    assert.equal(store.hasMarkers, false);
    const ran: string[] = [];
    productsMigration(ran);
    const refused = await testTool.rejectionOf(vectorMigrate.migrate());
    assert.equal((refused as DeveloperError).code, 'leyyo.vector.migrate.task-only');
    testMatch.same(ran, []);
    vi.spyOn(tasks, 'isTask', 'get').mockReturnValue(true);
    const [report] = await vectorMigrate.migrate();
    testMatch.same(
      report?.applied.map((a) => a.name),
      ['products-1'],
    );
    testMatch.same((await vectorMigrate.migrate())[0]?.applied, []);
    const [history] = await store.get(VECTOR_MIGRATE_COLLECTION, ['history']);
    const steps = history?.metadata?.['steps'];
    assert.ok(typeof steps === 'string');
    assert.ok(steps.includes('"migration:1"'));
  });
});

/** A memory store that cannot open while its name is in `FlakyMemory.down`: a server that is down. */
class FlakyMemory extends VectorMemory {
  static readonly down = new Set<string>();

  static override create(name?: string): VectorMemorySetup {
    return new VectorMemorySetup(
      name,
      (settings, n, _library, hooks) => new FlakyMemory(n, settings, hooks),
      undefined,
    );
  }

  protected constructor(
    name: string,
    settings: VectorSettings<VectorMemoryOptions, VectorMemoryOptions>,
    hooks: HookSet<VectorHook> | undefined,
  ) {
    super(name, settings, hooks);
  }

  protected override open(): ReturnType<VectorMemory['open']> {
    return FlakyMemory.down.has(this.name)
      ? Promise.reject(
          new VectorUnavailableError({ connection: this.name, driver: this.tech, op: 'connect' }),
        )
      : super.open();
  }
}

describe('migrations at start', () => {
  test('[vector-t250] without VECTOR_MIGRATE_ON_START the host reads the history without the lock and warns of steps the code lacks; a missing history stays missing', async () => {
    const store = await embeddings();
    const plain = await embeddings('plain', true);
    const ran: string[] = [];
    productsMigration(ran);
    const warn = vi.fn();
    vi.spyOn(Logger.prototype as unknown as Record<'warn', unknown>, 'warn', 'get').mockReturnValue(
      warn,
    );
    // No history yet: nothing to warn about, nothing applied, nothing created.
    await new VectorMigrateHost().migrate();
    testMatch.same(ran, []);
    assert.equal(warn.mock.calls.length, 0);
    assert.equal(await store.getMarker(VECTOR_MIGRATE_HISTORY_KEY), undefined);
    testMatch.same(await new VectorMigrateTarget(plain).applied(), []);
    assert.equal(await plain.hasCollection(VECTOR_MIGRATE_COLLECTION), false);
    productsMigration(ran, 2);
    await vectorMigrate.migrate(['--memory']);
    // A pod of an older image knows step 1 only; another pod holds the lock, which the check
    // does not wait for.
    vectorMigrations.$testReset();
    productsMigration(ran);
    await locks.tryAcquire('migrate:memory/main', { leaseMs: 90_000 });
    await new VectorMigrateHost().migrate();
    assert.equal(warn.mock.calls[0]?.[0], 'The history has steps the code does not');
    testMatch.like(warn.mock.calls[0][1], {
      area: 'vector',
      tech: 'memory',
      connection: 'main',
      versions: [2],
      latest: 1,
    });
    testMatch.same(
      (await vectorMigrate.check()).map((c) => [c.connection, c.unknown.map((r) => r.name)]),
      [['main', ['products-2']]],
    );
    // The history of a store without markers is its record, read once its collection exists.
    vi.spyOn(tasks, 'isTask', 'get').mockReturnValue(true);
    vectorMigrations.define({
      connection: 'plain',
      version: 1,
      name: 'plain-1',
      up: async (db) => {
        await db.createCollection('reviews', { dimension: 3 });
      },
    });
    await vectorMigrate.migrate(['--memory', 'plain']);
    vi.spyOn(tasks, 'isTask', 'get').mockReturnValue(false);
    testMatch.same(
      (await new VectorMigrateTarget(plain).applied()).map((r) => r.name),
      ['plain-1'],
    );
    // Turned off, nothing is read.
    config.$testReset();
    config.load({
      sources: [
        testTool.source({ DEPLOY_ENV: 'test', VECTOR_MIGRATE_SHOULD_CHECK: 'false' }, 'env'),
      ],
    });
    warn.mockClear();
    await new VectorMigrateHost().migrate();
    assert.equal(warn.mock.calls.length, 0);
  });

  test('[vector-t217] VECTOR_MIGRATE_ON_START opens a store with migrations at start, also one left for its first call; a store without stays closed; a store attached after the start is warned of once (record-39)', async () => {
    developerWarnings.$testReset();
    const warn = vi.spyOn(developerWarnings, 'warn');
    const lateWarnings = (): unknown[] =>
      warn.mock.calls.filter((c) => c[0] === 'leyyo.vector.migrate.late.source').map((c) => c[2]);
    config.$testReset();
    config.load({
      sources: [testTool.source({ DEPLOY_ENV: 'test', VECTOR_MIGRATE_ON_START: 'true' }, 'env')],
    });
    // Not eager: without the migrations both would open on their first call.
    const store = VectorMemory.create().configure({ eager: false }).attach();
    const other = VectorMemory.create('other').configure({ eager: false }).attach();
    const ran: string[] = [];
    productsMigration(ran);
    const host = new VectorHost();
    await host.connect();
    try {
      assert.equal(store.isConnected, false);
      const migrateHost = new VectorMigrateHost();
      await migrateHost.migrate();
      assert.equal(store.isConnected, true);
      assert.equal(connections.find('vector', 'main')?.isIdle, false);
      testMatch.same(ran, ['1']);
      assert.equal(await store.hasCollection('products_v1'), true);
      assert.equal(other.isConnected, false);
      assert.equal(connections.find('vector', 'other')?.isIdle, true);
      await migrateHost.finish();
      // record-39: one attached after the start got no migrations by itself; it is said, and
      // nothing is opened or run for it.
      assert.equal(lateWarnings().length, 0);
      const late = VectorMemory.create('late').configure({ eager: false }).attach();
      testMatch.like(lateWarnings(), [
        { connection: 'late', driver: late.tech, skipped: ['migrations'] },
      ]);
      assert.equal(late.isConnected, false);
      testMatch.same(ran, ['1']);
    } finally {
      await host.close();
    }
    // Stopped: the host ended the watch, the observer with it.
    VectorMemory.create('after-stop').configure({ eager: false }).attach();
    assert.equal(lateWarnings().length, 1);
    warn.mockRestore();
  });

  test('[vector-t220] VECTOR_SEED_ON_START opens a store on its first use by the seeds, not at start', async () => {
    config.$testReset();
    config.load({
      sources: [testTool.source({ DEPLOY_ENV: 'test', VECTOR_SEED_ON_START: 'true' }, 'env')],
    });
    const seeded: string[] = [];
    vectorSeeds.define({
      connection: 'reviews',
      environments: ['test'],
      version: 1,
      name: 'demo-reviews',
      run: async (store) => {
        // Opened by the run's first call on it (its history marker), before the step.
        seeded.push(`${store.name}:${String(store.isConnected)}`);
        await store.createCollection('reviews', { dimension: 3 });
      },
    });
    const main = VectorMemory.create().configure({ eager: false }).attach();
    const reviews = VectorMemory.create('reviews').configure({ eager: false }).attach();
    const host = new VectorHost();
    await host.connect();
    try {
      // Idle after the start: the seeds run at the end of bootstrap.
      testMatch.same([main.isConnected, reviews.isConnected], [false, false]);
      assert.equal(connections.find('vector', 'reviews')?.isIdle, true);
      await new VectorSeedHost().seed();
      testMatch.same(seeded, ['reviews:true']);
      assert.equal(reviews.isConnected, true);
      assert.equal(connections.find('vector', 'reviews')?.isIdle, false);
      assert.equal(await reviews.hasCollection('reviews'), true);
      // A store without seeds is not opened by the run.
      assert.equal(main.isConnected, false);
    } finally {
      await host.close();
    }
  });

  test('[vector-t254] the warning of a vector store attached after the start is really logged by the core, under a key it takes, and the application runs on', async () => {
    config.$testReset();
    config.load({
      sources: [testTool.source({ DEPLOY_ENV: 'test', VECTOR_MIGRATE_ON_START: 'true' }, 'env')],
    });
    VectorMemory.create().configure({ eager: false }).attach();
    developerWarnings.$testReset();
    const records = logger.$testCapture();
    const lines = (): typeof records =>
      records.filter((r) => r.message === 'developer warning' || r.level === 'error');
    const lifecycle = testTool.lifecycle([VectorSeedHost, VectorMigrateHost, VectorHost]);
    await lifecycle.start();
    try {
      VectorMemory.create('late').configure({ eager: false }).attach();
      // No spy: the core checked the key and wrote the line (a key it refuses comes out as an error).
      testMatch.like(lines(), [
        {
          level: 'warn',
          message: 'developer warning',
          error: { code: 'leyyo.vector.migrate.late.source', params: { connection: 'late' } },
        },
      ]);
    } finally {
      await lifecycle.stop();
      connections.$testReset();
      developerWarnings.$testReset();
    }
  });

  /** Defines a migration and a seed that note `<connection> migrated` and `<connection> seeded`. */
  function lateSteps(connection: string, ran: string[], state = { isFailing: false }): void {
    vectorMigrations.define({
      connection,
      version: 1,
      name: 'first',
      up: () => {
        if (state.isFailing) {
          return Promise.reject(new TypeError(`${connection} cannot be migrated`));
        }
        ran.push(`${connection} migrated`);
        return Promise.resolve();
      },
    });
    vectorSeeds.define({
      connection,
      environments: ['test'],
      version: 1,
      name: 'first',
      run: () => {
        ran.push(`${connection} seeded`);
        return Promise.resolve();
      },
    });
  }

  /** The settings of a start that runs the migrations and the seeds. */
  function loadOnStart(): void {
    config.$testReset();
    config.load({
      sources: [
        testTool.source(
          {
            DEPLOY_ENV: 'test',
            VECTOR_MIGRATE_ON_START: 'true',
            VECTOR_SEED_ON_START: 'true',
          },
          'env',
        ),
      ],
    });
  }

  test('[vector-t256] a vector store attached after the migrate host ran is migrated, then seeded, in the same start: in a bootstrap hook before the ready stage, in a ready hook at verify; a failing one stops the start, a task leaves all of it to its own run', async () => {
    const ran: string[] = [];
    const seen: string[][] = [];
    const state = { isFailing: false };
    @Injectable()
    class LateSetup {
      /** Attaches a connection after the migrations of the others ran. */
      @OnBootstrap({ after: [VectorMigrateHost] })
      attach(): void {
        VectorMemory.create('boot').configure({ eager: false }).attach();
      }

      /** Notes what the bootstrap stage ran, and attaches another one. */
      @OnReady()
      use(): void {
        seen.push([...ran]);
        VectorMemory.create('ready').configure({ eager: false }).attach();
      }
    }
    loadOnStart();
    lateSteps('main', ran);
    lateSteps('boot', ran, state);
    lateSteps('ready', ran);
    VectorMemory.create().configure({ eager: false }).attach();
    developerWarnings.$testReset();
    const warn = vi.spyOn(developerWarnings, 'warn');
    const hosts = [VectorSeedHost, LateSetup, VectorMigrateHost, VectorHost];
    const lifecycle = testTool.lifecycle(hosts);
    await lifecycle.start();
    try {
      const atReady = ['main migrated', 'boot migrated', 'main seeded', 'boot seeded'];
      testMatch.same(seen, [atReady]);
      testMatch.same(ran, [...atReady, 'ready migrated', 'ready seeded']);
      assert.equal(
        warn.mock.calls.filter((c) => c[0] === 'leyyo.vector.migrate.late.source').length,
        0,
      );
    } finally {
      await lifecycle.stop();
      connections.$testReset();
      vectors.$testReset();
    }
    // A late migration that fails stops the start before its seeds, as an early one does.
    ran.length = 0;
    state.isFailing = true;
    VectorMemory.create().configure({ eager: false }).attach();
    const failing = testTool.lifecycle(hosts);
    try {
      const error = (await testTool.rejectionOf(failing.start())) as DeveloperError;
      testMatch.like(error.params, { target: 'VectorSeedHost', member: 'seed' });
      assert.equal(failing.state, 'failed');
      testMatch.same(ran, ['main migrated']);
    } finally {
      connections.$testReset();
      vectors.$testReset();
    }
    // A task: the start runs nothing; its own run takes everything attached by then.
    ran.length = 0;
    state.isFailing = false;
    VectorMemory.create().configure({ eager: false }).attach();
    vi.spyOn(tasks, 'isTask', 'get').mockReturnValue(true);
    const host = new VectorHost();
    await host.connect();
    await new VectorMigrateHost().migrate();
    VectorMemory.create('boot').configure({ eager: false }).attach();
    await new VectorSeedHost().seed();
    testMatch.same(ran, []);
    await vectorMigrate.migrate();
    testMatch.same(ran, ['main migrated', 'boot migrated']);
    await host.close();
    vi.restoreAllMocks();
  });

  test('[vector-t257] a vector store attached while the application runs gets no steps and is warned of; a start without a late one runs each step once and logs nothing more', async () => {
    const ran: string[] = [];
    loadOnStart();
    lateSteps('main', ran);
    lateSteps('runtime', ran);
    VectorMemory.create().configure({ eager: false }).attach();
    developerWarnings.$testReset();
    const records = logger.$testCapture();
    // The locks of the migrations warn that they are held in memory; no matter here.
    const problems = (): typeof records =>
      records.filter(
        (r) =>
          (r.level === 'warn' || r.level === 'error') &&
          !JSON.stringify(r).includes('leyyo.lock.memory'),
      );
    const lifecycle = testTool.lifecycle([VectorSeedHost, VectorMigrateHost, VectorHost]);
    await lifecycle.start();
    try {
      testMatch.same(ran, ['main migrated', 'main seeded']);
      const steps = (): typeof records => records.filter((r) => r.message.startsWith('Step '));
      assert.equal(steps().length, 2);
      assert.equal(problems().length, 0);
      const runtime = VectorMemory.create('runtime').configure({ eager: false }).attach();
      await testTool.flush();
      testMatch.same(ran, ['main migrated', 'main seeded']);
      assert.equal(runtime.isConnected, false);
      testMatch.like(problems(), [
        {
          message: 'developer warning',
          error: {
            code: 'leyyo.vector.migrate.late.source',
            params: { connection: 'runtime', skipped: ['migrations', 'seeds'] },
          },
        },
      ]);
      // The application asks for them, as the fix of the warning says.
      await vectorMigrate.migrate(['--memory', 'runtime']);
      testMatch.same(ran, ['main migrated', 'main seeded', 'runtime migrated']);
    } finally {
      await lifecycle.stop();
      connections.$testReset();
      developerWarnings.$testReset();
    }
  });

  test('[vector-t258] an optional vector store that is down at start stops nothing: the others are migrated and seeded, its own steps run when it is back, migrations before seeds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const ran: string[] = [];
    loadOnStart();
    lateSteps('main', ran);
    lateSteps('reports', ran);
    FlakyMemory.down.add('reports');
    FlakyMemory.create('reports').configure({}).optional().attach();
    VectorMemory.create().configure({}).attach();
    const lifecycle = testTool.lifecycle([VectorSeedHost, VectorMigrateHost, VectorHost]);
    await lifecycle.start();
    try {
      testMatch.same(ran, ['main migrated', 'main seeded']);
      const reports = connections.find('vector', 'reports');
      assert.equal(reports?.isUp, false);
      FlakyMemory.down.clear();
      await vi.advanceTimersByTimeAsync(1000);
      assert.equal(reports.isUp, true);
      testMatch.same(ran.slice(2), ['reports migrated', 'reports seeded']);
      // Done once: a later return runs nothing again.
      reports.report(new VectorUnavailableError({ connection: 'reports', op: 'test' }));
      reports.report();
      await vi.advanceTimersByTimeAsync(1000);
      assert.equal(ran.length, 4);
    } finally {
      FlakyMemory.down.clear();
      vi.useRealTimers();
      await lifecycle.stop();
      connections.$testReset();
    }
  });

  test('[vector-t259] a required vector store that is down for its steps stops the start, also next to an optional one that is down', async () => {
    const ran: string[] = [];
    loadOnStart();
    lateSteps('main', ran);
    lateSteps('reports', ran);
    ['main', 'reports'].forEach((name) => FlakyMemory.down.add(name));
    FlakyMemory.create('reports').configure({ eager: false }).optional().attach();
    FlakyMemory.create().configure({ eager: false }).attach();
    const lifecycle = testTool.lifecycle([VectorSeedHost, VectorMigrateHost, VectorHost]);
    try {
      const error = (await testTool.rejectionOf(lifecycle.start())) as DeveloperError;
      testMatch.like(error.params, { target: 'VectorMigrateHost', member: 'migrate' });
      const [cause] = error.$causes;
      assert.ok(cause instanceof VectorUnavailableError);
      assert.equal(cause.params['connection'], 'main');
      assert.equal(lifecycle.state, 'failed');
      testMatch.same(ran, []);
    } finally {
      FlakyMemory.down.clear();
      connections.$testReset();
    }
  });
});
