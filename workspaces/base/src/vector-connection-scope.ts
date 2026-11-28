// leyyo-define:literal
const ITEMS = ['process', 'request'] as const;
/**
 * How long the client of a vector store lives (`connectionScope` of the options): `process`, opened
 * once (at bootstrap when eager, else on the first call) and shared by every call until shutdown
 * (Node.js); `request`, one per request, for a runtime that forbids reusing a socket across
 * requests (Cloudflare Workers).
 */
export type VectorConnectionScope = (typeof ITEMS)[number];
/** Every `VectorConnectionScope`. */
export const VectorConnectionScopeItems: readonly [
  VectorConnectionScope,
  ...VectorConnectionScope[],
] = ITEMS;
