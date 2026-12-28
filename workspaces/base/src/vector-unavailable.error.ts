import { ErrorDef, ServiceUnavailableError } from '@leyyo/core';
import { FQN } from './leyyo/namespace.ts';
import { VECTOR_INTERNAL_PARAMS } from './internal-params.ts';

/**
 * The store could not be reached, the connection broke or it failed on its side; retrying later
 * may help. The only class that marks an optional connection down (503).
 */
@ErrorDef(FQN, {
  message: 'Vector store {{connection}} is unavailable ({{op}})',
  internalParams: VECTOR_INTERNAL_PARAMS,
})
export class VectorUnavailableError extends ServiceUnavailableError {}
