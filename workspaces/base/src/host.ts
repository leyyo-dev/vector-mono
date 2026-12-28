import {
  connections,
  logger,
  Injectable,
  type Connection,
  type ConnectionSpec,
  healthChecks,
  OnBootstrap,
  OnShutdown,
  timeLimits,
  type HookCall,
  OnReady,
  OnVerify,
} from '@leyyo/core';
import type { VectorBase } from './base.ts';
import { VectorUnavailableError } from './vector-unavailable.error.ts';
import { vectors } from './pool.ts';
import { FQN } from './leyyo/namespace.ts';

/** The watch of the pool (`@leyyo/core`): tells of a late attach and keeps the work it began. */
const watch = vectors.$leyyo.watch;

const log = logger.named(FQN.of('VectorHost'));
const DEFAULT_SHUTDOWN_MS = 10_000;

// The pool with the methods the package uses itself.

/**
 * Puts the vector stores into the lifecycle: an eager one (`.configure({ eager: true })`,
 * `VECTOR_<DRIVER>_EAGER`, `VECTOR_EAGER`, the memory store by default) opens at bootstrap, any
 * other on its first call; all close at shutdown. Every connection gets a non-critical health
 * check, `vector-<name>`, in `healthChecks` of `@leyyo/core` (`UP` and idle until it opens), and `vectorMetrics` measures the operations; they run once the application has
 * plugged a health and metrics package into the core. A store attached after `connect` ran
 * (inside a bootstrap hook that runs after it, or while the application runs) joins the same way
 * as it is attached. Joins the application when the package is imported; never call it yourself.
 */
@Injectable()
export class VectorHost {
  /**
   * Attaches the setups left without `.attach()`, reads the config of every store (a wrong config
   * stops the start, opened or not), then opens the eager ones; any other opens on its first call
   * (its driver loads its library then). A required store that fails to open stops the start, an
   * optional one (`.optional()`) is tried again in the background.
   */
  @OnBootstrap()
  async connect(): Promise<void> {
    vectors.$leyyo.verify();
    const list = vectors.list();
    // From here on a store joins as it is attached (record-39).
    watch.begin();
    watch.watch(this._startLate);
    // Read and checked at start, also for a store that opens later.
    list.forEach((d) => d.$leyyo.options());
    const specs = list.map((d) => this._specOf(d));
    specs.forEach((s) => connections.register(s));
    await connections.startAll(specs);
    this._registerChecks();
  }

  /**
   * Waits for the stores attached after `connect` (inside a bootstrap or a ready hook): the
   * config of each was read as it was attached, and an eager one opens then. A wrong config or an
   * eager required store that cannot open stops the start here, as in `connect`. Runs at
   * `ready` and again at `verify`, after every ready hook; one attached later still opens on its
   * first call (an eager one at once, its failure logged as an error).
   * @throws {ConfigLoadError} and the errors of an eager store's open.
   */
  @OnReady()
  @OnVerify()
  async connectLate(call?: HookCall): Promise<void> {
    // The start ends at `verify` (and on a direct call): a late one logs its failure from then on.
    await watch.settle(call?.stage !== 'ready');
  }

  /**
   * Brings a store attached after `connect` into the lifecycle: known to `connections` at
   * once, so its first call opens it; its config read and an eager one opened in the
   * background, waited for by `connectLate` during the start and logged as an error after it. A
   * field, so the same function is watched once however often `connect` runs.
   */
  private readonly _startLate = (connection: VectorBase): void => {
    connections.register(this._specOf(connection, false));
    this._registerChecks([connection]);
    const starting = Promise.resolve().then(() => {
      connection.$leyyo.options();
      return connections.start(this._specOf(connection));
    });
    watch.late(starting, (e) => {
      log.error('a vector store attached after the start failed', e, {
        store: connection.name,
        driver: connection.tech,
      });
    });
  };

  /**
   * Closes every connection; one that fails to close does not keep the others open, and its error
   * is logged.
   * One that does not close within half the hook's time (5 s when called outside the lifecycle) is
   * named in a warning with its area and connection; the others go on.
   */
  @OnShutdown()
  async close(call?: HookCall): Promise<void> {
    watch.unwatch();
    connections.stop('vector');
    // Half the hook's time per connection: a hung one is named here before the lifecycle gives up.
    const timeoutMs = Math.max(1, Math.floor((call?.timeoutMs ?? DEFAULT_SHUTDOWN_MS) / 2));
    // A close builds nothing: a setup left without .attach() was never started.
    await Promise.all(
      vectors.$leyyo.attached().map(async (connection) => {
        // A failed close may lose data (a store that writes on close); it is never silent.
        const disconnecting = Promise.resolve()
          .then(() => connection.close())
          .catch((e: unknown) => {
            log.warn('a vector store failed to close', e, { store: connection.name });
          });
        if (await timeLimits.outlasts(disconnecting, timeoutMs)) {
          log.warn('a vector store did not close in time', {
            area: 'vector',
            connection: connection.name,
            timeoutMs,
          });
        }
      }),
    );
  }

  /** How `connections` opens a store, and when (its direction, whether it is eager). */
  private _specOf(store: VectorBase, isEager = store.$leyyo.isEager()): ConnectionSpec {
    return {
      area: 'vector',
      name: store.name,
      open: (signal?: AbortSignal) => store.connect(signal),
      probe: () => connections.probe(store),
      unavailable: () =>
        new VectorUnavailableError({ connection: store.name, driver: store.tech, op: 'down' }),
      direction: store.direction,
      isEager,
    };
  }

  /** A non-critical check per connection, registered once per process. */
  private _registerChecks(list: readonly VectorBase[] = vectors.list()): void {
    for (const connection of list) {
      const name = `vector-${connection.name}`;
      if (!healthChecks.has(name)) {
        healthChecks.register({
          name,
          critical: false,
          ...this._connectionOf(connection.name),
          check: () => connection.ping(),
        });
      }
    }
  }

  /** The state of a store for its health check, once it was opened. */
  private _connectionOf(name: string): { connection?: Connection } {
    const connection = connections.find('vector', name);
    return connection === undefined ? {} : { connection };
  }
}
