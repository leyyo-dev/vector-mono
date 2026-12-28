import { ErrorDef, GatewayTimeoutError } from '@leyyo/core';
import { FQN } from './leyyo/namespace.ts';
import { VECTOR_INTERNAL_PARAMS } from './internal-params.ts';

/**
 * One call ran out of time: the timeout of the connection (`timeoutMs`), of the library or of the
 * store. Retrying later may help (504); the connection stays up.
 */
@ErrorDef(FQN, {
  message: 'Vector store {{connection}} did not finish the call in time ({{op}})',
  internalParams: VECTOR_INTERNAL_PARAMS,
})
export class VectorTimeoutError extends GatewayTimeoutError {}
