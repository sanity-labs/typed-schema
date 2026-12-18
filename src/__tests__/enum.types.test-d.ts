import {assert, expectTypeOf, test} from 'vitest'

import {array, primitiveArray} from '../creators/array'
import {enum as enumOf} from '../creators/enum'
import {literal} from '../creators/literal'
import {number} from '../creators/number'
import {object} from '../creators/object'
import {string} from '../creators/string'
import {union} from '../creators/union'
import {
  type EnumSchema,
  type Infer,
  type PrimitiveArraySchema,
  type PrimitiveUnionSchema,
} from '../defs'
import * as s from '../index'
import {parse} from '../parse'

test('define string array enum', () => {
  expectTypeOf<Infer<EnumSchema<['foo', 'bar', 'baz']>>>().toEqualTypeOf<
    'foo' | 'bar' | 'baz'
  >()
  expectTypeOf<Infer<EnumSchema<['foo', 'bar']>>>().toEqualTypeOf<
    // @ts-expect-error 'baz' is not valid
    'foo' | 'bar' | 'baz'
  >()
})

test('define object literal enum', () => {
  expectTypeOf<Infer<EnumSchema<{foo: 1; bar: 2; baz: 'baz'}>>>().toEqualTypeOf<
    1 | 2 | 'baz'
  >()

  expectTypeOf<Infer<EnumSchema<{foo: 1; bar: 2}>>>().toEqualTypeOf<
    // @ts-expect-error 'baz' is not valid
    1 | 2 | 'baz'
  >()
})

test('parse string array enum', () => {
  const result = parse(enumOf(['a', 'b', 'c']), 'a')
  assert(result.ok)
  expectTypeOf(result.value).toEqualTypeOf<'a' | 'b' | 'c'>()
})

test('parse object literal enum', () => {
  const result = parse(enumOf({foo: 'a', bar: 'b', baz: 'c'}), 'a')
  assert(result.ok)
  expectTypeOf(result.value).toEqualTypeOf<'a' | 'b' | 'c'>()
})

test('enum is exported from the package root', () => {
  expectTypeOf(s.enum).toEqualTypeOf(enumOf)
  expectTypeOf<Infer<typeof Status>>().toEqualTypeOf<'draft' | 'published'>()
})

const Status = s.enum(['draft', 'published'])

test('an enum as an array element', () => {
  const Statuses = array(enumOf(['a', 'b']))
  expectTypeOf(Statuses).toEqualTypeOf<
    PrimitiveArraySchema<EnumSchema<['a', 'b']>>
  >()
  expectTypeOf<Infer<typeof Statuses>>().toEqualTypeOf<('a' | 'b')[]>()

  expectTypeOf<Infer<typeof Single>>().toEqualTypeOf<'a'[]>()
  const Single = primitiveArray(enumOf(['a']))
  expectTypeOf<Infer<typeof Priorities>>().toEqualTypeOf<(1 | 2)[]>()
  const Priorities = array(enumOf({Low: 1, High: 2}))

  const result = parse(Statuses, ['a'])
  assert(result.ok)
  expectTypeOf(result.value).toEqualTypeOf<('a' | 'b')[]>()

  // examples are typed against the element values
  array(enumOf(['a', 'b']), {examples: [['a', 'b']]})
  // @ts-expect-error 'c' is not a value of the enum
  array(enumOf(['a', 'b']), {examples: [['c']]})
})

test('an enum as a primitive union member', () => {
  const Size = union([enumOf(['small', 'large']), number()])
  expectTypeOf(Size).toEqualTypeOf<
    PrimitiveUnionSchema<EnumSchema<['small', 'large']> | typeof Num>
  >()
  const Num = number()
  expectTypeOf<Infer<typeof Size>>().toEqualTypeOf<'small' | 'large' | number>()
})

test('an enum in a nested primitive union is flattened', () => {
  const Value = union([union([enumOf(['a', 'b']), literal('c')]), number()])
  expectTypeOf<Infer<typeof Value>>().toEqualTypeOf<'a' | 'b' | 'c' | number>()
  expectTypeOf<Infer<typeof Values>>().toEqualTypeOf<
    ('a' | 'b' | 'c' | number)[]
  >()
  const Values = array(Value)
})

test('an enum array as an object field', () => {
  const Post = object({tags: array(enumOf(['news', 'tech'])), title: string()})
  expectTypeOf<Infer<typeof Post>>().toEqualTypeOf<{
    tags: ('news' | 'tech')[]
    title: string
  }>()
})

test('an enum cannot be mixed with object types in a union', () => {
  // @ts-expect-error mixing primitive and object members
  union([enumOf(['a']), object({_type: literal('obj')})])
})
