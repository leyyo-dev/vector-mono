import {
  connections,
  logger,
  Injectable,
  type Connection,
  type ConnectionSpec,
  healthChecks,
  OnBootstrap,
  OnShutdown,
} from '@leyyo/core';
import type { VectorBase } from './base.ts';
import { VectorUnavailableError } from './vector-unavailable.error.ts';
import { vectors } from './pool.ts';

const log = logger.named('leyyo.vector.VectorHost');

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
    await Promise.all(specs.map((s) => connections.start(s)));
    this._registerChecks();
  }

  /**
   * Closes every connection; one that fails to close does not keep the others open, and its error
   * is logged.
   */
  @OnShutdown()
  async close(): Promise<void> {
    connections.stop('vector');
    const list = vectors.list();
    const results = await Promise.allSettled(list.map((d) => d.close()));
    // A failed close may lose data (a store that writes on close); it is never silent.
    results.forEach((r, index) => {
      if (r.status === 'rejected') {
        log.warn('a vector store failed to close', r.reason, { store: list[index]?.name });
      }
    });
  }

  /** How `connections` opens a store, and when (its direction, whether it is eager). */
  private _specOf(store: VectorBase): ConnectionSpec {
    return {
      area: 'vector',
      name: store.name,
      open: () => store.connect(),
      probe: () => connections.probe(store),
      unavailable: () => new VectorUnavailableError({ store: store.name, op: 'down' }),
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
