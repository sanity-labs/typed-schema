import {describe, expect, test} from 'vitest'

import {presets} from '../../../../docs/.vitepress/playground/presets'
import {isDocumentSchema} from '../../../asserters'
import {type DocumentSchema} from '../../../defs'
import * as s from '../../../index'
import {toStudioSchema} from '../../typed-to-studio/toStudioSchema'
import {studioToTypedCode} from '../studioToTypedCode'
import {comparable, evaluate, generatedDocument, typeErrors} from './helpers'

/**
 * The document each preset declares. The Portable Text preset exports a
 * Portable Text array, so it is put in a document.
 */
function presetDocument(code: string): DocumentSchema {
  const exported = evaluate(code).default
  return isDocumentSchema(exported)
    ? exported
    : s.document({_type: s.literal('page'), body: exported})
}

const cases = presets.map(preset => {
  const studio = toStudioSchema(presetDocument(preset.code))
  return {id: preset.id, studio, code: studioToTypedCode(studio)}
})

describe('typed schema → toStudioSchema() → studioToTypedCode() → toStudioSchema()', () => {
  test.each(cases)('$id gives the same Studio schema', ({studio, code}) => {
    const {schema, form} = generatedDocument(evaluate(code), studio[0]!.name)
    expect(comparable(toStudioSchema(schema, {form}))).toEqual(
      comparable(studio),
    )
  })

  test('the generated code type-checks', () => {
    expect(
      typeErrors(
        Object.fromEntries(cases.map(({id, code}) => [`${id}.ts`, code])),
      ),
    ).toEqual([])
  })

  test.each(cases)('$id generated code', ({code}) => {
    expect(code).toMatchSnapshot()
  })
})
