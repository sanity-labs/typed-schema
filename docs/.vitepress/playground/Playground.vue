<script setup lang="ts">
import {javascript} from '@codemirror/lang-javascript'
import {type Diagnostic, linter, lintGutter} from '@codemirror/lint'
import {
  Annotation,
  Compartment,
  EditorState,
  type Extension,
  StateEffect,
} from '@codemirror/state'
import {oneDark} from '@codemirror/theme-one-dark'
import {EditorView} from '@codemirror/view'
import {formatPath} from '@sanity-labs/typed-schema'
import {jsonc} from '@shopify/lang-jsonc'
import {basicSetup} from 'codemirror'
import * as Comlink from 'comlink'
import {useData, withBase} from 'vitepress'
import {computed, onBeforeUnmount, onMounted, ref, shallowRef, watch} from 'vue'

import {highlightTypeScript, typescriptExtensions} from './extensions'
import {formatDocument, formatKeymap, formatSource} from './format'
import {formEditChanges} from './formEdits'
import {type FormEdit} from './formModel'
import FormNode from './FormNode.vue'
import {locatePath, parseInput, syntaxErrors} from './hujson'
import InfoIcon from './InfoIcon.vue'
import {
  clamp,
  type PanelLayout,
  RESULT_HEIGHT,
  SCHEMA_WIDTH,
  startDrag,
  usePanelLayout,
} from './layout'
import {
  COMPLETENESS,
  type Lifecycle,
  lifecycleCode,
  lifecycleDescription,
  PERSISTENCE,
} from './lifecycle'
import {lineLinks, linkedLines, setLinkedLines} from './lineLinks'
import {presets} from './presets'
import {createRunner, type RunError, type RunResult} from './runResult'
import {readUrl, writeUrl} from './url'
import {type PlaygroundWorker} from './worker'

const PATH = '/index.ts'
const RUN_DELAY_MS = 400
// after an edit in the Form tab, so fields it shows or hides follow quickly
const FORM_RUN_DELAY_MS = 50
const INFER_DELAY_MS = 300
const URL_DELAY_MS = 300

const {isDark} = useData()

const schemaContainer = ref<HTMLDivElement>()
const jsonContainer = ref<HTMLDivElement>()
const status = ref<'loading' | 'ready' | 'error'>('loading')
// The example, tab and any edits are kept in the URL, so the current
// playground can be shared as a link (see url.ts)
const initial = readUrl()
const selected = ref(
  Math.max(
    presets.findIndex(preset => preset.id === initial.example),
    0,
  ),
)
const tab = ref<'type' | 'input' | 'form' | 'studio'>(initial.tab)
// Code from a link runs only after the visitor asks for it: validation runs
// it in a worker on this origin, where it could make requests or read
// storage
const awaitingConsent = ref(initial.code !== null)
// shown until the first edit, when the editors no longer hold the fallback
const unreadableLink = ref(initial.unreadable)
// partial() and committed() applied in both tabs; only offered for document
// schemas
const lifecycle = shallowRef<Lifecycle>(initial.lifecycle)
const isDocument = ref(false)
const lifecycleNote = computed(() => ({
  code: lifecycleCode(lifecycle.value, 'schema'),
  description: lifecycleDescription(lifecycle.value),
}))

function setLifecycle(change: Partial<Lifecycle>) {
  lifecycle.value = {...lifecycle.value, ...change}
}
// Inferred type tab: Parsed<> (with $refSchema) instead of Infer<>; only
// offered when the schema has references
const refSchema = ref(initial.refSchema)
const hasRefSchema = ref(false)
const copyLinkLabel = ref('Copy link')
const copyStudioLabel = ref('Copy')
const result = shallowRef<RunResult | null>(null)
// The JSON input as the Form tab shows it: parsed on every change, so a
// field being typed in never waits for the run worker
const inputValue = shallowRef<unknown>(undefined)
const studioResult = computed(() =>
  result.value?.status === 'ok' ||
  result.value?.status === 'fail' ||
  result.value?.status === 'invalid-json'
    ? result.value.studio
    : null,
)
// the Studio tab's code, formatted with Prettier
const studioCode = ref<string | null>(null)
const studioContainer = ref<HTMLElement>()
let studioFormatId = 0
const formResult = computed(() =>
  result.value?.status === 'ok' || result.value?.status === 'fail'
    ? result.value.form
    : null,
)
const problemCount = computed(() =>
  result.value?.status === 'fail' ? result.value.errors.length : 0,
)
// Infer<typeof default export>, expanded
const inferredType = ref<string | null>(null)
const inferredContainer = ref<HTMLElement>()
const panes = ref<HTMLElement>()
const root = ref<HTMLElement>()

// Closes an open help panel or (i) explanation when the visitor clicks
// outside it
function closeInfoOnOutsideClick(event: PointerEvent) {
  const open = root.value?.querySelectorAll<HTMLDetailsElement>(
    'details.help[open], details.info[open]',
  )
  for (const info of open ?? []) {
    if (!info.contains(event.target as Node)) info.open = false
  }
}
const layout = usePanelLayout()

const theme = new Compartment()
// tells the JSON editor's parse error linter that new results arrived
const parseResultsChanged = StateEffect.define<null>()
// marks changes to the JSON input made in the Form tab
const fromForm = Annotation.define<boolean>()
const runner = createRunner()
let schemaView: EditorView | undefined
let jsonView: EditorView | undefined
let innerWorker: Worker | undefined
let worker: PlaygroundWorker | undefined
let runTimer: ReturnType<typeof setTimeout> | undefined
let runId = 0
let inferTimer: ReturnType<typeof setTimeout> | undefined
let inferId = 0

// Writes the current state to the URL. Code and input are only included
// when they differ from the selected example's.
function syncUrl() {
  const preset = presets[selected.value]
  const code = schemaView?.state.doc.toString() ?? preset.code
  const input = jsonView?.state.doc.toString() ?? preset.json
  writeUrl({
    example: preset.id,
    tab: tab.value,
    lifecycle: lifecycle.value,
    refSchema: refSchema.value,
    lines: schemaView ? linkedLines(schemaView.state) : initial.lines,
    code: code === preset.code ? null : code,
    input: input === preset.json ? null : input,
  })
}

let urlTimer: ReturnType<typeof setTimeout> | undefined
function scheduleSyncUrl() {
  clearTimeout(urlTimer)
  urlTimer = setTimeout(syncUrl, URL_DELAY_MS)
}

async function copyLink() {
  clearTimeout(urlTimer)
  syncUrl()
  const ok = await copyText(window.location.href)
  // when copying is blocked, the link is still in the address bar
  copyLinkLabel.value = ok ? 'Copied' : 'Copy failed'
  setTimeout(() => (copyLinkLabel.value = 'Copy link'), 2000)
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // older fallback for when the Clipboard API is unavailable or denied
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    document.body.append(textarea)
    textarea.select()
    const ok = document.execCommand('copy')
    textarea.remove()
    return ok
  }
}

function sharedExtensions(): Extension[] {
  return [basicSetup, theme.of(isDark.value ? oneDark : []), lintGutter()]
}

function scheduleRun(delay = RUN_DELAY_MS) {
  clearTimeout(runTimer)
  // the code only runs while the JSON or Form tab is open
  if (tab.value !== 'type' && !awaitingConsent.value) {
    runTimer = setTimeout(runParse, delay)
  }
}

function runSharedCode() {
  awaitingConsent.value = false
  scheduleRun(0)
}

function scheduleInfer(delay = INFER_DELAY_MS) {
  clearTimeout(inferTimer)
  inferTimer = setTimeout(async () => {
    if (!worker) return
    const id = ++inferId
    const next = await worker.inferredType(
      PATH,
      lifecycle.value,
      refSchema.value,
    )
    if (id !== inferId) return
    inferredType.value = next.type
    isDocument.value = next.isDocument
    hasRefSchema.value = next.hasRefSchema
  }, delay)
}

async function runParse() {
  if (!worker || !schemaView || !jsonView) return
  const id = ++runId
  const js = await worker.transpile(schemaView.state.doc.toString())
  const next = await runner.run(
    js,
    jsonView.state.doc.toString(),
    lifecycle.value,
  )
  if (id !== runId || next === null) return
  result.value = next
  jsonView.dispatch({effects: parseResultsChanged.of(null)})
}

// Underlines the value at each parse error path in the JSON editor
function parseErrorDiagnostics(view: EditorView): Diagnostic[] {
  const current = result.value
  if (current?.status !== 'fail') return []
  return current.errors.flatMap(error => {
    const range = locatePath(view.state.doc.toString(), error.path)
    return range
      ? [
          {
            ...range,
            severity: 'error' as const,
            message: `${formatPath(error.path)}: ${error.message}`,
          },
        ]
      : []
  })
}

function readInput() {
  const parsed = parseInput(jsonView?.state.doc.toString() ?? '')
  inputValue.value = parsed.ok ? parsed.value : undefined
}

function applyFormEdit(edit: FormEdit) {
  if (!jsonView) return
  jsonView.dispatch({
    changes: formEditChanges(jsonView.state.doc.toString(), edit),
    annotations: fromForm.of(true),
  })
}

// Replaces the input with the document as the form's initial values make it
function newDocument() {
  const form = formResult.value
  if (form?.status !== 'ok' || !form.model.initialValue) return
  applyFormEdit({type: 'set', path: [], value: form.model.initialValue})
}

function revealError(error: RunError) {
  if (!jsonView) return
  const range = locatePath(jsonView.state.doc.toString(), error.path)
  if (!range) return
  jsonView.dispatch({
    selection: {anchor: range.from, head: range.to},
    scrollIntoView: true,
  })
  jsonView.focus()
}

function resizeColumns(event: PointerEvent) {
  const start = layout.value.schemaWidth
  const width = panes.value?.clientWidth ?? 1
  startDrag(event, 'col-resize', dx => {
    layout.value.schemaWidth = clamp(
      start + (dx / width) * 100,
      SCHEMA_WIDTH.min,
      SCHEMA_WIDTH.max,
    )
  })
}

// The handle sits above the result panel, so dragging up grows it
function resizeResult(event: PointerEvent) {
  const start = layout.value.resultHeight
  const panel = (event.currentTarget as HTMLElement).parentElement
  const max = (panel?.clientHeight ?? 600) - 120
  startDrag(event, 'row-resize', (_dx, dy) => {
    layout.value.resultHeight = clamp(start - dy, RESULT_HEIGHT.min, max)
  })
}

// Arrow keys move a focused handle
function nudge(key: keyof PanelLayout, event: KeyboardEvent) {
  const steps: Record<string, number> = {
    ArrowLeft: -1,
    ArrowRight: 1,
    ArrowUp: 1,
    ArrowDown: -1,
  }
  const step = steps[event.key]
  if (step === undefined) return
  event.preventDefault()
  layout.value[key] =
    key === 'schemaWidth'
      ? clamp(layout.value[key] + step * 2, SCHEMA_WIDTH.min, SCHEMA_WIDTH.max)
      : clamp(
          layout.value[key] + step * 16,
          RESULT_HEIGHT.min,
          RESULT_HEIGHT.max,
        )
}

const isMac =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
const formatShortcut = isMac ? '⌘S or ⇧⌥F' : 'Ctrl+S or Shift+Alt+F'

// The JSON editor formats with the same shortcut, but has no button
async function formatSchema() {
  if (schemaView) await formatDocument(schemaView, 'typescript')
}

function replaceDoc(view: EditorView | undefined, text: string) {
  view?.dispatch({changes: {from: 0, to: view.state.doc.length, insert: text}})
}

onMounted(async () => {
  document.addEventListener('pointerdown', closeInfoOnOutsideClick)
  innerWorker = new Worker(new URL('./worker.ts', import.meta.url), {
    type: 'module',
  })
  worker = Comlink.wrap<PlaygroundWorker>(innerWorker)
  try {
    await worker.initialize()
  } catch (err) {
    status.value = 'error'
    throw err
  }

  const preset = presets[selected.value]
  const code = initial.code ?? preset.code
  await worker.updateFile({path: PATH, code})

  const runOnChange = EditorView.updateListener.of(update => {
    if (update.docChanged) {
      unreadableLink.value = false
      const formEdit = update.transactions.some(tr => tr.annotation(fromForm))
      scheduleRun(formEdit ? FORM_RUN_DELAY_MS : RUN_DELAY_MS)
      scheduleSyncUrl()
    }
  })

  schemaView = new EditorView({
    parent: schemaContainer.value,
    state: EditorState.create({
      doc: code,
      extensions: [
        sharedExtensions(),
        javascript({typescript: true}),
        typescriptExtensions(worker, PATH),
        formatKeymap('typescript'),
        lineLinks(scheduleSyncUrl),
        runOnChange,
        EditorView.updateListener.of(update => {
          if (update.docChanged) scheduleInfer()
        }),
      ],
    }),
  })
  // a link to lines: show them in the middle of the editor
  if (initial.lines.length) {
    schemaView.dispatch({
      effects: [
        setLinkedLines.of(initial.lines),
        EditorView.scrollIntoView(
          schemaView.state.doc.line(
            Math.min(initial.lines[0]!, schemaView.state.doc.lines),
          ).from,
          {y: 'center'},
        ),
      ],
    })
  }
  jsonView = new EditorView({
    parent: jsonContainer.value,
    state: EditorState.create({
      doc: initial.input ?? preset.json,
      extensions: [
        sharedExtensions(),
        jsonc(),
        formatKeymap('jsonc'),
        linter(view =>
          syntaxErrors(view.state.doc.toString()).map(({message, range}) => ({
            ...range,
            severity: 'error' as const,
            message,
          })),
        ),
        linter(parseErrorDiagnostics, {
          delay: 0,
          needsRefresh: update =>
            update.transactions.some(tr =>
              tr.effects.some(effect => effect.is(parseResultsChanged)),
            ),
        }),
        runOnChange,
        EditorView.updateListener.of(update => {
          if (update.docChanged) readInput()
        }),
      ],
    }),
  })
  readInput()
  status.value = 'ready'
  scheduleRun(0)
  scheduleInfer(0)
})

watch(isDark, dark => {
  for (const view of [schemaView, jsonView]) {
    view?.dispatch({effects: theme.reconfigure(dark ? oneDark : [])})
  }
})

// Highlighted with the schema editor's current highlight style, so it is
// re-rendered when the theme changes
watch(
  [inferredType, inferredContainer, isDark],
  ([type, container]) => {
    if (type && container && schemaView) {
      container.replaceChildren(highlightTypeScript(schemaView.state, type))
    }
  },
  {flush: 'post'},
)

watch(studioResult, async studio => {
  const id = ++studioFormatId
  if (studio?.status !== 'ok') {
    studioCode.value = null
    return
  }
  const formatted = await formatSource(studio.code, 'typescript')
  if (id === studioFormatId) studioCode.value = formatted
})

watch(
  [studioCode, studioContainer, isDark],
  ([code, container]) => {
    if (code && container && schemaView) {
      container.replaceChildren(highlightTypeScript(schemaView.state, code))
    }
  },
  {flush: 'post'},
)

async function copyStudio() {
  if (!studioCode.value) return
  const ok = await copyText(studioCode.value)
  copyStudioLabel.value = ok ? 'Copied' : 'Copy failed'
  setTimeout(() => (copyStudioLabel.value = 'Copy'), 2000)
}

watch(selected, index => {
  awaitingConsent.value = false
  unreadableLink.value = false
  const preset = presets[index]
  replaceDoc(schemaView, preset.code)
  replaceDoc(jsonView, preset.json)
  // line links point into the example that was open
  schemaView?.dispatch({effects: setLinkedLines.of([])})
})

watch(tab, current => {
  if (current !== 'type') scheduleRun(0)
})

watch([selected, tab], syncUrl)

watch(lifecycle, () => {
  scheduleInfer(0)
  scheduleRun(0)
  syncUrl()
})

watch(refSchema, () => {
  scheduleInfer(0)
  syncUrl()
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', closeInfoOnOutsideClick)
  clearTimeout(runTimer)
  clearTimeout(inferTimer)
  clearTimeout(urlTimer)
  schemaView?.destroy()
  jsonView?.destroy()
  innerWorker?.terminate()
  runner.dispose()
})
</script>

<template>
  <div ref="root" class="playground">
    <div class="toolbar">
      <label class="example-picker">
        Example
        <span class="select">
          <select v-model="selected">
            <option v-for="(preset, i) in presets" :key="preset.id" :value="i">
              {{ preset.name }}
            </option>
          </select>
        </span>
      </label>
      <button
        type="button"
        class="toolbar-button"
        :disabled="status !== 'ready'"
        title="Copy a link to this playground, including your edits"
        @click="copyLink"
      >
        <!-- copy, from @sanity/icons (MIT license) -->
        <svg
          aria-hidden="true"
          viewBox="0 0 25 25"
          width="20"
          height="20"
          fill="none"
          stroke="currentColor"
          stroke-width="1.2"
          stroke-linejoin="round"
        >
          <path d="M8.5 8.5H5.5V20.5H16.5V16.5M19.5 4.5H8.5V16.5H19.5V4.5Z" />
        </svg>
        <span aria-live="polite">{{ copyLinkLabel }}</span>
      </button>
      <span v-if="unreadableLink" class="status error">
        Part of this link could not be read, so the example is shown instead.
      </span>
      <span v-if="status === 'loading'" class="status">
        Loading TypeScript…
      </span>
      <span v-else-if="status === 'error'" class="status error">
        TypeScript failed to load. See the browser console.
      </span>

      <details class="help">
        <summary aria-label="About the playground">
          <!-- help-circle, from @sanity/icons (MIT license) -->
          <svg
            aria-hidden="true"
            viewBox="0 0 25 25"
            width="25"
            height="25"
            fill="none"
            stroke="currentColor"
            stroke-width="1.2"
            stroke-linejoin="round"
          >
            <path
              d="M12.5 13C12.5 11 14 11.5 14 10C14 9.34375 13.5 8.5 12.5 8.5C11.5 8.5 11 9 10.5 9.5M12.5 16V14.5M20.5 12.5C20.5 16.9183 16.9183 20.5 12.5 20.5C8.08172 20.5 4.5 16.9183 4.5 12.5C4.5 8.08172 8.08172 4.5 12.5 4.5C16.9183 4.5 20.5 8.08172 20.5 12.5Z"
            />
          </svg>
        </summary>
        <div class="help-panel">
          <p>
            Write a schema. TypeScript checks it in your browser as you type.
            Hover a name to see its type.
          </p>
          <p>Export the schema as the default export. Then:</p>
          <ul>
            <li><strong>Inferred type</strong> shows its type.</li>
            <li>
              <strong>Form</strong> shows it as a form. To set the layout,
              export a <code>defineForm()</code> result as <code>form</code>.
              The form writes to the JSON.
            </li>
            <li>
              <strong>JSON</strong> checks JSON against it with
              <code>parse()</code>. The JSON can have comments and trailing
              commas.
            </li>
            <li>
              <strong>Studio</strong> shows the Studio schema types that
              <code>toClassicSchema()</code> makes from it and the form.
            </li>
          </ul>
          <p>
            The URL includes your code and JSON.
            <strong>Copy link</strong> copies it. To link to lines, click a line
            number. Shift-click adds a range, and
            {{ isMac ? '⌘' : 'Ctrl' }}-click adds or removes one line.
            <strong>Format</strong> formats the code ({{ formatShortcut }}).
          </p>
        </div>
      </details>
    </div>

    <div
      ref="panes"
      class="panes"
      :style="{'--schema-width': `${layout.schemaWidth}%`}"
    >
      <div class="pane">
        <div class="pane-label">
          Schema
          <button
            type="button"
            class="pane-action"
            :disabled="status !== 'ready'"
            :title="`Format with Prettier (${formatShortcut})`"
            @click="formatSchema"
          >
            <!-- json, from @sanity/icons (MIT license) -->
            <svg
              aria-hidden="true"
              viewBox="0 0 25 25"
              width="16"
              height="16"
              fill="none"
              stroke="currentColor"
              stroke-width="1.2"
              stroke-linejoin="round"
            >
              <path
                d="M11 5.5H9.5C8.39543 5.5 7.5 6.39543 7.5 7.5V12.5M7.5 12.5H4M7.5 12.5V17.5C7.5 18.6046 8.39543 19.5 9.5 19.5H11M14 5.5H15.5C16.6046 5.5 17.5 6.39543 17.5 7.5V12.5M17.5 12.5H21M17.5 12.5V17.5C17.5 18.6046 16.6046 19.5 15.5 19.5H14"
              />
            </svg>
            Format
          </button>
        </div>
        <div ref="schemaContainer" class="editor" />
      </div>

      <div
        class="gutter gutter-col"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the schema panel"
        tabindex="0"
        @pointerdown="resizeColumns"
        @keydown="nudge('schemaWidth', $event)"
      />

      <div class="pane side-pane">
        <div class="tabs" role="tablist" aria-label="Output">
          <button
            id="playground-tab-type"
            type="button"
            role="tab"
            aria-controls="playground-panel-type"
            :aria-selected="tab === 'type'"
            :class="{active: tab === 'type'}"
            @click="tab = 'type'"
          >
            Inferred type
          </button>
          <button
            id="playground-tab-form"
            type="button"
            role="tab"
            aria-controls="playground-panel-form"
            :aria-selected="tab === 'form'"
            :class="{active: tab === 'form'}"
            @click="tab = 'form'"
          >
            Form
          </button>
          <button
            id="playground-tab-input"
            type="button"
            role="tab"
            aria-controls="playground-panel-input"
            :aria-selected="tab === 'input'"
            :class="{active: tab === 'input'}"
            @click="tab = 'input'"
          >
            JSON
          </button>
          <button
            id="playground-tab-studio"
            type="button"
            role="tab"
            aria-controls="playground-panel-studio"
            :aria-selected="tab === 'studio'"
            :class="{active: tab === 'studio'}"
            @click="tab = 'studio'"
          >
            Studio
          </button>
        </div>

        <!-- Studio types are made from the schema as exported -->
        <div v-if="isDocument && tab !== 'studio'" class="lifecycle-bar">
          <div
            class="lifecycle-options"
            role="radiogroup"
            aria-label="Completeness"
          >
            <button
              v-for="option in COMPLETENESS"
              :key="option.label"
              type="button"
              role="radio"
              :aria-checked="lifecycle.partial === option.partial"
              :class="{active: lifecycle.partial === option.partial}"
              :title="option.description"
              @click="setLifecycle({partial: option.partial})"
            >
              {{ option.label }}
            </button>
          </div>
          <div
            class="lifecycle-options"
            role="radiogroup"
            aria-label="Persistence"
          >
            <button
              v-for="option in PERSISTENCE"
              :key="option.label"
              type="button"
              role="radio"
              :aria-checked="lifecycle.committed === option.committed"
              :class="{active: lifecycle.committed === option.committed}"
              :title="option.description"
              @click="setLifecycle({committed: option.committed})"
            >
              {{ option.label }}
            </button>
          </div>
          <details class="info info-end">
            <summary aria-label="What do these options do?">
              <InfoIcon />
            </summary>
            <div class="help-panel info-panel">
              <p>
                <code>{{ lifecycleNote.code }}</code
                >: {{ lifecycleNote.description }}.
              </p>
              <p>
                <strong>Partial</strong> applies <code>partial()</code>. Every
                field except <code>_type</code> is optional, at every level.
              </p>
              <p>
                <strong>Committed</strong> applies <code>committed()</code>.
                <code>_id</code>, <code>_rev</code>, <code>_createdAt</code> and
                <code>_updatedAt</code> are required.
              </p>
              <p>The selected options apply in every tab.</p>
            </div>
          </details>
        </div>

        <div
          v-show="tab === 'type'"
          id="playground-panel-type"
          class="tab-panel"
          role="tabpanel"
          aria-labelledby="playground-tab-type"
        >
          <div v-if="hasRefSchema" class="ref-schema-bar">
            <label class="ref-schema-toggle">
              <input v-model="refSchema" type="checkbox" />
              Show <code>$refSchema</code>
            </label>
            <details class="info">
              <summary aria-label="What is $refSchema?">
                <InfoIcon />
              </summary>
              <div class="help-panel info-panel">
                <p>
                  <a :href="withBase('/guide/parsing#parse')"
                    ><code>parse()</code></a
                  >
                  adds a <code>$refSchema</code> key to each reference value.
                  The key holds the schema of the document that the reference
                  points to.
                </p>
                <p>
                  The key is non-enumerable. It is omitted when the value is
                  serialized to JSON, so it is not stored with your data.
                </p>
                <p>
                  Select the box to show the key in the type. The type is then
                  the type of a value that <code>parse()</code> returns. Clear
                  the box to show the type of the stored data.
                </p>
              </div>
            </details>
            <code class="code-badge ref-schema-type"
              >{{ refSchema ? 'Parsed' : 'Infer' }}&lt;typeof schema&gt;</code
            >
          </div>
          <pre
            v-if="inferredType"
            ref="inferredContainer"
            class="inferred-code"
          />
          <p v-else-if="status === 'ready'" class="empty">
            Export a schema as the default export to see its inferred type, for
            example <code>export default Pet</code>.
          </p>
        </div>

        <div
          v-show="tab === 'input'"
          id="playground-panel-input"
          class="tab-panel"
          role="tabpanel"
          aria-labelledby="playground-tab-input"
        >
          <div ref="jsonContainer" class="editor json-editor" />
          <div
            class="gutter gutter-row"
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize the result panel"
            tabindex="0"
            @pointerdown="resizeResult"
            @keydown="nudge('resultHeight', $event)"
          />
          <div
            class="result"
            aria-live="polite"
            :style="{height: `${layout.resultHeight}px`}"
          >
            <div v-if="awaitingConsent" class="consent">
              <p>
                This link includes schema code. Validating the input runs that
                code in your browser, so it waits until you choose to run it.
              </p>
              <button
                type="button"
                class="toolbar-button"
                :disabled="status !== 'ready'"
                @click="runSharedCode"
              >
                Run the code
              </button>
            </div>
            <p v-else-if="!result" class="muted">Checking…</p>
            <template v-else-if="result.status === 'ok'">
              <p class="ok">The input matches the schema.</p>
              <details>
                <summary>Parsed value</summary>
                <pre>{{ result.value }}</pre>
              </details>
            </template>
            <template v-else-if="result.status === 'fail'">
              <p class="fail">
                {{ result.errors.length }}
                {{ result.errors.length === 1 ? 'problem' : 'problems' }}
              </p>
              <ul class="errors">
                <li v-for="(error, i) in result.errors" :key="i">
                  <button type="button" @click="revealError(error)">
                    <code>{{ formatPath(error.path) }}</code>
                    <span>{{ error.message }}</span>
                    <span class="muted">{{ error.code }}</span>
                  </button>
                </li>
              </ul>
            </template>
            <p v-else-if="result.status === 'invalid-json'" class="fail">
              The input is not valid JSON: {{ result.message }}
            </p>
            <p v-else-if="result.status === 'no-schema'" class="muted">
              Export the schema to validate against as the default export, for
              example <code>export default Pet</code>.
            </p>
            <p v-else-if="result.status === 'error'" class="fail">
              The schema code threw an error: {{ result.message }}
            </p>
            <p v-else-if="result.status === 'timeout'" class="fail">
              Stopped after 2 seconds. Check the schema code for an infinite
              loop.
            </p>
          </div>
        </div>

        <div
          v-show="tab === 'studio'"
          id="playground-panel-studio"
          class="tab-panel"
          role="tabpanel"
          aria-labelledby="playground-tab-studio"
        >
          <div v-if="awaitingConsent" class="consent studio-message">
            <p>
              This link includes schema code. Showing its Studio types runs that
              code in your browser, so it waits until you choose to run it.
            </p>
            <button
              type="button"
              class="toolbar-button"
              :disabled="status !== 'ready'"
              @click="runSharedCode"
            >
              Run the code
            </button>
          </div>
          <template v-else-if="studioResult?.status === 'ok'">
            <div class="panel-bar">
              <span>
                For <code>defineConfig({schema: {types}})</code> in
                <code>sanity.config.ts</code>
              </span>
              <button
                type="button"
                class="toolbar-button"
                :disabled="!studioCode"
                @click="copyStudio"
              >
                <span aria-live="polite">{{ copyStudioLabel }}</span>
              </button>
            </div>
            <pre
              v-if="studioCode"
              ref="studioContainer"
              class="inferred-code"
            />
            <p v-else class="empty">Formatting…</p>
          </template>
          <p v-else-if="studioResult?.status === 'not-document'" class="empty">
            Studio types are made from a document. Export a
            <code>document()</code> as the default export.
          </p>
          <p
            v-else-if="studioResult?.status === 'error'"
            class="empty studio-error"
          >
            <code>toClassicSchema()</code> threw an error:
            {{ studioResult.message }}
          </p>
          <p v-else-if="!result" class="empty">Checking…</p>
          <p v-else-if="result.status === 'no-schema'" class="empty">
            Export a document schema as the default export to see its Studio
            types, for example <code>export default Pet</code>.
          </p>
          <p v-else-if="result.status === 'error'" class="empty studio-error">
            The schema code threw an error: {{ result.message }}
          </p>
          <p v-else-if="result.status === 'timeout'" class="empty studio-error">
            Stopped after 2 seconds. Check the schema code for an infinite loop.
          </p>
        </div>

        <div
          v-show="tab === 'form'"
          id="playground-panel-form"
          class="tab-panel"
          role="tabpanel"
          aria-labelledby="playground-tab-form"
        >
          <div
            v-if="!awaitingConsent && formResult?.status === 'ok'"
            class="panel-bar"
          >
            <span>Editing the form changes the JSON</span>
            <button
              v-if="formResult.model.initialValue"
              type="button"
              class="toolbar-button"
              title="Replace the JSON with a new document, made from the form's initial values"
              @click="newDocument"
            >
              New document
            </button>
          </div>
          <div class="form-panel">
            <div v-if="awaitingConsent" class="consent">
              <p>
                This link includes schema code. Showing the form runs that code
                in your browser, so it waits until you choose to run it.
              </p>
              <button
                type="button"
                class="toolbar-button"
                :disabled="status !== 'ready'"
                @click="runSharedCode"
              >
                Run the code
              </button>
            </div>
            <p v-else-if="!result" class="muted">Checking…</p>
            <div v-else-if="formResult?.status === 'ok'" class="form-card">
              <div class="form-header">
                <div
                  v-if="formResult.model.preview"
                  class="form-preview"
                  title="The document's preview, from the form's preview"
                >
                  <span class="preview-media" aria-hidden="true">
                    <!-- document, from @sanity/icons (MIT license) -->
                    <svg
                      viewBox="0 0 25 25"
                      width="21"
                      height="21"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.2"
                      stroke-linejoin="round"
                    >
                      <path d="M11.5 4.5V9.5H6.5" />
                      <path d="M18.5 20.5H6.5V9.5L11.5 4.5H18.5V20.5Z" />
                    </svg>
                  </span>
                  <span class="preview-text">
                    <span class="preview-title">{{
                      formResult.model.preview.title || 'Untitled'
                    }}</span>
                    <span
                      v-if="formResult.model.preview.subtitle"
                      class="preview-subtitle"
                    >
                      {{ formResult.model.preview.subtitle }}
                    </span>
                  </span>
                </div>
                <span class="form-status">
                  <span v-if="problemCount === 0" class="ok">Valid</span>
                  <button
                    v-else
                    type="button"
                    class="fail problems-link"
                    title="Show the problems in the JSON tab"
                    @click="tab = 'input'"
                  >
                    {{ problemCount }}
                    {{ problemCount === 1 ? 'problem' : 'problems' }}
                  </button>
                </span>
              </div>
              <p
                v-if="formResult.model.otherIssues > 0"
                class="muted form-note"
              >
                {{ formResult.model.otherIssues }}
                {{
                  formResult.model.otherIssues === 1
                    ? 'problem is'
                    : 'problems are'
                }}
                not at a field the form shows. See the JSON tab.
              </p>
              <FormNode
                :node="formResult.model.root"
                :value="inputValue"
                bare
                @edit="applyFormEdit"
              />
            </div>
            <p v-else-if="formResult?.status === 'error'" class="fail">
              The form could not be built: {{ formResult.message }}
            </p>
            <p v-else-if="result.status === 'invalid-json'" class="fail">
              The input is not valid JSON: {{ result.message }}. Fix it in the
              JSON tab to edit it here.
            </p>
            <p v-else-if="result.status === 'no-schema'" class="muted">
              Export a schema as the default export to see it as a form, for
              example <code>export default Pet</code>.
            </p>
            <p v-else-if="result.status === 'error'" class="fail">
              The schema code threw an error: {{ result.message }}
            </p>
            <p v-else-if="result.status === 'timeout'" class="fail">
              Stopped after 2 seconds. Check the schema code for an infinite
              loop.
            </p>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.playground {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  overflow: hidden;
}

.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 24px;
  padding: 12px 20px;
  border-bottom: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-soft);
  font-size: 14px;
}

.example-picker {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

/* the browser's own arrow sits too close to the edge, so draw one */
.select {
  position: relative;
  display: inline-flex;
}

.select::after {
  content: '';
  position: absolute;
  top: 50%;
  right: 12px;
  width: 6px;
  height: 6px;
  border-right: 1.5px solid var(--vp-c-text-2);
  border-bottom: 1.5px solid var(--vp-c-text-2);
  transform: translateY(-70%) rotate(45deg);
  pointer-events: none;
}

.select select {
  appearance: none;
  padding: 4px 34px 4px 10px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 4px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1);
  font: inherit;
  cursor: pointer;
}

.select select:hover {
  border-color: var(--vp-c-brand-1);
}

.select select:focus-visible {
  border-color: var(--vp-c-brand-1);
  outline: none;
}

.toolbar-button {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 4px 12px 4px 8px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 4px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1);
}

.toolbar-button:hover:not(:disabled) {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-brand-1);
}

.toolbar-button:disabled {
  opacity: 0.5;
  cursor: default;
}

.status {
  color: var(--vp-c-text-2);
}

.help {
  position: relative;
  margin-left: auto;
}

.help summary {
  display: flex;
  color: var(--vp-c-text-2);
  cursor: pointer;
  list-style: none;
}

.help summary::-webkit-details-marker {
  display: none;
}

.help summary:hover,
.help[open] summary {
  color: var(--vp-c-text-1);
}

.help-panel {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 10;
  width: min(420px, calc(100vw - 48px));
  padding: 16px 18px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-c-bg-elv);
  box-shadow: var(--vp-shadow-3);
  font-size: 14px;
  line-height: 1.5;
}

.help-panel > * + * {
  margin-top: 8px;
}

.help-panel ul {
  padding-left: 20px;
  list-style: disc;
}

.status.error {
  color: var(--vp-c-danger-1);
}

.panes {
  display: grid;
  flex: 1;
  grid-template-columns: minmax(0, var(--schema-width)) 1px minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  min-height: 0;
}

@media (max-width: 960px) {
  .panes {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto;
  }
}

.pane {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

@media (max-width: 960px) {
  .side-pane {
    border-top: 1px solid var(--vp-c-divider);
  }

  .gutter-col {
    display: none !important;
  }
}

.gutter {
  position: relative;
  z-index: 1;
  flex: none;
  background: var(--vp-c-divider);
  touch-action: none;
}

/* a wider, invisible hit area around the 1px line */
.gutter::before {
  content: '';
  position: absolute;
}

.gutter-col {
  width: 1px;
  cursor: col-resize;
}

.gutter-col::before {
  inset: 0 -4px;
}

.gutter-row {
  height: 1px;
  cursor: row-resize;
}

.gutter-row::before {
  inset: -4px 0;
}

.gutter:hover,
.gutter:focus-visible {
  outline: none;
  background: var(--vp-c-brand-1);
  box-shadow: 0 0 0 1px var(--vp-c-brand-1);
}

.pane-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  box-sizing: border-box;
  /* as tall as the tabs beside it */
  height: 36px;
  padding: 0 20px;
  border-bottom: 1px solid var(--vp-c-divider);
  color: var(--vp-c-text-2);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.pane-action {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  margin: -2px -6px -2px 0;
  padding: 0 6px 0 4px;
  border-radius: 4px;
  color: var(--vp-c-text-2);
  font-size: 12px;
  font-weight: 500;
  letter-spacing: normal;
  line-height: 22px;
  text-transform: none;
}

.pane-action:hover:not(:disabled) {
  color: var(--vp-c-brand-1);
}

.pane-action:disabled {
  opacity: 0.5;
  cursor: default;
}

.tabs {
  display: flex;
  flex: none;
  padding: 0 4px;
  border-bottom: 1px solid var(--vp-c-divider);
}

.tabs button {
  margin-bottom: -1px;
  padding: 8px 16px;
  border-bottom: 2px solid transparent;
  color: var(--vp-c-text-2);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.tabs button:hover {
  color: var(--vp-c-text-1);
}

.tabs button.active {
  border-bottom-color: var(--vp-c-brand-1);
  color: var(--vp-c-text-1);
}

.lifecycle-bar {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  padding: 10px 20px;
  border-bottom: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-soft);
}

.lifecycle-options {
  display: inline-flex;
  border: 1px solid var(--vp-c-divider);
  border-radius: 6px;
  overflow: hidden;
}

.lifecycle-options button {
  padding: 3px 12px;
  color: var(--vp-c-text-2);
  font-size: 13px;
}

.lifecycle-options button + button {
  border-left: 1px solid var(--vp-c-divider);
}

.lifecycle-options button:hover {
  color: var(--vp-c-text-1);
}

.lifecycle-options button.active {
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}

.tab-panel {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}

.ref-schema-bar {
  display: flex;
  flex: none;
  align-items: center;
  gap: 6px;
  padding: 10px 20px;
  border-bottom: 1px solid var(--vp-c-divider);
  font-size: 13px;
}

.ref-schema-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
}

.info {
  position: relative;
  display: flex;
}

.info summary {
  display: flex;
  color: var(--vp-c-text-2);
  cursor: pointer;
  list-style: none;
}

.info summary::-webkit-details-marker {
  display: none;
}

.info summary:hover,
.info[open] summary {
  color: var(--vp-c-text-1);
}

/* opens below the icon, to the right, like the help panel opens to the left */
.info-panel {
  top: calc(100% + 6px);
  right: auto;
  left: -8px;
  width: min(380px, calc(100vw - 48px));
}

/* at the end of its bar: opens to the left, so it stays in the playground */
.info-end {
  margin-left: auto;
}

.info-end .info-panel {
  right: -8px;
  left: auto;
}

.ref-schema-type {
  margin-left: auto;
}

/* a schema expression shown next to a description */
.code-badge {
  display: inline-block;
  margin-right: 6px;
  padding: 1px 6px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 4px;
  background: var(--vp-c-default-soft);
  color: var(--vp-c-text-1);
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  line-height: 1.5;
}

.empty {
  margin: 0;
  padding: 16px 20px;
  color: var(--vp-c-text-2);
  font-size: 14px;
}

.editor {
  flex: 1;
  min-height: 0;
}

@media (max-width: 960px) {
  .editor {
    flex: none;
    height: 480px;
  }

  .json-editor {
    height: 320px;
  }

  .inferred-code {
    flex: none;
    max-height: 480px;
  }
}

.editor :deep(.cm-editor) {
  height: 100%;
  font-size: 14px;
}

.editor :deep(.cm-content) {
  padding: 10px 0;
}

.editor :deep(.cm-linked-line) {
  background: var(--vp-c-brand-soft);
}

.editor :deep(.cm-lineNumbers .cm-gutterElement) {
  cursor: pointer;
}

.editor :deep(.cm-scroller) {
  font-family: var(--vp-font-family-mono);
}

.editor :deep(.cm-tooltip) {
  max-width: 640px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 6px;
  background: var(--vp-c-bg-elv);
  color: var(--vp-c-text-1);
  box-shadow: var(--vp-shadow-3);
}

.editor :deep(.cm-ts-hover) {
  max-height: 320px;
  overflow: auto;
  padding: 6px 10px;
  font-size: 13px;
}

.editor :deep(.cm-ts-hover code) {
  display: block;
  font-family: var(--vp-font-family-mono);
  white-space: pre-wrap;
}

.editor :deep(.cm-ts-hover-docs) {
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--vp-c-divider);
  color: var(--vp-c-text-2);
  white-space: pre-wrap;
}

.inferred-code {
  flex: 1;
  min-height: 0;
  margin: 0;
  padding: 14px 20px;
  overflow: auto;
  overscroll-behavior: contain;
  font-family: var(--vp-font-family-mono);
  font-size: 13px;
  line-height: 1.5;
  white-space: pre;
}

.result {
  flex: none;
  overflow: auto;
  padding: 16px 20px;
  font-size: 14px;
}

.result p {
  margin: 0;
}

.result .muted,
.errors .muted {
  color: var(--vp-c-text-2);
}

.consent {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
}

.result .ok {
  color: var(--vp-c-success-1);
  font-weight: 600;
}

.result .fail {
  color: var(--vp-c-danger-1);
  font-weight: 600;
}

.result details {
  margin-top: 8px;
}

.result summary {
  cursor: pointer;
  color: var(--vp-c-text-2);
}

.result pre {
  margin: 8px 0 0;
  font-family: var(--vp-font-family-mono);
  font-size: 13px;
  white-space: pre-wrap;
}

.errors {
  margin: 8px 0 0;
  padding: 0;
  list-style: none;
}

.errors button {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  width: 100%;
  padding: 6px 8px;
  border-radius: 4px;
  text-align: left;
}

.errors button:hover {
  background: var(--vp-c-bg-soft);
}

.errors .muted {
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
}

/* a bar at the top of a tab, with its actions on the right */
.panel-bar {
  display: flex;
  flex: none;
  align-items: center;
  gap: 12px;
  padding: 8px 20px;
  border-bottom: 1px solid var(--vp-c-divider);
  color: var(--vp-c-text-2);
  font-size: 13px;
}

.panel-bar .toolbar-button {
  margin-left: auto;
  padding: 2px 12px;
}

.studio-message {
  padding: 16px 20px;
}

.studio-error {
  color: var(--vp-c-danger-1);
}

.form-panel {
  display: flex;
  flex: 1;
  flex-direction: column;
  background: var(--vp-c-bg-alt);
  gap: 16px;
  min-height: 0;
  padding: 20px 20px 32px;
  overflow: auto;
  overscroll-behavior: contain;
  font-size: 14px;
}

.form-panel > p {
  margin: 0;
}

.form-panel .muted {
  color: var(--vp-c-text-2);
}

.form-panel .ok {
  color: var(--vp-c-success-1);
  font-weight: 600;
}

.form-panel .fail {
  color: var(--vp-c-danger-1);
  font-weight: 600;
}

/* the form on a raised card, so it stands out from the panel */
.form-card {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 20px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-c-bg-elv);
  box-shadow: var(--vp-shadow-2);
}

.form-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--vp-c-divider);
}

.form-status {
  margin-left: auto;
  font-size: 13px;
}

/* like a document in a Studio list: an icon, the title and the subtitle */
.form-preview {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.preview-media {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 33px;
  height: 33px;
  border-radius: 4px;
  background: var(--vp-c-default-soft);
  color: var(--vp-c-text-2);
}

.preview-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  line-height: 1.35;
}

.preview-title,
.preview-subtitle {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.preview-title {
  font-weight: 600;
}

.preview-subtitle {
  color: var(--vp-c-text-2);
  font-size: 13px;
}

.form-note {
  font-size: 13px;
}

.problems-link:hover {
  text-decoration: underline;
}
</style>
