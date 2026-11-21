// leyyo-define:literal
const ITEMS = ['cosine', 'euclidean', 'dot'] as const;
/**
 * How a collection measures how close two vectors are. Every driver gives the distance in the same
 * form, lower is closer: `cosine` is `1 - cosine similarity`, `euclidean` the L2 distance (not its
 * square), `dot` the negative dot product.
 */
export type VectorMetric = (typeof ITEMS)[number];
/** Every value of `VectorMetric`. */
export const VectorMetricItems: readonly [VectorMetric, ...VectorMetric[]] = ITEMS;
