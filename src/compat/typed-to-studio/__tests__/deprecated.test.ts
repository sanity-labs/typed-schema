import {expect, test} from 'vitest'

import * as s from '../../../index'

test('toClassicSchema is a deprecated alias of toStudioSchema', () => {
  expect(s.toClassicSchema).toBe(s.toStudioSchema)
})
