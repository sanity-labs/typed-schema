import {
  type EditorState,
  type Extension,
  RangeSetBuilder,
  StateEffect,
  StateField,
} from '@codemirror/state'
import {Decoration, EditorView, lineNumbers} from '@codemirror/view'

/** Sets the linked lines, numbered from 1. An empty list clears them. */
export const setLinkedLines = StateEffect.define<number[]>()

// The start of the line Shift-click extends from: the line clicked last
const setAnchor = StateEffect.define<number>()

// Kept as the positions where the lines start, so they follow edits above
// them. `anchor` is the line Shift-click extends from.
type Linked = {starts: number[]; anchor: number | null}

const NONE: Linked = {starts: [], anchor: null}

const linkedField = StateField.define<Linked>({
  create: () => NONE,
  update(value, tr) {
    let next = value
    for (const effect of tr.effects) {
      if (effect.is(setLinkedLines)) next = toLinked(tr.state, effect.value)
      if (effect.is(setAnchor)) next = {...next, anchor: effect.value}
    }
    if (tr.docChanged && next === value && value.starts.length > 0) {
      next = {
        starts: value.starts.map(pos => tr.changes.mapPos(pos)),
        anchor: value.anchor === null ? null : tr.changes.mapPos(value.anchor),
      }
    }
    return next
  },
})

const lineDecoration = Decoration.line({class: 'cm-linked-line'})

/** The linked lines, numbered from 1, in order and without repeats */
export function linkedLines(state: EditorState): number[] {
  const linked = state.field(linkedField, false)
  if (!linked) return []
  return unique(linked.starts.map(pos => lineNumberAt(state, pos)))
}

function toLinked(state: EditorState, lines: number[]): Linked {
  const last = state.doc.lines
  const numbers = unique(
    lines.filter(line => line >= 1).map(line => Math.min(line, last)),
  )
  if (numbers.length === 0) return NONE
  return {
    starts: numbers.map(line => state.doc.line(line).from),
    anchor: state.doc.line(numbers.at(-1)!).from,
  }
}

function lineNumberAt(state: EditorState, pos: number) {
  return state.doc.lineAt(Math.min(pos, state.doc.length)).number
}

function unique(lines: number[]): number[] {
  return [...new Set(lines)].sort((a, b) => a - b)
}

function range(from: number, to: number): number[] {
  const [low, high] = from <= to ? [from, to] : [to, from]
  return Array.from({length: high - low + 1}, (_, i) => low + i)
}

/**
 * The lines after a click on line number `clicked`: alone it links to that
 * line, or clears the link if it was the only linked line. Cmd-click (Ctrl on
 * Windows and Linux) adds or removes the line. Shift-click adds the lines
 * from the last clicked line to it.
 */
export function clickLine(
  lines: number[],
  anchor: number | null,
  clicked: number,
  modifiers: {shift: boolean; toggle: boolean},
): number[] {
  if (modifiers.shift && anchor !== null) {
    return unique([...lines, ...range(anchor, clicked)])
  }
  if (modifiers.toggle) {
    return lines.includes(clicked)
      ? lines.filter(line => line !== clicked)
      : unique([...lines, clicked])
  }
  return lines.length === 1 && lines[0] === clicked ? [] : [clicked]
}

/**
 * Line links: click line numbers to link to lines (see {@link clickLine}).
 * `onChange` is called with the lines after each change.
 */
export function lineLinks(onChange: (lines: number[]) => void): Extension {
  return [
    linkedField,
    EditorView.decorations.compute([linkedField, 'doc'], state => {
      const builder = new RangeSetBuilder<Decoration>()
      for (const number of linkedLines(state)) {
        const line = state.doc.line(number)
        builder.add(line.from, line.from, lineDecoration)
      }
      return builder.finish()
    }),
    lineNumbers({
      domEventHandlers: {
        mousedown(view, line, event) {
          const mouse = event as MouseEvent
          const {anchor} = view.state.field(linkedField)
          const clicked = lineNumberAt(view.state, line.from)
          const next = clickLine(
            linkedLines(view.state),
            anchor === null ? null : lineNumberAt(view.state, anchor),
            clicked,
            {shift: mouse.shiftKey, toggle: mouse.metaKey || mouse.ctrlKey},
          )
          view.dispatch({
            effects: [
              setLinkedLines.of(next),
              ...(next.includes(clicked) ? [setAnchor.of(line.from)] : []),
            ],
          })
          return true
        },
      },
    }),
    EditorView.updateListener.of(update => {
      const before = linkedLines(update.startState).join(',')
      const after = linkedLines(update.state)
      if (before !== after.join(',')) onChange(after)
    }),
  ]
}

/** `13,22-24,55` from [13, 22, 23, 24, 55] */
export function formatLines(lines: number[]): string {
  const parts: string[] = []
  let start = lines[0]
  for (let i = 1; i <= lines.length; i++) {
    if (lines[i] !== lines[i - 1]! + 1) {
      const end = lines[i - 1]!
      parts.push(start === end ? `${start}` : `${start}-${end}`)
      start = lines[i]
    }
  }
  return parts.join(',')
}
