import { BaseError, ErrorDef } from '@leyyo/core';
import { FQN } from './namespace.ts';

/**
 * The store refused the credentials, or they have no right to what was asked: a problem of the
 * setup (500), not of the connection, so it never marks the connection down.
 */
@ErrorDef(FQN, {
  message: 'Vector store {{connection}} refused the credentials or a grant ({{op}})',
})
export class VectorAuthenticationError extends BaseError {}
