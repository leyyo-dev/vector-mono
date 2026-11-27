/**
 * The Chroma client the driver uses, for applications that need it: `import { chroma } from '@leyyo/vector-chroma/sdk'`. Kept
 * out of the main entry, so importing the driver loads no library; the driver loads it when a
 * store opens.
 */
export * as chroma from 'chromadb';
