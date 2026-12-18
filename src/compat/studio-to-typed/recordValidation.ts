const CHAIN = Symbol('chain')

/** One method call on Studio's `Rule` */
export type RuleCall = {method: string; args: unknown[]}

/**
 * The rules a Studio `validation` function returns, each as the calls made on
 * the `Rule` it was given, or `undefined` if the function could not be called
 * with a stand-in for `Rule`: it reads the validation context, say, or does
 * something with the rule other than calling its methods.
 */
export function recordValidation(
  validation: (rule: unknown, context?: unknown) => unknown,
): RuleCall[][] | undefined {
  let result: unknown
  try {
    result = validation(recorder([]))
  } catch {
    return undefined
  }
  const rules = Array.isArray(result) ? result : [result]
  const chains = rules.map(chainOf)
  return chains.every(chain => chain !== undefined) ? chains : undefined
}

/** The calls a recorded rule was built with, if `value` is one */
export function chainOf(value: unknown): RuleCall[] | undefined {
  return typeof value === 'object' && value !== null && CHAIN in value
    ? (value as {[CHAIN]: RuleCall[]})[CHAIN]
    : undefined
}

/**
 * A stand-in for Studio's `Rule` that records the methods called on it. Every
 * method returns a new recorder, so a chain like `rule.required().min(1)` is
 * recorded as two calls, and a rule passed as an argument (`rule.valueOfField
 * ('x')`) can be told from other values.
 */
function recorder(chain: RuleCall[]): unknown {
  return new Proxy(
    {},
    {
      has(_target, property) {
        return property === CHAIN
      },
      get(_target, property) {
        if (property === CHAIN) return chain
        // not a thenable, so an `async` validation fails instead of hanging
        if (property === 'then' || typeof property === 'symbol') {
          return undefined
        }
        return (...args: unknown[]) =>
          recorder([...chain, {method: property, args}])
      },
    },
  )
}
