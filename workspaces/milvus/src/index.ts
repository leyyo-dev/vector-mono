import './guard.ts';

export {
  VECTOR_MILVUS_CONFIG,
  VectorMilvusConfig,
  type VectorMilvusOptions,
} from './config/milvus.config.ts';
export { VectorMilvus, VectorMilvusSetup, type VectorMilvusNative } from './milvus.ts';
// The only Milvus client of the process; applications import it from here.
export * as milvus from '@zilliz/milvus2-sdk-node';
