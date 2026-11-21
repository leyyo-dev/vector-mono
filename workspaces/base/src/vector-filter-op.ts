// leyyo-define:literal
const ITEMS = ['eq', 'not-eq', 'gt', 'gte', 'lt', 'lte', 'in', 'not-in'] as const;
/**
 * The operator of a filter condition, the names of the leyyo list filters: `eq` to `lte` take one
 * value (`gt` to `lte` only numbers), `in` and `not-in` one or more.
 */
export type VectorFilterOp = (typeof ITEMS)[number];
/** Every value of `VectorFilterOp`. */
export const VectorFilterOpItems: readonly [VectorFilterOp, ...VectorFilterOp[]] = ITEMS;
