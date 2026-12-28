import { BaseError, ErrorDef } from '@leyyo/core';
import { FQN } from './leyyo/namespace.ts';
import { VECTOR_INTERNAL_PARAMS } from './internal-params.ts';

/**
 * The call is wrong for the store: an unknown collection, a vector of another dimension, a filter
 * the store cannot run.
 */
@ErrorDef(FQN, {
  message: 'Vector store {{connection}} could not run the call ({{op}})',
  internalParams: VECTOR_INTERNAL_PARAMS,
})
export class VectorQueryError extends BaseError {}
