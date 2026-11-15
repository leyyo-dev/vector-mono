import { ErrorDef, TooManyRequestsError } from '@leyyo/core';

/** A rate limit, a quota or a size limit of the store stopped the call; retrying later may help. */
@ErrorDef({
  message: 'Vector store {{store}} refused the call: a limit was reached ({{op}})',
  fqn: 'leyyo.vector.VectorQuotaError',
})
export class VectorQuotaError extends TooManyRequestsError {}
