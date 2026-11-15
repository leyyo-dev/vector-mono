import { BaseError, ErrorDef } from '@leyyo/core';

/**
 * The call is wrong for the store: an unknown collection, a vector of another dimension, a filter
 * the store cannot run.
 */
@ErrorDef({
  message: 'Vector store {{store}} could not run the call ({{op}})',
  fqn: 'leyyo.vector.VectorQueryError',
})
export class VectorQueryError extends BaseError {}
