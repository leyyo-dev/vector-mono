import { ErrorDef, ServiceUnavailableError } from '@leyyo/core';

/**
 * The store could not be reached, the connection broke or it failed on its side; retrying later
 * may help. The only class that marks an optional connection down (503).
 */
@ErrorDef({
  message: 'Vector store {{store}} is unavailable ({{op}})',
  fqn: 'leyyo.vector.VectorUnavailableError',
})
export class VectorUnavailableError extends ServiceUnavailableError {}
