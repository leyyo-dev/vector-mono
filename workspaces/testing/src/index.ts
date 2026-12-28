// The shared tests of the vector packages. They need Vitest, so they live in this test-only
// package (a dev dependency); the fakes that need no Vitest stay in `@leyyo/vector/testing`.
import './leyyo/guard.ts';

export { vectorSuite, type VectorSuiteTarget } from './suite.ts';
