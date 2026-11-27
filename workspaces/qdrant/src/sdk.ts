/**
 * The Qdrant client the driver uses, for applications that need it: `import { qdrant } from '@leyyo/vector-qdrant/sdk'`. Kept
 * out of the main entry, so importing the driver loads no library; the driver loads it when a
 * store opens.
 */
export * as qdrant from '@qdrant/js-client-rest';
