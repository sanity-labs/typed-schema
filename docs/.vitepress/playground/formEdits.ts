import {type FormattingOptions, modify} from 'jsonc-parser'

import {type FormEdit} from './formModel'

type Change = {from: number; to: number; insert: string}

const FORMATTING: FormattingOptions = {
  insertSpaces: true,
  tabSize: 2,
  eol: '\n',
}

/**
 * The changes to the JSON input that make a form edit. Only the edited part
 * changes, so comments and formatting elsewhere in the input are kept.
 */
export function formEditChanges(text: string, edit: FormEdit): Change[] {
  // the whole input; an insert at the root goes into a root array below
  if (edit.path.length === 0 && edit.type !== 'insert') {
    const value = edit.type === 'set' ? edit.value : undefined
    return [
      {
        from: 0,
        to: text.length,
        insert:
          value === undefined ? '' : `${JSON.stringify(value, null, 2)}\n`,
      },
    ]
  }
  const edits =
    edit.type === 'insert'
      ? modify(text, [...edit.path, edit.index], edit.value, {
          formattingOptions: FORMATTING,
          isArrayInsertion: true,
        })
      : modify(text, edit.path, edit.type === 'set' ? edit.value : undefined, {
          formattingOptions: FORMATTING,
        })
  return edits.map(({offset, length, content}) => ({
    from: offset,
    to: offset + length,
    insert: content,
  }))
}

/**
 * `value` with a new `_key` on each object in an array that has none, at any
 * depth: what a new array item needs, such as the spans of a new block
 */
export function withKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(item => {
      const keyed = withKeys(item)
      return isPlainObject(keyed) && keyed._key === undefined
        ? {...keyed, _key: randomKey()}
        : keyed
    })
  }
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, field]) => [key, withKeys(field)]),
    )
  }
  return value
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A new `_key` for an array item, like the ones Studio makes */
export function randomKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6))
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}
