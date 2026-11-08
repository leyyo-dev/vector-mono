import './guard.ts';

export {
  VECTOR_SQLITE_CONFIG,
  VectorSqliteConfig,
  type VectorSqliteOptions,
} from './config/sqlite.config.ts';
export { VectorSqlite, VectorSqliteSetup, type VectorSqliteNative } from './sqlite.ts';
// The only sqlite-vec of the process; applications import it from here.
export * as sqliteVec from 'sqlite-vec';
