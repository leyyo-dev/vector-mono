import './guard.ts';
import './literals.ts';

export { vectorDriverTool } from './driver-tool.ts';
export {
  VectorAuthenticationError,
  VectorDatabaseError,
  VectorQueryError,
  VectorQuotaError,
  VectorTimeoutError,
  VectorUnavailableError,
  type VectorErrorClass,
} from './errors.ts';
export { VectorHost } from './host.ts';
export { InjectVector } from './inject.ts';
export {
  vectorMetrics,
  type MetricFactory,
  type OperationResult,
  type VectorMetrics,
  type VectorOperation,
} from './metrics.ts';
export {
  VectorMemory,
  VectorMemorySetup,
  type MemoryVectorCollection,
  type MemoryVectorData,
  type VectorMemoryOptions,
} from './memory.ts';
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
