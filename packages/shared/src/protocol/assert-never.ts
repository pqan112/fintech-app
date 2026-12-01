/**
 * Exhaustiveness check for switch statements over a discriminated union.
 * If a new event type is added and a switch forgets it, `value` is no longer `never`
 * and the build fails: the compiler finds the missing case, not a user in production.
 */
export function assertNever(value: never): never {
  throw new Error(`Unhandled variant: ${JSON.stringify(value)}`);
}
