import { Injectable, OnBootstrap, OnShutdown, packageGuard } from '@leyyo/core';
import { vectorMetrics } from './metrics.ts';
import { vectors, type VectorPoolImpl } from './pool.ts';

// The pool with the methods the package uses itself.
const storePool = vectors as VectorPoolImpl;

// Names of the health checks registered so far; a check is registered once per process.
const checked = new Set<string>();

/**
 * Puts the vector stores into the lifecycle: they open at bootstrap and close at shutdown.
 * When the application has imported `@leyyo/app-infra`, every connection gets a non-critical
 * health check, `vector-<name>`, and `vectorMetrics` measures the operations. Joins the
 * application when the package is imported; never call it yourself.
 */
@Injectable()
export class VectorHost {
  /**
   * Opens every attached connection; one that fails stops the start.
   * @throws {DeveloperError} `leyyo.vector.not-attached` when a setup was never attached.
   */
  @OnBootstrap()
  async connect(): Promise<void> {
    storePool.verify();
    await Promise.all(storePool.list().map((d) => d.connect()));
    await this._attachInfra();
  }

  /** Closes every connection; one that fails to close does not keep the others open. */
  @OnShutdown()
  async close(): Promise<void> {
    await Promise.allSettled(storePool.list().map((d) => d.close()));
  }

  /**
   * A check per connection and the metrics of `vectorMetrics`, when the application has imported
   * `@leyyo/app-infra`; it is never loaded from here, so an application without it gets no infra
   * endpoints.
   */
  private async _attachInfra(): Promise<void> {
    if (!packageGuard.has('@leyyo/app-infra')) {
      return;
    }
    const infra = await import('@leyyo/app-infra');
    vectorMetrics.attach(infra.metrics);
    for (const connection of storePool.list()) {
      const name = `vector-${connection.name}`;
      if (!checked.has(name)) {
        infra.health.register({ name, critical: false, check: () => connection.ping() });
        checked.add(name);
      }
    }
  }
}
