/**
 * The faiss-node the driver uses, for applications that need it: `import { faiss } from '@leyyo/vector-faiss/sdk'`. Kept
 * out of the main entry, so importing the driver loads no library; the driver loads it when a
 * store opens.
 */
export { default as faiss } from 'faiss-node';
