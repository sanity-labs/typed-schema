import {chainOf, type RuleCall} from './recordValidation'

/**
 * A small syntax tree for the generated source, so it can be laid out to a
 * line width and so references to named types can be found before printing.
 */
export type Code =
  | {kind: 'raw'; text: string}
  /** A function, printed from its source */
  | {kind: 'function'; source: string}
  /** A reference to the const generated for a named Studio type */
  | {kind: 'ref'; type: string}
  | {kind: 'call'; callee: string; args: Code[]}
  | {kind: 'array'; items: Code[]}
  | ObjectCode

type ObjectCode = {
  kind: 'object'
  entries: Entry[]
  /** The shape of an object or document: its properties can be getters */
  shape?: boolean
}

export type Entry =
  | {kind: 'property'; key: string; value: Code}
  | {kind: 'comment'; text: string}

export const raw = (text: string): Code => ({kind: 'raw', text})

export const ref = (type: string): Code => ({kind: 'ref', type})

/** A call to a schema creator: `s.<name>(...)` */
export const call = (name: string, ...args: Code[]): Code => ({
  kind: 'call',
  callee: `s.${name}`,
  args,
})

export const array = (items: Code[]): Code => ({kind: 'array', items})

export const object = (entries: Entry[]): Code => ({kind: 'object', entries})

export const shape = (entries: Entry[]): Code => ({
  kind: 'object',
  entries,
  shape: true,
})

export const property = (key: string, value: Code): Entry => ({
  kind: 'property',
  key,
  value,
})

export const comment = (text: string): Entry => ({kind: 'comment', text})

/**
 * A value from a Studio schema definition as code. Functions are printed from their
 * source, and rules recorded by `recordValidation` as the calls made on them.
 */
export function literal(value: unknown): Code {
  const chain = chainOf(value)
  if (chain) {
    return raw(printRule(chain))
  }
  if (typeof value === 'function') {
    return {kind: 'function', source: String(value).trim()}
  }
  if (value instanceof RegExp) {
    return raw(String(value))
  }
  if (Array.isArray(value)) {
    return array(value.map(literal))
  }
  if (typeof value === 'object' && value !== null) {
    return object(
      Object.entries(value)
        .filter(([, item]) => item !== undefined)
        .map(([name, item]) => property(name, literal(item))),
    )
  }
  if (typeof value === 'string') return raw(quote(value))
  // `undefined` in an array, say
  return raw(JSON.stringify(value) ?? 'undefined')
}

/** A recorded rule as the calls made on it: `rule.required().min(1)` */
export function printRule(chain: RuleCall[]): string {
  return [
    'rule',
    ...chain.map(
      ({method, args}) =>
        `${method}(${args.map(arg => print(literal(arg), DETACHED, '', 0)).join(', ')})`,
    ),
  ].join('.')
}

/** A string literal in single quotes */
function quote(text: string): string {
  return `'${JSON.stringify(text)
    .slice(1, -1)
    .replaceAll('\\"', '"')
    .replaceAll("'", "\\'")}'`
}

const METHOD = /^(async\s+)?(\*\s*)?([A-Za-z_$][\w$]*)\s*\(/

/** The name of a function written as method shorthand: `prepare(value) {...}` */
function methodName(source: string): string | undefined {
  const name = METHOD.exec(source)?.[3]
  return name === 'function' || name === 'async' ? undefined : name
}

/** A function's source as an expression: method shorthand becomes a `function` */
function toExpression(source: string): string {
  return methodName(source) === undefined
    ? source
    : source.replace(
        METHOD,
        (_match, isAsync = '', star = '') =>
          `${isAsync}function${star ? '*' : ''} (`,
      )
}

/** A property key, quoted unless it is an identifier */
function printKey(name: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(name) ? name : quote(name)
}

const WIDTH = 80

export interface RenderOptions {
  /** The const name of each named type */
  names: ReadonlyMap<string, string>
  /**
   * The named types whose consts are declared after the code being printed.
   * A shape property that refers to one becomes a getter, so the reference
   * is read only once the const exists, and any other reference to one is
   * wrapped in `lazy()`.
   */
  forward: ReadonlySet<string>
}

interface State extends RenderOptions {
  /** Inside a getter, where every const exists by the time it runs */
  deferred: boolean
}

// for values printed apart from any declaration, which have no references
const DETACHED: State = {names: new Map(), forward: new Set(), deferred: false}

/**
 * Prints code, on one line where it fits within the line width
 * @param offset - the column the code starts at
 */
export function render(
  code: Code,
  options: RenderOptions,
  offset: number,
): string {
  return print(code, {...options, deferred: false}, '', offset)
}

/**
 * @param offset - the column the code starts at, and the characters after it
 * on its line
 */
function print(
  code: Code,
  state: State,
  indent: string,
  offset = indent.length + 1,
): string {
  switch (code.kind) {
    case 'raw':
      return code.text
    case 'function':
      return reindent(toExpression(code.source), indent)
    case 'ref':
      return printRef(code.type, state)
  }
  const flat = printFlat(code, state)
  if (flat !== undefined && offset + flat.length <= WIDTH) {
    return flat
  }
  const inner = `${indent}  `
  switch (code.kind) {
    case 'call':
      if (code.args.length === 1) {
        // the argument opens on the line of the call: `s.object({`
        return `${code.callee}(${print(
          code.args[0]!,
          state,
          indent,
          offset + code.callee.length + 2,
        )})`
      }
      return `${code.callee}(\n${code.args
        .map(arg => `${inner}${print(arg, state, inner)},\n`)
        .join('')}${indent})`
    case 'array':
      return `[\n${code.items
        .map(item => `${inner}${print(item, state, inner)},\n`)
        .join('')}${indent}]`
    case 'object':
      return `{\n${code.entries
        .map(entry => `${inner}${printEntry(entry, code, state, inner)}\n`)
        .join('')}${indent}}`
  }
}

function printRef(type: string, state: State) {
  const name = state.names.get(type)!
  return state.forward.has(type) && !state.deferred
    ? `s.lazy(() => ${name})`
    : name
}

function isGetter(value: Code, parent: ObjectCode, state: State) {
  return (
    parent.shape === true &&
    !state.deferred &&
    refsIn(value).some(({type}) => state.forward.has(type))
  )
}

function printEntry(
  entry: Entry,
  parent: ObjectCode,
  state: State,
  indent: string,
) {
  if (entry.kind === 'comment') {
    return `// ${entry.text}`
  }
  const {value} = entry
  if (value.kind === 'function' && methodName(value.source) === entry.key) {
    // method shorthand, as it was written
    return `${reindent(value.source, indent)},`
  }
  if (isGetter(value, parent, state)) {
    const body = `${indent}  `
    const printed = print(
      value,
      {...state, deferred: true},
      body,
      body.length + 'return '.length,
    )
    return `get ${printKey(entry.key)}() {\n${body}return ${printed}\n${indent}},`
  }
  return `${printKey(entry.key)}: ${print(
    value,
    state,
    indent,
    indent.length + printKey(entry.key).length + 3,
  )},`
}

/** Function source over several lines, indented to where it is printed */
function reindent(source: string, indent: string) {
  const [first, ...rest] = source.split('\n')
  // the closing line of a function is indented one level less than its body
  const base = Math.min(
    ...rest
      .filter(line => line.trim() !== '')
      .map(line => /^\s*/.exec(line)![0].length),
  )
  return [
    first,
    ...rest.map(line =>
      line.trim() === '' ? '' : `${indent}${line.slice(base)}`,
    ),
  ].join('\n')
}

function printFlat(code: Code, state: State): string | undefined {
  switch (code.kind) {
    case 'raw':
      return code.text
    case 'function':
      return code.source.includes('\n') ? undefined : toExpression(code.source)
    case 'ref':
      return printRef(code.type, state)
    case 'call': {
      const args = code.args.map(arg => printFlat(arg, state))
      return args.every(arg => arg !== undefined)
        ? `${code.callee}(${args.join(', ')})`
        : undefined
    }
    case 'array': {
      const items = code.items.map(item => printFlat(item, state))
      return items.every(item => item !== undefined)
        ? `[${items.join(', ')}]`
        : undefined
    }
    case 'object': {
      const entries: string[] = []
      for (const entry of code.entries) {
        if (entry.kind === 'comment' || isGetter(entry.value, code, state)) {
          return undefined
        }
        const {value} = entry
        if (
          value.kind === 'function' &&
          methodName(value.source) === entry.key
        ) {
          if (value.source.includes('\n')) return undefined
          entries.push(value.source)
          continue
        }
        const printed = printFlat(value, state)
        if (printed === undefined) return undefined
        entries.push(`${printKey(entry.key)}: ${printed}`)
      }
      return `{${entries.join(', ')}}`
    }
  }
}

/**
 * The named types a piece of code refers to. A reference in the shape of an
 * object is `deferrable`: it can be printed in a getter, read only once every
 * const is declared.
 */
export function refsIn(
  code: Code,
  deferrable = false,
): {type: string; deferrable: boolean}[] {
  switch (code.kind) {
    case 'raw':
    case 'function':
      return []
    case 'ref':
      return [{type: code.type, deferrable}]
    case 'call':
      return code.args.flatMap(arg => refsIn(arg, deferrable))
    case 'array':
      return code.items.flatMap(item => refsIn(item, deferrable))
    case 'object':
      return code.entries.flatMap(entry =>
        entry.kind === 'property'
          ? refsIn(entry.value, deferrable || code.shape === true)
          : [],
      )
  }
}
