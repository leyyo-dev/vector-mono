import { BaseError, ErrorDef } from '@leyyo/core';

/** Any other failure of the store or its library. */
@ErrorDef({
  message: 'Vector store {{store}} failed ({{op}})',
  fqn: 'leyyo.vector.VectorDatabaseError',
})
export class VectorDatabaseError extends BaseError {}
