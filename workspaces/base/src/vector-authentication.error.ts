import { BaseError, ErrorDef } from '@leyyo/core';

/**
 * The store refused the credentials, or they have no right to what was asked: a problem of the
 * setup (500), not of the connection, so it never marks the connection down.
 */
@ErrorDef({
  message: 'Vector store {{store}} refused the credentials or a grant ({{op}})',
  fqn: 'leyyo.vector.VectorAuthenticationError',
})
export class VectorAuthenticationError extends BaseError {}
