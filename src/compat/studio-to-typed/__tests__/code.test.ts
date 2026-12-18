import {describe, expect, test} from 'vitest'

import {call, literal, object, property, ref, render, shape} from '../code'

const options = {names: new Map([['a', 'A']]), forward: new Set<string>()}
const forward = {...options, forward: new Set(['a'])}

describe('render', () => {
  test('a forward reference outside a shape is lazy', () => {
    expect(render(call('array', ref('a')), forward, 0)).toBe(
      's.array(s.lazy(() => A))',
    )
  })

  test('a forward reference in a shape is read in a getter', () => {
    expect(
      render(
        call('object', shape([property('a', call('optional', ref('a')))])),
        forward,
        0,
      ),
    ).toBe(`s.object({
  get a() {
    return s.optional(A)
  },
})`)
  })

  test('calls with several arguments break over lines when too long', () => {
    expect(
      render(
        call(
          'object',
          object([property('first', literal('x'.repeat(40)))]),
          object([property('title', literal('y'.repeat(40)))]),
        ),
        options,
        0,
      ),
    ).toBe(`s.object(
  {first: '${'x'.repeat(40)}'},
  {title: '${'y'.repeat(40)}'},
)`)
  })
})

describe('literal', () => {
  const print = (value: unknown) => render(literal(value), options, 0)
  // oxlint-disable-next-line no-new-func -- for a function with a known source
  const source = (text: string) => new Function(`return ${text}`)()

  test('short methods stay on one line', () => {
    expect(print({b: source('({b(x) { return x }}).b')})).toBe(
      '{b(x) { return x }}',
    )
  })

  test('strings, regular expressions and undefined in arrays', () => {
    expect(print(["it's", /a"b/g, undefined, 1, null])).toBe(
      `['it\\'s', /a"b/g, undefined, 1, null]`,
    )
  })

  test('keys that are not identifiers are quoted', () => {
    expect(print({'a-b': 1, c: undefined})).toBe("{'a-b': 1}")
  })

  test('functions are printed from their source, reindented', () => {
    expect(
      print({
        a: source('(x) => x'),
        other: source('({b(x) { return x }}).b'),
        prepare: source(`({prepare(x) {
            if (x) {

              return x
            }
          }}).prepare`),
        c: source('({async *c() {}}).c'),
        renamed: source('({async *g() {}}).g'),
        multiline: source('(x) => {\n  return x\n}'),
        inArray: [source('(x) => {\n  return x\n}')],
        d: source('({async d() {}}).d'),
        e: source('({e: async function () {}}).e'),
      }),
    ).toBe(`{
  a: (x) => x,
  other: function (x) { return x },
  prepare(x) {
    if (x) {

      return x
    }
  },
  async *c() {},
  renamed: async function* () {},
  multiline: (x) => {
    return x
  },
  inArray: [
    (x) => {
      return x
    },
  ],
  async d() {},
  e: async function () {},
}`)
  })
})
