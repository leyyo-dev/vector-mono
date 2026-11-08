import './guard.ts';

export {
  VECTOR_PINECONE_CONFIG,
  VectorPineconeConfig,
  type VectorPineconeOptions,
} from './config/pinecone.config.ts';
export { VectorPinecone, VectorPineconeSetup, type VectorPineconeNative } from './pinecone.ts';
// The only Pinecone client of the process; applications import it from here.
export * as pinecone from '@pinecone-database/pinecone';
