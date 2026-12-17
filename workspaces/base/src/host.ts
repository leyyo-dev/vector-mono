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
} from '@leyyo/core';
import type { VectorBase } from './base.ts';
import { VectorUnavailableError } from './vector-unavailable.error.ts';
import { vectors } from './pool.ts';

const log = logger.named('leyyo.vector.VectorHost');
const DEFAULT_SHUTDOWN_MS = 10_000;

// The pool with the methods the package uses itself.

/**
 * Puts the vector stores into the lifecycle: an eager one (`.configure({ eager: true })`,
 * `VECTOR_<DRIVER>_EAGER`, `VECTOR_EAGER`, the memory store by default) opens at bootstrap, any
 * other on its first call; all close at shutdown. Every connection gets a non-critical health
 * check, `vector-<name>`, in `healthChecks` of `@leyyo/core` (`UP` and idle until it opens), and `vectorMetrics` measures the operations; they run once the application has
 * plugged a health and metrics package into the core. Joins the application when the package is imported; never call it yourself.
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
    // Read and checked at start, also for a store that opens later.
    list.forEach((d) => d.$leyyo.options());
    const specs = list.map((d) => this._specOf(d));
    specs.forEach((s) => connections.register(s));
    await connections.startAll(specs);
    this._registerChecks();
  }

  /**
   * Closes every connection; one that fails to close does not keep the others open, and its error
   * is logged.
   * One that does not close within half the hook's time (5 s when called outside the lifecycle) is
   * named in a warning with its area and connection; the others go on.
   */
  @OnShutdown()
  async close(call?: HookCall): Promise<void> {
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
  private _specOf(store: VectorBase): ConnectionSpec {
    return {
      area: 'vector',
      name: store.name,
      open: () => store.connect(),
      probe: () => connections.probe(store),
      unavailable: () =>
        new VectorUnavailableError({ connection: store.name, driver: store.tech, op: 'down' }),
      direction: store.direction,
      isEager: store.$leyyo.isEager(),
    };
  }

  /** A non-critical check per connection, registered once per process. */
  private _registerChecks(): void {
    for (const connection of vectors.list()) {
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
