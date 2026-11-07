import './guard.ts';

export { QdrantVectorSetup, QdrantVectorStore, type QdrantVectorSetupOptions } from './qdrant.ts';
// The only Qdrant client of the process; applications import it from here.
export * as qdrant from '@qdrant/js-client-rest';
