import { BaseError, ErrorDef } from '@leyyo/core';
import { FQN } from './leyyo/namespace.ts';
import { VECTOR_INTERNAL_PARAMS } from './internal-params.ts';

/**
 * The store refused the credentials, or they have no right to what was asked: a problem of the
 * setup (500), not of the connection, so it never marks the connection down.
 */
@ErrorDef(FQN, {
  message: 'Vector store {{connection}} refused the credentials or a grant ({{op}})',
  internalParams: VECTOR_INTERNAL_PARAMS,
})
export class VectorAuthenticationError extends BaseError {}
