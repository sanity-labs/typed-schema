import {expect, test} from 'vitest'

import {document} from '../../creators/document'
import {literal} from '../../creators/literal'
import {string} from '../../creators/string'
import {defineForm} from '../defineForm'

test('defineForm returns the form as given', () => {
  const Pet = document({_type: literal('pet'), name: string()})
  const form = {title: 'Pet', fields: {name: {title: 'Name'}}}
  expect(defineForm(Pet, form)).toBe(form)
})
