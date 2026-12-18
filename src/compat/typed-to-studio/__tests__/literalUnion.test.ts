import {expect, test, vi} from 'vitest'

import {array} from '../../../creators/array'
import {date} from '../../../creators/date'
import {document} from '../../../creators/document'
import {enum as enumOf} from '../../../creators/enum'
import {literal} from '../../../creators/literal'
import {number} from '../../../creators/number'
import {optional} from '../../../creators/optional'
import {string} from '../../../creators/string'
import {union} from '../../../creators/union'
import {defineForm} from '../../../form/defineForm'
import {toStudioSchema} from '../toStudioSchema'
import {withoutValidation} from './withoutValidation'

test('a union of literals field offers the literal values', () => {
  const Notice = document({
    _type: literal('notice'),
    tone: union([literal('info'), literal('warning')]),
    priority: optional(union([literal(1), literal(2), literal(3)])),
  })
  expect(withoutValidation(toStudioSchema(Notice))[0]).toMatchObject({
    fields: [
      {name: 'tone', type: 'string', options: {list: ['info', 'warning']}},
      {name: 'priority', type: 'number', options: {list: [1, 2, 3]}},
    ],
  })
})

test('a union of enums and literals field offers all the values', () => {
  const Notice = document({
    _type: literal('notice'),
    tone: union([enumOf(['info', 'warning']), literal('error')]),
    priority: union([enumOf({Low: 1, High: 2}), literal(3)]),
  })
  expect(withoutValidation(toStudioSchema(Notice))[0]).toMatchObject({
    fields: [
      {
        name: 'tone',
        type: 'string',
        options: {list: ['info', 'warning', 'error']},
      },
      {name: 'priority', type: 'number', options: {list: [1, 2, 3]}},
    ],
  })
})

test('a union of literals field is required unless optional', () => {
  const Notice = document({
    _type: literal('notice'),
    tone: union([literal('info'), literal('warning')]),
    priority: optional(union([literal(1), literal(2)])),
  })
  const [notice] = toStudioSchema(Notice) as any[]
  const required = vi.fn(() => 'required')
  expect(notice.fields[0].validation({required})).toBe('required')
  expect(notice.fields[1].validation).toBe(undefined)
})

test('a form titles the values of a union of literals', () => {
  const Notice = document({
    _type: literal('notice'),
    tone: union([literal('info'), literal('warning')]),
  })
  const form = defineForm(Notice, {
    fields: {tone: {types: {warning: {title: 'Warning!'}}}},
  })
  expect(toStudioSchema(Notice, {form})[0]).toMatchObject({
    fields: [
      {
        name: 'tone',
        options: {list: ['info', {title: 'Warning!', value: 'warning'}]},
      },
    ],
  })
})

test('a union of literals of different types falls back to string', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const Doc = document({
    _type: literal('doc'),
    value: union([literal('auto'), literal(1)]),
  })
  expect(withoutValidation(toStudioSchema(Doc))[0]).toMatchObject({
    fields: [{name: 'value', type: 'string', options: {list: ['auto', 1]}}],
  })
  expect(warn).toHaveBeenCalledOnce()
  warn.mockRestore()
})

test('a field that is a union of primitive types is left out, with a warning', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const Doc = document({
    _type: literal('doc'),
    title: string(),
    value: union([number(), string()]),
  })
  expect(withoutValidation(toStudioSchema(Doc))[0]).toMatchObject({
    fields: [{name: 'title', type: 'string'}],
  })
  expect(warn).toHaveBeenCalledWith(
    expect.stringContaining('The field "value" is left out'),
  )
  warn.mockRestore()
})

test('a field that is a union of primitive types can take a type Studio already has', () => {
  const Doc = document({
    _type: literal('doc'),
    value: union([number(), string()]),
  })
  const form = defineForm(Doc, {fields: {value: {studio: {type: 'amount'}}}})
  expect(withoutValidation(toStudioSchema(Doc, {form}))[0]).toMatchObject({
    fields: [{name: 'value', type: 'amount'}],
  })
})

test('nested unions of literals are flattened', () => {
  const Size = union([literal('s'), literal('m')])
  const Doc = document({
    _type: literal('doc'),
    size: union([Size, literal('l')]),
  })
  expect(withoutValidation(toStudioSchema(Doc))[0]).toMatchObject({
    fields: [{name: 'size', type: 'string', options: {list: ['s', 'm', 'l']}}],
  })
})

test('an array of a union of literals has one member that offers the values', () => {
  const Doc = document({
    _type: literal('doc'),
    tags: array(union([literal('new'), literal('sale')])),
  })
  expect(withoutValidation(toStudioSchema(Doc))[0]).toMatchObject({
    fields: [
      {
        name: 'tags',
        type: 'array',
        of: [{type: 'string', options: {list: ['new', 'sale']}}],
      },
    ],
  })
})

test('an array of a union of primitive types has a member for each', () => {
  const Doc = document({
    _type: literal('doc'),
    values: array(union([number(), string()])),
  })
  expect(withoutValidation(toStudioSchema(Doc))[0]).toMatchObject({
    fields: [
      {name: 'values', type: 'array', of: [{type: 'number'}, {type: 'string'}]},
    ],
  })
})

test('an array of literals of different types has a member for each type', () => {
  const Doc = document({
    _type: literal('doc'),
    values: array(
      union([literal('auto'), literal(1), literal('none'), literal(2)]),
    ),
  })
  expect(withoutValidation(toStudioSchema(Doc))[0]).toMatchObject({
    fields: [
      {
        name: 'values',
        type: 'array',
        of: [
          {type: 'string', options: {list: ['auto', 'none']}},
          {type: 'number', options: {list: [1, 2]}},
        ],
      },
    ],
  })
})

test('literals give way to a type that allows any value of their JSON type', () => {
  const Doc = document({
    _type: literal('doc'),
    values: array(union([literal('auto'), number(), string()])),
  })
  expect(withoutValidation(toStudioSchema(Doc))[0]).toMatchObject({
    fields: [
      {name: 'values', type: 'array', of: [{type: 'string'}, {type: 'number'}]},
    ],
  })
})

test('array members stored as the same JSON type keep the first, with a warning', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const Doc = document({
    _type: literal('doc'),
    values: array(union([date(), string()])),
  })
  expect(withoutValidation(toStudioSchema(Doc))[0]).toMatchObject({
    fields: [{name: 'values', type: 'array', of: [{type: 'date'}]}],
  })
  expect(warn).toHaveBeenCalledOnce()
  warn.mockRestore()
})
