import {EditorState} from '@codemirror/state'
import {describe, expect, test} from 'vitest'

import {
  clickLine,
  formatLines,
  lineLinks,
  linkedLines,
  setLinkedLines,
} from './lineLinks'

const DOC = ['one', 'two', 'three', 'four', 'five'].join('\n')

function stateWith(lines: number[]) {
  const state = EditorState.create({doc: DOC, extensions: lineLinks(() => {})})
  return state.update({effects: setLinkedLines.of(lines)}).state
}

describe('linked lines in the editor', () => {
  test('start with no lines linked', () => {
    expect(linkedLines(stateWith([]))).toEqual([])
  })

  test('link to lines in order, without repeats', () => {
    expect(linkedLines(stateWith([4, 2, 2]))).toEqual([2, 4])
  })

  test('keep lines past the end of the document to its last line', () => {
    expect(linkedLines(stateWith([4, 40]))).toEqual([4, 5])
  })

  test('follow the lines when lines are added above them', () => {
    const state = stateWith([2, 3])
    const edited = state.update({changes: {from: 0, insert: 'zero\n'}}).state
    expect(linkedLines(edited)).toEqual([3, 4])
  })

  test('clear the lines', () => {
    const state = stateWith([2, 3])
    expect(
      linkedLines(state.update({effects: setLinkedLines.of([])}).state),
    ).toEqual([])
  })
})

describe('clickLine', () => {
  const click = {shift: false, toggle: false}
  const shift = {shift: true, toggle: false}
  const toggle = {shift: false, toggle: true}

  test('a click links to that line alone', () => {
    expect(clickLine([2, 3], 3, 7, click)).toEqual([7])
  })

  test('a click on the only linked line clears the link', () => {
    expect(clickLine([7], 7, 7, click)).toEqual([])
  })

  test('Shift-click adds the lines from the line clicked last', () => {
    expect(clickLine([2], 2, 5, shift)).toEqual([2, 3, 4, 5])
    expect(clickLine([9, 12], 12, 10, shift)).toEqual([9, 10, 11, 12])
  })

  test('Cmd-click adds or removes one line', () => {
    expect(clickLine([2, 3], 3, 9, toggle)).toEqual([2, 3, 9])
    expect(clickLine([2, 3, 9], 9, 3, toggle)).toEqual([2, 9])
  })
})

test('formatLines writes runs of lines as ranges', () => {
  expect(formatLines([13])).toBe('13')
  expect(formatLines([13, 22, 23, 24, 55])).toBe('13,22-24,55')
  expect(formatLines([])).toBe('')
})
