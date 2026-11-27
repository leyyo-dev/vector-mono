import { afterEach, beforeEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, connections, tasks, type DeveloperError, type HookSet } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  VectorHost,
  vectors,
  type VectorBase,
  type VectorHook,
  type VectorMemoryOptions,
  type VectorSettings,
} from '@leyyo/vector';
import { VectorMemory, VectorMemorySetup } from '@leyyo/vector/testing';
import { MigrateLockTimeoutError } from '@leyyo/migrate';
import {
  VECTOR_MIGRATE_HISTORY_KEY,
  VECTOR_MIGRATE_COLLECTION,
  VECTOR_MIGRATE_LEASE_KEY,
  vectorMigrate,
  VectorMigrateHost,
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
    assert.equal(await store.getMarker(VECTOR_MIGRATE_LEASE_KEY), undefined);
  });

  test('[vector-t134] the lease of a process that died is taken once its time is up; a long wait fails', async () => {
    vi.useFakeTimers();
    const store = await embeddings();
    await store.setMarkerIf(
      VECTOR_MIGRATE_LEASE_KEY,
      undefined,
      `dead-pod|${String(Date.now() + 90_000)}`,
    );
    const ran: string[] = [];
    productsMigration(ran);
    const run = vectorMigrate.migrate();
    await vi.advanceTimersByTimeAsync(91_000);
    await run;
    testMatch.same(ran, ['1']);
    await store.setMarkerIf(
      VECTOR_MIGRATE_LEASE_KEY,
      undefined,
      `busy-pod|${String(Date.now() + 600_000)}`,
    );
    productsMigration(ran, 2);
    const waiting = testTool.rejectionOf(vectorMigrate.migrate());
    await vi.advanceTimersByTimeAsync(301_000);
    assert.ok((await waiting) instanceof MigrateLockTimeoutError);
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

describe('migrations at start', () => {
  test('[vector-t217] VECTOR_MIGRATE_ON_START opens a store with migrations at start, also one left for its first call; a store without stays closed', async () => {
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
      await new VectorMigrateHost().migrate();
      assert.equal(store.isConnected, true);
      assert.equal(connections.find('vector', 'main')?.isIdle, false);
      testMatch.same(ran, ['1']);
      assert.equal(await store.hasCollection('products_v1'), true);
      assert.equal(other.isConnected, false);
      assert.equal(connections.find('vector', 'other')?.isIdle, true);
    } finally {
      await host.close();
    }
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
});
