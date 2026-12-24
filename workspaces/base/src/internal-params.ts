/**
 * The params of the package's errors that tell the inside of the service: the code that catches
 * an error reads them and the log writes them, but no caller gets them (`internalParams` of
 * `@ErrorDef`), so the default answer of a failed call names no connection, driver or collection.
 * A service that wants a field in its answer turns the error into its own.
 */
export const VECTOR_INTERNAL_PARAMS: readonly string[] = ['connection', 'driver', 'collection'];
