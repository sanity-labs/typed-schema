import {describe, expect, test} from 'vitest'

import {buildUrl, type PlaygroundState, readUrl} from './url'

const BASE = 'https://example.com/typed-schema/playground'

describe('playground links', () => {
  test('round-trip the example, tab, lifecycle, refSchema, code and input', () => {
    const state: PlaygroundState = {
      example: 'recipe',
      tab: 'input',
      lifecycle: {partial: true, committed: true},
      refSchema: true,
      lines: [4, 5, 6, 7, 8, 9, 12],
      code: "import * as s from '@sanity-labs/typed-schema'\n// a + b",
      input: '{"title": "Café"}',
    }
    const url = buildUrl(state, BASE)
    expect(url.search).toBe(
      '?example=recipe&tab=json&lifecycle=committed-partial&refSchema=show&lines=4-9,12',
    )
    expect(readUrl(url)).toEqual({...state, unreadable: false})
  })

  test('leave out defaults and unedited code and input', () => {
    const url = buildUrl(
      {
        example: 'recipe',
        tab: 'type',
        lifecycle: {partial: false, committed: false},
        refSchema: false,
        lines: [],
        code: null,
        input: null,
      },
      `${BASE}?tab=validate&refSchema=show&lines=3#code=abc`,
    )
    expect(url.href).toBe(`${BASE}?example=recipe`)
  })

  test('open the JSON tab from links made when it was called Validate', () => {
    expect(readUrl({search: '?tab=validate', hash: ''}).tab).toBe('input')
  })

  test('round-trip the Form tab', () => {
    const url = buildUrl(
      {
        example: 'form',
        tab: 'form',
        lifecycle: {partial: false, committed: false},
        refSchema: false,
        lines: [],
        code: null,
        input: null,
      },
      BASE,
    )
    expect(url.search).toBe('?example=form&tab=form')
    expect(readUrl(url).tab).toBe('form')
  })

  test('read lines and ranges of lines, and leave out what does not read', () => {
    const lines = (search: string) => readUrl({search, hash: ''}).lines
    expect(lines('?lines=7')).toEqual([7])
    expect(lines('?lines=9-7')).toEqual([7, 8, 9])
    expect(lines('?lines=13,22-24,55')).toEqual([13, 22, 23, 24, 55])
    expect(lines('?lines=0,abc,3')).toEqual([3])
    expect(lines('')).toEqual([])
  })

  test('open the Studio tab', () => {
    expect(readUrl({search: '?tab=studio', hash: ''}).tab).toBe('studio')
  })

  test('report code or input that does not decode', () => {
    const state = readUrl({search: '', hash: '#code=%%%'})
    expect(state.code).toBeNull()
    expect(state.unreadable).toBe(true)
  })
})
