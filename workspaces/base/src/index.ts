import './guard.ts';
import './literals.ts';
import type { MetricBackend } from '@leyyo/core';

export { vectorDriverTool, type VectorDriverTool } from './driver-tool.ts';
export { VectorAuthenticationError } from './vector-authentication.error.ts';
export { VectorDatabaseError } from './vector-database.error.ts';
export { VectorQueryError } from './vector-query.error.ts';
export { VectorQuotaError } from './vector-quota.error.ts';
export { VectorTimeoutError } from './vector-timeout.error.ts';
export { VectorUnavailableError } from './vector-unavailable.error.ts';
export type { VectorErrorClass } from './base.ts';
export { VectorHost } from './host.ts';
export { InjectVector } from './inject.ts';
export {
  vectorMetrics,
  type OperationResult,
  type VectorMetrics,
  type VectorOperation,
} from './metrics.ts';

/**
 * @deprecated The vector base creates its metrics through `metricFactory` of `@leyyo/core` and takes no
 * factory any more; use `MetricBackend` of `@leyyo/core`. This alias goes away in the next release.
 */
export type MetricFactory = MetricBackend;
export {
  VectorMemory,
  VectorMemorySetup,
  type MemoryVectorCollection,
  type MemoryVectorData,
  type VectorMemoryOptions,
} from './testing/memory.ts';
export { vectors, type VectorPool, type VectorBaseClass } from './pool.ts';
export { VectorSetup, type VectorFactory, type VectorSetupLeyyo } from './setup.ts';
export {
  VECTOR_DEFAULT_NAME,
  VectorBase,
  type VectorBaseLeyyo,
  type VectorOptions,
  type VectorRoot,
  type VectorSettings,
  type VectorCollectionShape,
  type VectorCollectionSpec,
  type VectorCondition,
  type VectorFilter,
  type VectorMatch,
  type VectorMetadata,
  type VectorQuery,
  type VectorRecord,
  type VectorScalar,
  type VectorSearch,
} from './base.ts';
export { VectorFieldTypeItems, type VectorFieldType } from './vector-field-type.ts';
export { VectorFilterOpItems, type VectorFilterOp } from './vector-filter-op.ts';
export { VectorMetricItems, type VectorMetric } from './vector-metric.ts';
export type { VectorHook } from './hooks.ts';
export type { SecretDigest, SourceClosed, SourceOpened } from '@leyyo/core';
