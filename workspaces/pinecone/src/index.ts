import './guard.ts';

export {
  PineconeVectorSetup,
  PineconeVectorStore,
  type PineconeVectorOptions,
  type PineconeVectorSetupOptions,
} from './pinecone.ts';
// The only Pinecone client of the process; applications import it from here.
export * as pinecone from '@pinecone-database/pinecone';
