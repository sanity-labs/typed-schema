import {type Code, type Entry, literal, printRule, property, raw} from './code'
import {recordValidation, type RuleCall} from './recordValidation'

export interface Validation {
  /** A rule calls `required()` without lowering its level to a warning */
  required: boolean
  /** `number()` constraints, from `min`, `max`, `greaterThan`, `lessThan` and `integer` */
  constraints: Entry[]
  /** The rules that have no counterpart in the schema, as a `validation` function */
  rest: Code | undefined
  /** The function could not be called with a stand-in for `Rule` */
  unanalyzed: boolean
}

const NONE: Validation = {
  required: false,
  constraints: [],
  rest: undefined,
  unanalyzed: false,
}

const LEVELS = new Set(['warning', 'info'])

const CONSTRAINTS: {[method: string]: string} = {
  min: 'min',
  max: 'max',
  greaterThan: 'gt',
  lessThan: 'lt',
}

/**
 * Splits a Studio `validation` into what the schema says (required, number
 * constraints) and the rules to keep for Studio. The function is called with
 * a stand-in for `Rule` that records the calls made on it.
 * @param validation - the Studio `validation` property
 * @param isNumber - whether `min`, `max` and so on constrain a number value
 */
export function splitValidation(
  validation: unknown,
  isNumber: boolean,
): Validation {
  if (validation === undefined) {
    return NONE
  }
  if (typeof validation !== 'function') {
    return {...NONE, rest: literal(validation)}
  }
  const chains = recordValidation(
    validation as (rule: unknown, context?: unknown) => unknown,
  )
  if (!chains) {
    return {...NONE, rest: literal(validation), unanalyzed: true}
  }

  let required = false
  const constraints = new Map<string, unknown>()
  const kept: RuleCall[][] = []
  for (const chain of chains) {
    const methods = chain.map(call => call.method)
    if (methods.some(method => LEVELS.has(method))) {
      kept.push(chain)
      continue
    }
    if (methods.includes('required')) {
      required = true
    }
    if (methods.includes('error')) {
      // a custom message: keep the rule as it is
      kept.push(chain)
      continue
    }
    const rest = chain.filter(call => {
      if (call.method === 'required' || call.method === 'optional') {
        return false
      }
      if (!isNumber) return true
      const [arg] = call.args
      if (call.method === 'integer' && call.args.length === 0) {
        constraints.set('step', 1)
        return false
      }
      const constraint = CONSTRAINTS[call.method]
      if (constraint && call.args.length === 1 && typeof arg === 'number') {
        constraints.set(constraint, arg)
        return false
      }
      return true
    })
    if (rest.length > 0) {
      kept.push(rest)
    }
  }
  return {
    required,
    constraints: [...constraints].map(([name, value]) =>
      property(name, literal(value)),
    ),
    rest:
      kept.length === 0
        ? undefined
        : raw(
            `(rule: Rule) => ${
              kept.length === 1
                ? printRule(kept[0]!)
                : `[${kept.map(printRule).join(', ')}]`
            }`,
          ),
    unanalyzed: false,
  }
}
