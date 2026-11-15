import { ErrorDef, GatewayTimeoutError } from '@leyyo/core';

/**
 * One call ran out of time: the timeout of the connection (`timeoutMs`), of the library or of the
 * store. Retrying later may help (504); the connection stays up.
 */
@ErrorDef({
  message: 'Vector store {{store}} did not finish the call in time ({{op}})',
  fqn: 'leyyo.vector.VectorTimeoutError',
})
export class VectorTimeoutError extends GatewayTimeoutError {}
