// The shared tests (they need Vitest); `@leyyo/vector/testing` loads without it, so a script or
// an example can take its memory drivers and helpers next to those of other packages.
export { vectorSuite, type VectorSuiteTarget } from './suite.ts';
