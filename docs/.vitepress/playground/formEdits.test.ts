import {describe, expect, test} from 'vitest'

import {formEditChanges, randomKey, withKeys} from './formEdits'
import {type FormEdit} from './formModel'

function apply(text: string, edit: FormEdit): string {
  // applied from the end, so earlier offsets stay valid
  return formEditChanges(text, edit)
    .sort((a, b) => b.from - a.from)
    .reduce(
      (result, {from, to, insert}) =>
        result.slice(0, from) + insert + result.slice(to),
      text,
    )
}

const INPUT = `{
  // the pet's name
  "name": "Mittens",
  "tags": ["a", "b"],
}
`

describe('formEditChanges', () => {
  test('sets a field and keeps comments', () => {
    const result = apply(INPUT, {type: 'set', path: ['name'], value: 'Tom'})
    expect(result).toContain("// the pet's name")
    expect(result).toContain('"name": "Tom"')
  })

  test('creates missing objects on the way to a field', () => {
    const result = apply(INPUT, {
      type: 'set',
      path: ['owner', 'name'],
      value: 'Ada',
    })
    expect(result).toContain("// the pet's name")
    expect(result).toMatch(/"owner": \{\s*"name": "Ada"\s*\}/)
  })

  test('unsets a field', () => {
    const result = apply(INPUT, {type: 'unset', path: ['name']})
    expect(result).not.toContain('Mittens')
    expect(result).toContain('"tags"')
  })

  test('inserts into and removes from an array', () => {
    const inserted = apply(INPUT, {
      type: 'insert',
      path: ['tags'],
      index: 2,
      value: 'c',
    })
    expect(inserted).toMatch(/"a",\s*"b",\s*"c"/)
    const removed = apply(inserted, {type: 'unset', path: ['tags', 0]})
    expect(removed).toMatch(/\[\s*"b",\s*"c"\s*\]/)
  })

  test('inserts into and removes from an array at the root', () => {
    const list = '[\n  // first\n  {"_key": "a"}\n]\n'
    const inserted = apply(list, {
      type: 'insert',
      path: [],
      index: 1,
      value: {_key: 'b'},
    })
    expect(inserted).toContain('// first')
    expect(JSON.parse(inserted.replace('// first', ''))).toEqual([
      {_key: 'a'},
      {_key: 'b'},
    ])
    expect(
      JSON.parse(
        apply(inserted, {type: 'unset', path: [0]}).replace('// first', ''),
      ),
    ).toEqual([{_key: 'b'}])
  })

  test('replaces the whole input at the root path', () => {
    expect(apply(INPUT, {type: 'set', path: [], value: {_type: 'pet'}})).toBe(
      '{\n  "_type": "pet"\n}\n',
    )
  })
})

test('withKeys keys objects in arrays, at any depth', () => {
  const keyed = withKeys({
    children: [{_type: 'span', text: ''}, {_key: 'kept'}],
    tags: ['a'],
  }) as {children: {_key: string}[]; tags: string[]}
  expect(keyed.children[0]?._key).toMatch(/^[0-9a-f]{12}$/)
  expect(keyed.children[1]?._key).toBe('kept')
  expect(keyed.tags).toEqual(['a'])
})

test('randomKey makes 12 hex characters', () => {
  expect(randomKey()).toMatch(/^[0-9a-f]{12}$/)
})
