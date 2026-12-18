import {expectTypeOf, test} from 'vitest'

import * as s from '../../../index'

const Pet = s.document({
  _type: s.literal('pet'),
  name: s.string(),
})

test('the deprecated toClassicSchema still type checks', () => {
  const options: s.ToClassicSchemaOptions<typeof Pet> = {
    locale: 'nb',
    form: s.defineForm(Pet, {fields: {name: {title: 'Name'}}}),
  }
  expectTypeOf(s.toClassicSchema(Pet, options)).toEqualTypeOf(
    s.toStudioSchema(Pet, options),
  )
  expectTypeOf<s.ToClassicSchemaOptions<typeof Pet>>().toEqualTypeOf<
    s.ToStudioSchemaOptions<typeof Pet>
  >()
})
