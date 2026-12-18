/**
 * The definitions without their `validation` functions, for tests that check
 * the shape of the output. `form.test.ts` checks validation.
 */
export function withoutValidation<T>(definitions: T): T {
  return JSON.parse(
    JSON.stringify(definitions, (key, value: unknown) =>
      key === 'validation' ? undefined : value,
    ),
  )
}
