import './guard.ts';

export {
  VECTOR_WEAVIATE_CONFIG,
  VectorWeaviateConfig,
  type VectorWeaviateOptions,
} from './config/weaviate.config.ts';
export { VectorWeaviate, VectorWeaviateSetup, type VectorWeaviateNative } from './weaviate.ts';
// The only Weaviate client of the process; applications import it from here.
export { default as weaviate } from 'weaviate-client';
