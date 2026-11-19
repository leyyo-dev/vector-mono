import {
  connections,
  logger,
  Injectable,
  type Connection,
  healthChecks,
  OnBootstrap,
  OnShutdown,
} from '@leyyo/core';
import { VectorUnavailableError } from './vector-unavailable.error.ts';
import { vectors, type VectorPoolImpl } from './pool.ts';

const log = logger.named('leyyo.vector.VectorHost');

// The pool with the methods the package uses itself.
const storePool = vectors as VectorPoolImpl;

/**
 * Puts the vector stores into the lifecycle: they open at bootstrap and close at shutdown.
 * Every connection gets a non-critical health check, `vector-<name>`, in `healthChecks` of
 * `@leyyo/core`, and `vectorMetrics` measures the operations; they run once the application has
 * plugged a health and metrics package into the core. Joins the application when the package is imported; never call it yourself.
 */
@Injectable()
export class VectorHost {
  /**
   * Attaches the setups left without `.attach()`, then opens every connection; a required one that
   * fails stops the start, an optional one (`.optional()`) is tried again in the background.
   */
  @OnBootstrap()
  async connect(): Promise<void> {
    storePool.verify();
    await Promise.all(
      storePool.list().map((d) =>
        connections.open({
          area: 'vector',
          name: d.name,
          open: () => d.connect(),
          probe: () => (d.isConnected ? d.ping() : d.connect()),
          unavailable: () => new VectorUnavailableError({ store: d.name, op: 'down' }),
        }),
      ),
    );
    this._registerChecks();
  }

  /**
   * Closes every connection; one that fails to close does not keep the others open, and its error
   * is logged.
   */
  @OnShutdown()
  async close(): Promise<void> {
    connections.stop('vector');
    const list = storePool.list();
    const results = await Promise.allSettled(list.map((d) => d.close()));
    // A failed close may lose data (a store that writes on close); it is never silent.
    results.forEach((r, index) => {
      if (r.status === 'rejected') {
        log.warn('a vector store failed to close', r.reason, { store: list[index]?.name });
      }
    });
  }

  /** A non-critical check per connection, registered once per process. */
  private _registerChecks(): void {
    for (const connection of storePool.list()) {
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
