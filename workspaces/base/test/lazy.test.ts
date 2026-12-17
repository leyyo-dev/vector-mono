import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import {
  Config,
  ConfigLoadError,
  config,
  connections,
  Field,
  testResets,
  type HookSet,
} from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import {
  VectorHost,
  VectorMemory,
  vectors,
  type VectorHook,
  type VectorSettings,
} from '@leyyo/vector';
import { FakeSetup, FakeStore, type FakeOptions } from './fake.ts';

afterEach(async () => {
  await reset();
});

/** Back to a process without stores, connections or config. */
async function reset(): Promise<void> {
  connections.$testReset();
  vectors.$testReset();
  config.$testReset();
  await testResets.$testRun();
}

@Config('vector.test.LazyFakeConfig', { prefix: 'VECTOR_LAZY', onDemand: true })
class LazyFakeConfig implements FakeOptions {
  /** `VECTOR_LAZY_TIMEOUT_MS`. */
  @Field('leyyo.core.Integer | undefined')
  timeoutMs: number | undefined;
  /** `VECTOR_LAZY_EAGER`. */
  @Field('boolean | undefined')
  eager: boolean | undefined;
}

/** The fake driver with a config class, `VECTOR_LAZY_*`, like a driver of a store. */
class LazyFake extends FakeStore {
  static createLazy(name?: string): FakeSetup {
    return new FakeSetup(
      name,
      (settings, n, _library, hooks) => new LazyFake(n, settings, hooks),
      LazyFakeConfig,
    );
  }

  protected constructor(
    name: string,
    settings: VectorSettings<FakeOptions, FakeOptions>,
    hooks?: HookSet<VectorHook>,
  ) {
    super(name, settings, hooks);
  }
}

describe('vector stores opened on their first call', () => {
  test('[vector-t216] the config is still checked at start; eager opens at start, VECTOR_<DRIVER>_EAGER too, and VECTOR_EAGER wins either way; the memory store is eager unless eager: false', async () => {
    // A wrong config stops the start of a store that would open later.
    config.load({ sources: [testTool.source({ VECTOR_LAZY_TIMEOUT_MS: 'long' })] });
    const wrong = LazyFake.createLazy().configure(LazyFakeConfig).attach();
    await assert.rejects(new VectorHost().connect(), ConfigLoadError);
    assert.equal(wrong.isConnected, false);
    await reset();

    // The driver's own key opens it at start.
    config.load({ sources: [testTool.source({ VECTOR_LAZY_EAGER: 'true' })] });
    const driverEager = LazyFake.createLazy().configure(LazyFakeConfig).attach();
    assert.equal(driverEager.$leyyo.isEager(), true);
    let host = new VectorHost();
    await host.connect();
    assert.equal(driverEager.isConnected, true);
    assert.equal(connections.find('vector', 'main')?.isEager, true);
    await host.close();
    await reset();

    // eager of the options opens it at start.
    config.load({ sources: [testTool.source()] });
    const optionEager = FakeStore.create('option').configure({ eager: true }).attach();
    host = new VectorHost();
    await host.connect();
    assert.equal(optionEager.isConnected, true);
    await host.close();
    await reset();

    // VECTOR_EAGER wins over the eager of each store, either way.
    config.load({
      sources: [testTool.source({ VECTOR_EAGER: 'false', VECTOR_LAZY_EAGER: 'true' })],
    });
    const held = FakeStore.create('held').configure({ eager: true }).attach();
    const heldByKey = LazyFake.createLazy().configure(LazyFakeConfig).attach();
    host = new VectorHost();
    await host.connect();
    assert.equal(held.isConnected, false);
    assert.equal(heldByKey.isConnected, false);
    assert.equal(connections.find('vector', 'held')?.isIdle, true);
    await host.close();
    await reset();
    config.load({ sources: [testTool.source({ VECTOR_EAGER: 'true' })] });
    const forced = FakeStore.create('forced').configure({ eager: false }).attach();
    host = new VectorHost();
    await host.connect();
    assert.equal(forced.isConnected, true);
    await host.close();
    await reset();

    // The memory store opens at start by default; eager: false leaves it for its first call.
    config.load({ sources: [testTool.source()] });
    const memory = VectorMemory.create('memory').configure({}).attach();
    const lazy = VectorMemory.create('lazy').configure({ eager: false }).attach();
    assert.equal(memory.$leyyo.isEager(), true);
    assert.equal(lazy.$leyyo.isEager(), false);
    host = new VectorHost();
    await host.connect();
    try {
      // Its native reads right after the start.
      assert.equal(memory.native.size, 0);
      assert.equal(lazy.isConnected, false);
      assert.equal(await lazy.hasCollection('items'), false);
      assert.equal(lazy.isConnected, true);
    } finally {
      await host.close();
    }
    await reset();

    config.load({ sources: [testTool.source({ VECTOR_EAGER: 'false' })] });
    const heldMemory = VectorMemory.create('held').configure({}).attach();
    // VECTOR_EAGER wins over its default and its eager: false.
    host = new VectorHost();
    await host.connect();
    assert.equal(heldMemory.isConnected, false);
    await host.close();
    await reset();
    config.load({ sources: [testTool.source({ VECTOR_EAGER: 'true' })] });
    const forcedMemory = VectorMemory.create('forced').configure({ eager: false }).attach();
    host = new VectorHost();
    await host.connect();
    assert.equal(forcedMemory.isConnected, true);
    await host.close();
  });
});
