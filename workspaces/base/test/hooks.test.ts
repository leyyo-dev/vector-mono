import { afterEach, describe, expect, it, vi } from 'vitest';
import { sourceHooks, type SourceClosed, type SourceOpened } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import {
  type VectorHook,
  VectorMemory,
  type VectorRoot,
  vectors,
  type VectorSettings,
} from '@leyyo/vector';
import { FakeStore, FakeSetup, type FakeOptions } from './fake.ts';

/** A fake driver built on another repo's driver: it looks for a root connection to share. */
class SharingFake extends FakeStore {
  private readonly _roots: readonly VectorRoot[];

  static share(name: string, roots: readonly VectorRoot[]): FakeSetup {
    return new FakeSetup(name, (settings, n) => new SharingFake(n, settings, roots), undefined);
  }

  protected constructor(
    name: string,
    settings: VectorSettings<FakeOptions, FakeOptions>,
    roots: readonly VectorRoot[],
  ) {
    super(name, settings);
    this._roots = roots;
  }

  protected override open(): ReturnType<FakeStore['open']> {
    const own: VectorRoot = {
      name: this.name,
      $leyyo: { options: () => ({ host: 'db' }), library: undefined },
    };
    this.shareOf(own, this._roots, 'sql');
    return super.open();
  }
}

afterEach(() => {
  vectors.$testReset();
  sourceHooks.$testReset();
  vi.restoreAllMocks();
});

describe('[8.1] hooks of the vector connections', () => {
  it('[8.1.1] a hook object gets opened and closed with the fields of the connection', async () => {
    const opened: SourceOpened[] = [];
    const closed: SourceClosed[] = [];
    const hook: VectorHook = {
      opened: (e) => {
        opened.push(e);
      },
      closed: (e) => {
        closed.push(e);
      },
    };
    vectors.hook(hook);
    const db = VectorMemory.create('reports').configure({}).attach();
    await db.connect();
    await testTool.flush();
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({
      area: 'vector',
      tech: 'memory',
      name: 'reports',
      given: 'options',
      hasNative: false,
    });
    expect(opened[0]?.driver).toMatch(/VectorMemory$/);
    expect(opened[0]?.sharedWith).toBeUndefined();
    expect(Date.parse(opened[0]?.openedAt ?? '')).not.toBeNaN();
    expect(closed).toHaveLength(0);

    await db.close();
    await testTool.flush();
    expect(closed).toHaveLength(1);
    expect(closed[0]).toMatchObject({ area: 'vector', tech: 'memory', name: 'reports' });
    expect(closed[0]?.openMs).toBeGreaterThanOrEqual(0);
    expect(Date.parse(closed[0]?.closedAt ?? '')).not.toBeNaN();
  });

  it('[8.1.6] a connection that shares a root connection names it in sharedWith', async () => {
    const opened: SourceOpened[] = [];
    vectors.hook({ opened: (e) => void opened.push(e) });
    const root: VectorRoot = {
      name: 'reports',
      $leyyo: { options: () => ({ host: 'db' }), library: undefined },
    };
    const other: VectorRoot = {
      name: 'other',
      $leyyo: { options: () => ({ host: 'elsewhere' }), library: undefined },
    };
    const sharing = SharingFake.share('sharing', [other, root]).configure({}).attach();
    const alone = SharingFake.share('alone', [other]).configure({}).attach();
    await sharing.connect();
    await alone.connect();
    await testTool.flush();
    expect(opened.find((e) => e.name === 'sharing')?.sharedWith).toEqual({
      area: 'sql',
      name: 'reports',
    });
    expect(opened.find((e) => e.name === 'alone')?.sharedWith).toBeUndefined();
  });
});
