import * as s from '@sanity-labs/typed-schema'
import ts from 'typescript'
import {expect, test} from 'vitest'

import {studioCode} from './studioCode'

const Pet = s.document({
  _type: s.literal('pet'),
  name: s.string(),
  age: s.optional(s.number({min: 0})),
  chipped: s.boolean(),
  chipId: s.optional(s.string()),
})

function syntaxErrors(code: string) {
  const result = ts.transpileModule(code, {reportDiagnostics: true})
  return (result.diagnostics ?? []).map(diagnostic =>
    ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
  )
}

test('writes the types as a module that parses', () => {
  const code = studioCode(s.toClassicSchema(Pet))
  expect(syntaxErrors(code)).toEqual([])
  expect(code).toContain('export const types = [')
  expect(code).toContain('name: "pet"')
})

test('writes validation as the rule calls it makes', () => {
  const code = studioCode(s.toClassicSchema(Pet))
  expect(code).toContain('validation: (rule) => rule.required()')
  expect(code).toContain('validation: (rule) => rule.min(0)')
})

test('writes callbacks from the form as their source', () => {
  const form = s.defineForm(Pet, {
    fields: {
      chipId: {hidden: ({parent}) => !parent?.chipped},
      name: {studio: {validation: (rule: any) => rule.max(40)}},
    },
  })
  const code = studioCode(s.toClassicSchema(Pet, {form}))
  expect(syntaxErrors(code)).toEqual([])
  expect(code).toContain('hidden: ({ parent }) => !parent?.chipped')
  expect(code).toContain(
    'validation: (rule) => [rule.required(), rule.max(40)]',
  )
})
