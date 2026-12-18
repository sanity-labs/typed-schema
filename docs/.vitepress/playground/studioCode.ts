/**
 * Writes the classic Studio schema types that `toClassicSchema()` returns as
 * a module, for the Studio tab. Runs in the run worker, where the functions
 * in the types (callbacks from the form, validation rules) still exist.
 *
 * The result is not formatted: the tab formats it with Prettier.
 */
export function studioCode(types: unknown[]): string {
  return [
    '// The classic Studio schema types that toClassicSchema() returns.',
    '// In sanity.config.ts: defineConfig({..., schema: {types}})',
    `export const types = ${print(types)}`,
    '',
  ].join('\n')
}

function print(value: unknown, key?: string): string {
  if (typeof value === 'function') {
    return key === 'validation'
      ? printValidation(value as (rule: unknown) => unknown)
      : String(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map(item => print(item)).join(', ')}]`
  }
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value)
      .filter(([, field]) => field !== undefined)
      .map(([name, field]) => `${printKey(name)}: ${print(field, name)}`)
    return `{${entries.join(', ')}}`
  }
  if (value === undefined) return 'undefined'
  return JSON.stringify(value)
}

function printKey(name: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name)
}

const CHAIN = Symbol('chain')

type Call = {method: string; args: unknown[]}

/**
 * Validation from `toClassicSchema()` is a closure, so its source says little
 * (`constrain(isRequired ? rule.required() : rule, constraints)`). It is
 * called with a stand-in for Studio's `Rule` that records the methods called
 * on it, and written out as those calls: `(rule) => rule.required().min(0)`.
 */
function printValidation(validation: (rule: unknown) => unknown): string {
  let result: unknown
  try {
    result = validation(recorder([]))
  } catch {
    return String(validation)
  }
  const printed = Array.isArray(result)
    ? `[${result.map(printChain).join(', ')}]`
    : printChain(result)
  return `(rule) => ${printed}`
}

function recorder(chain: Call[]): unknown {
  return new Proxy(
    {},
    {
      get(_target, property) {
        if (property === CHAIN) return chain
        return (...args: unknown[]) =>
          recorder([...chain, {method: String(property), args}])
      },
    },
  )
}

function printChain(value: unknown): string {
  const chain = (value as {[CHAIN]?: Call[]} | undefined)?.[CHAIN]
  if (!chain) return print(value)
  return [
    'rule',
    ...chain.map(
      ({method, args}) =>
        `${method}(${args.map(arg => print(arg)).join(', ')})`,
    ),
  ].join('.')
}
