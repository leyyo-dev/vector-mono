import './guard.ts';

export {
  WeaviateVectorSetup,
  WeaviateVectorStore,
  type WeaviateVectorSetupOptions,
} from './weaviate.ts';
// The only Weaviate client of the process; applications import it from here.
export { default as weaviate } from 'weaviate-client';
