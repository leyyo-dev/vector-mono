import { BaseError, ErrorDef } from '@leyyo/core';
import { FQN } from './leyyo/namespace.ts';
import { VECTOR_INTERNAL_PARAMS } from './internal-params.ts';

/** Any other failure of the store or its library. */
@ErrorDef(FQN, {
  message: 'Vector store {{connection}} failed ({{op}})',
  internalParams: VECTOR_INTERNAL_PARAMS,
})
export class VectorDatabaseError extends BaseError {}
