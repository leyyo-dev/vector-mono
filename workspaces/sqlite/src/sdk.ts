/**
 * The sqlite-vec the driver uses, for applications that need it: `import { sqliteVec } from '@leyyo/vector-sqlite/sdk'`. Kept
 * out of the main entry, so importing the driver loads no library; the driver loads it when a
 * store opens.
 */
export * as sqliteVec from 'sqlite-vec';
