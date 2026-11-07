// samet-define:literal
const ITEMS = ['string', 'number', 'boolean'] as const;
/** The type of a metadata field that filters use, declared when the collection is created. */
export type VectorFieldType = (typeof ITEMS)[number];
/** Every value of `VectorFieldType`. */
export const VectorFieldTypeItems: readonly [VectorFieldType, ...VectorFieldType[]] = ITEMS;
