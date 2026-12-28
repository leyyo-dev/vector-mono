import { ErrorDef, TooManyRequestsError } from '@leyyo/core';
import { FQN } from './leyyo/namespace.ts';
import { VECTOR_INTERNAL_PARAMS } from './internal-params.ts';

/** A rate limit, a quota or a size limit of the store stopped the call; retrying later may help. */
@ErrorDef(FQN, {
  message: 'Vector store {{connection}} refused the call: a limit was reached ({{op}})',
  internalParams: VECTOR_INTERNAL_PARAMS,
})
export class VectorQuotaError extends TooManyRequestsError {}
