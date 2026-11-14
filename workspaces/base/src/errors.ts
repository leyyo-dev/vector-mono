import {
  BaseError,
  ErrorDef,
  GatewayTimeoutError,
  ServiceUnavailableError,
  TooManyRequestsError,
} from '@leyyo/core';

/**
 * The store could not be reached, the connection broke or it failed on its side; retrying later
 * may help. The only class that marks an optional connection down (503).
 */
@ErrorDef({
  message: 'Vector store {{store}} is unavailable ({{op}})',
  fqn: 'leyyo.vector.VectorUnavailableError',
})
export class VectorUnavailableError extends ServiceUnavailableError {}

/**
 * The store refused the credentials, or they have no right to what was asked: a problem of the
 * setup (500), not of the connection, so it never marks the connection down.
 */
@ErrorDef({
  message: 'Vector store {{store}} refused the credentials or a grant ({{op}})',
  fqn: 'leyyo.vector.VectorAuthenticationError',
})
export class VectorAuthenticationError extends BaseError {}

/**
 * One call ran out of time: the timeout of the connection (`timeoutMs`), of the library or of the
 * store. Retrying later may help (504); the connection stays up.
 */
@ErrorDef({
  message: 'Vector store {{store}} did not finish the call in time ({{op}})',
  fqn: 'leyyo.vector.VectorTimeoutError',
})
export class VectorTimeoutError extends GatewayTimeoutError {}

/** A rate limit, a quota or a size limit of the store stopped the call; retrying later may help. */
@ErrorDef({
  message: 'Vector store {{store}} refused the call: a limit was reached ({{op}})',
  fqn: 'leyyo.vector.VectorQuotaError',
})
export class VectorQuotaError extends TooManyRequestsError {}

/**
 * The call is wrong for the store: an unknown collection, a vector of another dimension, a filter
 * the store cannot run.
 */
@ErrorDef({
  message: 'Vector store {{store}} could not run the call ({{op}})',
  fqn: 'leyyo.vector.VectorQueryError',
})
export class VectorQueryError extends BaseError {}

/** Any other failure of the store or its library. */
@ErrorDef({
  message: 'Vector store {{store}} failed ({{op}})',
  fqn: 'leyyo.vector.VectorDatabaseError',
})
export class VectorDatabaseError extends BaseError {}

/** One of the error classes of the package; a driver maps the errors of its library to them. */
export type VectorErrorClass =
  | typeof VectorUnavailableError
  | typeof VectorAuthenticationError
  | typeof VectorTimeoutError
  | typeof VectorQuotaError
  | typeof VectorQueryError
  | typeof VectorDatabaseError;
