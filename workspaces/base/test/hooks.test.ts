import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DeveloperError,
  HookSet,
  sourceHooks,
  type HookTransport,
  type SourceClosed,
  type SourceOpened,
} from '@leyyo/core';
import {
  type VectorHook,
  VectorMemory,
  type VectorRoot,
  vectors,
  type VectorSettings,
} from '@leyyo/vector';
import { FakeStore, FakeSetup, type FakeOptions } from './fake.ts';

/** Lets the hooks, which run after the work without being awaited, finish. */
const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** A transport that keeps what it was sent. */
function recordingTransport(sent: { channel: string; data: object }[]): HookTransport {
  return {
    send: (channel, data) => {
      sent.push({ channel, data });
      return Promise.resolve();
    },
    request: () => Promise.reject(new Error('not used')),
    consume: () => Promise.resolve(() => Promise.resolve()),
  };
}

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
    await flush();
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
    await flush();
    expect(closed).toHaveLength(1);
    expect(closed[0]).toMatchObject({ area: 'vector', tech: 'memory', name: 'reports' });
    expect(closed[0]?.openMs).toBeGreaterThanOrEqual(0);
    expect(Date.parse(closed[0]?.closedAt ?? '')).not.toBeNaN();
  });

  it('[8.1.2] a transport gets the events on vector.opened and vector.closed', async () => {
    const sent: { channel: string; data: object }[] = [];
    vectors.hook(recordingTransport(sent));
    const db = VectorMemory.create().configure({}).attach();
    await db.connect();
    await db.close();
    await flush();
    expect(sent.map((s) => s.channel)).toEqual(['vector.opened', 'vector.closed']);
    expect(sent[0]?.data).toMatchObject({ area: 'vector', tech: 'memory', name: 'main' });
    expect(sent[1]?.data).toMatchObject({ area: 'vector', tech: 'memory', name: 'main' });
  });

  it('[8.1.3] without a hook nothing is built', async () => {
    // Core asks the set whether a hook would take the event; nothing may be emitted.
    const original = Object.getOwnPropertyDescriptor(HookSet.prototype, '$leyyo');
    const emit = vi.fn();
    vi.spyOn(HookSet.prototype, '$leyyo', 'get').mockImplementation(function (
      this: HookSet<object>,
    ) {
      const view = original?.get?.call(this) as HookSet<object>['$leyyo'];
      return { ...view, emit };
    });
    const db = VectorMemory.create().configure({}).attach();
    await db.connect();
    await db.close();
    await flush();
    expect(emit).not.toHaveBeenCalled();
  });

  it('[8.1.4] a failing hook or transport fails neither connect nor close', async () => {
    vectors.hook({
      opened: () => {
        throw new Error('hook down');
      },
      closed: () => Promise.reject(new Error('hook down')),
    });
    vectors.hook({
      send: () => Promise.reject(new Error('transport down')),
      request: () => Promise.reject(new Error('not used')),
      consume: () => Promise.resolve(() => Promise.resolve()),
    });
    const db = VectorMemory.create().configure({}).attach();
    await expect(db.connect()).resolves.toBeUndefined();
    expect(db.isConnected).toBe(true);
    await expect(db.close()).resolves.toBeUndefined();
    await flush();
  });

  it('[8.1.5] $testReset forgets the hooks', async () => {
    const opened: SourceOpened[] = [];
    vectors.hook({ opened: (e) => void opened.push(e) });
    vectors.$testReset();
    const db = VectorMemory.create().configure({}).attach();
    await db.connect();
    await flush();
    expect(opened).toHaveLength(0);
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
    await flush();
    expect(opened.find((e) => e.name === 'sharing')?.sharedWith).toEqual({
      area: 'sql',
      name: 'reports',
    });
    expect(opened.find((e) => e.name === 'alone')?.sharedWith).toBeUndefined();
  });

  it('[8.1.7] a connection with its own hook sends only to it, not to the hook of the pool', async () => {
    const own: string[] = [];
    const area: string[] = [];
    vectors.hook({
      opened: (e) => void area.push(`opened:${e.name}`),
      closed: (e) => void area.push(`closed:${e.name}`),
    });
    const db = VectorMemory.create('reports')
      .configure({})
      .hook({ opened: (e) => void own.push(`opened:${e.name}`) })
      .hook({ closed: (e) => void own.push(`closed:${e.name}`) })
      .attach();
    await db.connect();
    await db.close();
    await flush();
    expect(own).toEqual(['opened:reports', 'closed:reports']);
    expect(area).toEqual([]);
  });

  it('[8.1.8] another connection without its own hook still sends to the hook of the pool', async () => {
    const own: string[] = [];
    const area: string[] = [];
    vectors.hook({ opened: (e) => void area.push(e.name) });
    const withOwn = VectorMemory.create('reports')
      .configure({})
      .hook({ opened: (e) => void own.push(e.name) })
      .attach();
    const plain = VectorMemory.create('docs').configure({}).attach();
    await withOwn.connect();
    await plain.connect();
    await flush();
    expect(own).toEqual(['reports']);
    expect(area).toEqual(['docs']);
  });

  it('[8.1.9] a hook of the pool with override takes the events of a connection with its own hook', async () => {
    const own: string[] = [];
    const area: string[] = [];
    vectors.hook(
      {
        opened: (e) => void area.push(`opened:${e.name}`),
        closed: (e) => void area.push(`closed:${e.name}`),
      },
      { override: true },
    );
    const db = VectorMemory.create('reports')
      .configure({})
      .hook({ opened: (e) => void own.push(e.name), closed: (e) => void own.push(e.name) })
      .attach();
    await db.connect();
    await db.close();
    await flush();
    expect(area).toEqual(['opened:reports', 'closed:reports']);
    expect(own).toEqual([]);
  });

  it('[8.1.10] a hook of every data source reaches a vector connection', async () => {
    const opened: SourceOpened[] = [];
    const sent: { channel: string; data: object }[] = [];
    sourceHooks.hook({ opened: (e) => void opened.push(e) });
    sourceHooks.hook(recordingTransport(sent));
    const db = VectorMemory.create('reports').configure({}).attach();
    await db.connect();
    await flush();
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ area: 'vector', tech: 'memory', name: 'reports' });
    expect(sent.map((s) => s.channel)).toEqual(['vector.opened']);
  });

  it('[8.1.11] .hook(...) after attach is refused', () => {
    const setup = VectorMemory.create().configure({});
    setup.attach();
    expect(() => setup.hook({})).toThrow(DeveloperError);
    expect(() => setup.hook({})).toThrow(/already attached/);
  });
});
