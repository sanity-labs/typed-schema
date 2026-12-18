import {
  compressToEncodedURIComponent,
  decompressFromEncodedURIComponent,
} from 'lz-string'

import {formatLifecycle, type Lifecycle, parseLifecycle} from './lifecycle'
import {formatLines} from './lineLinks'

/**
 * What a playground link holds:
 * `/playground?example=recipe&tab=json&lifecycle=committed-partial&refSchema=show&lines=4-9,12#code=…&input=…`
 *
 * The example, tab, lifecycle and whether the inferred type shows
 * `$refSchema` are query parameters; defaults (the inferred type tab, a
 * complete, uncommitted document, no `$refSchema`) are left out. Edited code and input go in the
 * hash, compressed with lz-string like the TypeScript playground does, so
 * they are never sent to the server. Unedited code and input are left out,
 * which keeps links to plain examples short.
 */
export interface PlaygroundState {
  example: string | null
  tab: 'type' | 'input' | 'form' | 'studio'
  lifecycle: Lifecycle
  refSchema: boolean
  /** Schema lines the link points to, from clicking line numbers */
  lines: number[]
  code: string | null
  input: string | null
}

/**
 * Reads the playground state from the current URL. `unreadable` is set when
 * the hash has code or input that does not decode, for example a link cut
 * short when it was copied.
 */
export function readUrl(
  location: {search: string; hash: string} = window.location,
): PlaygroundState & {unreadable: boolean} {
  const params = new URLSearchParams(location.search)
  const hash = readHash(location.hash)
  const code = decode(hash.get('code'))
  const input = decode(hash.get('input'))
  return {
    example: params.get('example'),
    tab: readTab(params.get('tab')),
    lifecycle: parseLifecycle(params.get('lifecycle')),
    refSchema: params.get('refSchema') === 'show',
    lines: readLines(params.get('lines')),
    code,
    input,
    unreadable:
      (hash.has('code') && code === null) ||
      (hash.has('input') && input === null),
  }
}

export function writeUrl(state: PlaygroundState) {
  const url = buildUrl(state, window.location.href)
  // keep VitePress's router state, and replace so edits don't fill history
  if (url.href !== window.location.href) {
    window.history.replaceState(window.history.state, '', url)
  }
}

/** The link for `state`, keeping other parts of `current` */
export function buildUrl(state: PlaygroundState, current: string): URL {
  const url = new URL(current)
  if (state.example) url.searchParams.set('example', state.example)
  else url.searchParams.delete('example')
  if (state.tab === 'input') url.searchParams.set('tab', 'json')
  else if (state.tab === 'form') url.searchParams.set('tab', 'form')
  else if (state.tab === 'studio') url.searchParams.set('tab', 'studio')
  else url.searchParams.delete('tab')
  const lifecycle = formatLifecycle(state.lifecycle)
  if (lifecycle) url.searchParams.set('lifecycle', lifecycle)
  else url.searchParams.delete('lifecycle')
  if (state.refSchema) url.searchParams.set('refSchema', 'show')
  else url.searchParams.delete('refSchema')
  if (state.lines.length) {
    url.searchParams.set('lines', formatLines(state.lines))
  } else url.searchParams.delete('lines')
  // URLSearchParams escapes the commas in `lines`, which a query can keep
  url.search = url.search.replaceAll('%2C', ',')

  const hash = [
    state.code === null
      ? ''
      : `code=${compressToEncodedURIComponent(state.code)}`,
    state.input === null
      ? ''
      : `input=${compressToEncodedURIComponent(state.input)}`,
  ].filter(Boolean)
  url.hash = hash.join('&')
  return url
}

// more is not a link to lines but a mistake, or a way to stall the page
const MAX_LINES = 10_000

/** `13`, `4-9` or a list of them: `13,22-24,55`. Parts that don't read are left out. */
function readLines(value: string | null): number[] {
  const lines = new Set<number>()
  for (const part of value?.split(',') ?? []) {
    const match = part.trim().match(/^(\d+)(?:-(\d+))?$/)
    if (!match) continue
    const a = Number(match[1])
    const b = Number(match[2] ?? match[1])
    const [from, to] = a <= b ? [a, b] : [b, a]
    for (let line = Math.max(from, 1); line <= to; line++) {
      if (lines.size >= MAX_LINES) break
      lines.add(line)
    }
  }
  return [...lines].sort((a, b) => a - b)
}

function readTab(tab: string | null): PlaygroundState['tab'] {
  // the JSON tab was called Validate before
  if (tab === 'json' || tab === 'validate') return 'input'
  if (tab === 'form') return 'form'
  if (tab === 'studio') return 'studio'
  return 'type'
}

// Not URLSearchParams: it decodes "+" as a space, and "+" is part of
// lz-string's URI-safe alphabet
function readHash(hash: string): Map<string, string> {
  const entries = hash
    .replace(/^#/, '')
    .split('&')
    .map(part => {
      const index = part.indexOf('=')
      return index === -1
        ? undefined
        : ([part.slice(0, index), part.slice(index + 1)] as const)
    })
    .filter(entry => entry !== undefined)
  return new Map(entries)
}

function decode(value: string | undefined): string | null {
  if (!value) return null
  // returns null or '' for input that is not valid lz-string data
  return decompressFromEncodedURIComponent(value) || null
}
