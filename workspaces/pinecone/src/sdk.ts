/**
 * The Pinecone client the driver uses, for applications that need it: `import { pinecone } from '@leyyo/vector-pinecone/sdk'`. Kept
 * out of the main entry, so importing the driver loads no library; the driver loads it when a
 * store opens.
 */
export * as pinecone from '@pinecone-database/pinecone';
