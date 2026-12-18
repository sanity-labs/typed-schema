import {expect, test} from 'vitest'

import {array} from '../creators/array'
import {enum as enumOf} from '../creators/enum'
import {literal} from '../creators/literal'
import {number} from '../creators/number'
import {object} from '../creators/object'
import {string} from '../creators/string'
import {union} from '../creators/union'
import * as s from '../index'
import {parse} from '../parse'

test('define string array enum', () => {
  const Enum = enumOf(['a', 'b', 'c'])
  expect(Enum.enum.a).toEqual('a')
  expect(Enum.enum.b).toEqual('b')
  expect(Enum.enum.c).toEqual('c')
})

test('define object literal enum', () => {
  const Enum = enumOf({foo: 'a', bar: 'b', baz: 'c'})
  expect(Enum.enum.foo).toEqual('a')
  expect(Enum.enum.bar).toEqual('b')
  expect(Enum.enum.baz).toEqual('c')
})

test('define object literal enum as const', () => {
  const enumDef = {foo: 'a', bar: 1, baz: 'c'} as const

  const Enum = enumOf(enumDef)
  expect(Enum.enum.foo).toEqual('a')
  expect(Enum.enum.bar).toEqual(1)
  expect(Enum.enum.baz).toEqual('c')
})

test('parse string array enum', () => {
  expect(parse(enumOf(['a', 'b', 'c']), 'a')).toEqual({ok: true, value: 'a'})
  expect(parse(enumOf(['a', 'b', 'c']), 'x')).toMatchInlineSnapshot(`
    {
      "error": ParseError {
        "issues": [
          {
            "code": "INVALID_ENUM_VALUE",
            "message": "Input doesn't match any of the valid enum values",
            "path": [],
          },
        ],
        "message": "Invalid input at <root>: Input doesn't match any of the valid enum values",
      },
      "ok": false,
    }
  `)
})

test('parse object literal enum', () => {
  expect(parse(enumOf({foo: 'a', bar: 'b', baz: 'c'}), 'a')).toEqual({
    ok: true,
    value: 'a',
  })
  expect(parse(enumOf(['a', 'b', 'c']), 'x')).toMatchInlineSnapshot(`
    {
      "error": ParseError {
        "issues": [
          {
            "code": "INVALID_ENUM_VALUE",
            "message": "Input doesn't match any of the valid enum values",
            "path": [],
          },
        ],
        "message": "Invalid input at <root>: Input doesn't match any of the valid enum values",
      },
      "ok": false,
    }
  `)
})

test('enum is exported from the package root', () => {
  expect(s.enum).toBe(enumOf)
  expect(s.enums).toBe(enumOf)
})

test('an enum array element makes a primitive array', () => {
  const Statuses = array(enumOf(['draft', 'published']))
  expect(Statuses.typeName).toBe('primitiveArray')
  expect(parse(Statuses, ['draft', 'published', 'draft'])).toEqual({
    ok: true,
    value: ['draft', 'published', 'draft'],
  })
  expect(parse(Statuses, ['draft', 'archived'])).toMatchObject({
    ok: false,
    error: {
      issues: [{code: 'INVALID_ENUM_VALUE', path: [1]}],
    },
  })
})

test('an object literal enum array element parses its values', () => {
  const Priorities = array(enumOf({Low: 1, High: 2}))
  expect(parse(Priorities, [1, 2])).toEqual({ok: true, value: [1, 2]})
  expect(parse(Priorities, ['Low'])).toMatchObject({ok: false})
})

test('an enum can be a primitive union member', () => {
  const Size = union([enumOf(['small', 'large']), number()])
  expect(Size.typeName).toBe('primitiveUnion')
  expect(parse(Size, 'small')).toEqual({ok: true, value: 'small'})
  expect(parse(Size, 12)).toEqual({ok: true, value: 12})
  expect(parse(Size, 'medium')).toMatchObject({
    ok: false,
    error: {
      issues: [
        {code: 'INVALID_PRIMITIVE_UNION', path: []},
        {code: 'INVALID_ENUM_VALUE', path: []},
        {code: 'INVALID_TYPE', path: []},
      ],
    },
  })
})

test('an enum in a nested primitive union', () => {
  const Value = union([union([enumOf(['a', 'b']), literal('c')]), string()])
  expect(Value.typeName).toBe('primitiveUnion')
  expect(parse(Value, 'b')).toEqual({ok: true, value: 'b'})
  expect(parse(Value, 'anything')).toEqual({ok: true, value: 'anything'})
  expect(parse(Value, 1)).toMatchObject({ok: false})
})

test('an array of a union with an enum member', () => {
  const Values = array(union([enumOf(['a', 'b']), number()]))
  expect(Values.typeName).toBe('primitiveArray')
  expect(parse(Values, ['a', 1, 'b'])).toEqual({ok: true, value: ['a', 1, 'b']})
  expect(parse(Values, ['a', 'x'])).toMatchObject({
    ok: false,
    error: {
      issues: [
        {code: 'INVALID_PRIMITIVE_UNION', path: [1]},
        {code: 'INVALID_ENUM_VALUE', path: [1]},
        {code: 'INVALID_TYPE', path: [1]},
      ],
    },
  })
})

test('an enum cannot be mixed with object types in a union', () => {
  expect(() =>
    union([enumOf(['a']), object({_type: literal('obj')})] as any),
  ).toThrow('Union types must either be of primitive values or typed objects')
})
