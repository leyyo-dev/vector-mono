import './guard.ts';

export { SqliteVectorSetup, SqliteVectorStore, type SqliteVectorSetupOptions } from './sqlite.ts';
// The only sqlite-vec of the process; applications import it from here.
export * as sqliteVec from 'sqlite-vec';
