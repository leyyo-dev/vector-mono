/**
 * The Weaviate client the driver uses, for applications that need it: `import { weaviate } from '@leyyo/vector-weaviate/sdk'`. Kept
 * out of the main entry, so importing the driver loads no library; the driver loads it when a
 * store opens.
 */
export { default as weaviate } from 'weaviate-client';
