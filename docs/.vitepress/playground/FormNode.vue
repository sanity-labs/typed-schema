<script setup lang="ts">
import {computed, ref, useId} from 'vue'

import {randomKey, withKeys} from './formEdits'
import {
  type FormEdit,
  type FormMember,
  type FormNode,
  type TypeChoice,
} from './formModel'

// Renders one value of the form: a field, an object's fields, an array's
// items. Recursive: objects, unions and arrays render their parts with it.
defineOptions({name: 'FormNode'})

const props = defineProps<{
  node: FormNode
  value: unknown
  /** Leaves out the title, for the root and for array items */
  bare?: boolean
}>()
const emit = defineEmits<{edit: [edit: FormEdit]}>()

const id = useId()

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const objectValue = computed(() =>
  isPlainObject(props.value) ? props.value : undefined,
)

function set(value: unknown) {
  emit('edit', {type: 'set', path: props.node.path, value})
}

function unset() {
  emit('edit', {type: 'unset', path: props.node.path})
}

function setText(event: Event) {
  const text = (event.target as HTMLInputElement).value
  if (text === '') unset()
  else set(text)
}

function setNumber(event: Event) {
  const text = (event.target as HTMLInputElement).value.trim()
  if (text === '') return unset()
  const number = Number(text)
  // wait for "1." or "-" to become a number before writing it
  if (Number.isFinite(number) && String(number) === text) set(number)
}

// select: choices are addressed by index, since values may be numbers
const selectedChoice = computed(() =>
  props.node.kind === 'select'
    ? props.node.choices.findIndex(choice => choice.value === props.value)
    : -1,
)

function choose(index: number) {
  if (props.node.kind !== 'select') return
  const choice = props.node.choices[index]
  if (choice) set(choice.value)
  else unset()
}

function setReference(event: Event) {
  const documentId = (event.target as HTMLInputElement).value
  if (documentId === '') return unset()
  if (objectValue.value) {
    emit('edit', {
      type: 'set',
      path: [...props.node.path, '_ref'],
      value: documentId,
    })
  } else {
    set({_type: 'reference', _ref: documentId})
  }
}

// A field of a missing object: the object is created around it
function onFieldEdit(edit: FormEdit) {
  const node = props.node
  if (
    objectValue.value ||
    node.kind !== 'object' ||
    edit.path.length <= node.path.length
  ) {
    return emit('edit', edit)
  }
  if (edit.type !== 'set') return
  const created: Record<string, unknown> = structuredClone(node.template)
  let target = created
  const rest = edit.path.slice(node.path.length)
  rest.slice(0, -1).forEach(segment => {
    target = target[segment] = {} as Record<string, unknown>
  })
  target[rest.at(-1)!] = edit.value
  set(created)
}

// Object groups: "All fields" and one tab per group
const activeGroup = ref(
  props.node.kind === 'object'
    ? (props.node.groups.find(group => group.default)?.name ?? null)
    : null,
)

function inGroup(groups: string[]) {
  return activeGroup.value === null || groups.includes(activeGroup.value)
}

const visibleMembers = computed<FormMember[]>(() => {
  if (props.node.kind !== 'object') return []
  return props.node.members.flatMap<FormMember>(member => {
    if (member.kind === 'field') return inGroup(member.groups) ? [member] : []
    const fields = member.fields.filter(field => inGroup(field.groups))
    return fields.length > 0 ? [{...member, fields}] : []
  })
})

function memberValue(name: string) {
  return objectValue.value?.[name]
}

function chooseType(name: string) {
  if (props.node.kind !== 'union') return
  const type = props.node.types.find(choice => choice.name === name)
  if (!type) return unset()
  const key = objectValue.value?._key
  set({
    ...(withKeys(type.template) as object),
    ...(key !== undefined && {_key: key}),
  })
}

const arrayValue = computed(() =>
  Array.isArray(props.value) ? props.value : [],
)

// Items open and closed by the visitor. An added item starts open.
const openItems = ref(new Set<string>())

function toggleItem(key: string, event: Event) {
  const open = (event.target as HTMLDetailsElement).open
  const next = new Set(openItems.value)
  if (open) next.add(key)
  else next.delete(key)
  openItems.value = next
}

function addItem(type: TypeChoice) {
  if (props.node.kind !== 'array') return
  const key = randomKey()
  const item = props.node.keyed
    ? {...(withKeys(type.template) as object), _key: key}
    : type.template
  if (props.node.keyed) openItems.value = new Set(openItems.value).add(key)
  if (Array.isArray(props.value)) {
    emit('edit', {
      type: 'insert',
      path: props.node.path,
      index: props.value.length,
      value: item,
    })
  } else {
    set([item])
  }
}

function removeItem(index: number) {
  emit('edit', {type: 'unset', path: [...props.node.path, index]})
}

const showTitle = computed(() => !props.bare && props.node.title !== '')
</script>

<template>
  <!-- objects: their fields, in groups and fieldsets -->
  <component
    :is="bare ? 'div' : 'fieldset'"
    v-if="node.kind === 'object'"
    class="form-object"
    :class="{bare}"
  >
    <legend v-if="showTitle">{{ node.title }}</legend>
    <p v-if="node.description && !bare" class="description">
      {{ node.description }}
    </p>
    <ul v-if="node.issues.length" class="issues">
      <li v-for="(issue, i) in node.issues" :key="i">{{ issue }}</li>
    </ul>
    <div
      v-if="node.groups.length"
      class="groups"
      role="tablist"
      aria-label="Field groups"
    >
      <button
        type="button"
        role="tab"
        :aria-selected="activeGroup === null"
        :class="{active: activeGroup === null}"
        @click="activeGroup = null"
      >
        All fields
      </button>
      <button
        v-for="group in node.groups"
        :key="group.name"
        type="button"
        role="tab"
        :aria-selected="activeGroup === group.name"
        :class="{active: activeGroup === group.name}"
        @click="activeGroup = group.name"
      >
        {{ group.title }}
      </button>
    </div>
    <template v-for="member in visibleMembers" :key="member.name">
      <FormNode
        v-if="member.kind === 'field'"
        :node="member.node"
        :value="memberValue(member.name)"
        @edit="onFieldEdit"
      />
      <details
        v-else-if="member.collapsible"
        class="fieldset"
        :open="!member.collapsed"
      >
        <summary>{{ member.title }}</summary>
        <p v-if="member.description" class="description">
          {{ member.description }}
        </p>
        <div
          class="fieldset-fields"
          :style="
            member.columns
              ? {
                  gridTemplateColumns: `repeat(${member.columns}, minmax(0, 1fr))`,
                }
              : undefined
          "
        >
          <FormNode
            v-for="field in member.fields"
            :key="field.name"
            :node="field.node"
            :value="memberValue(field.name)"
            @edit="onFieldEdit"
          />
        </div>
      </details>
      <fieldset v-else class="fieldset">
        <legend>{{ member.title }}</legend>
        <p v-if="member.description" class="description">
          {{ member.description }}
        </p>
        <div
          class="fieldset-fields"
          :style="
            member.columns
              ? {
                  gridTemplateColumns: `repeat(${member.columns}, minmax(0, 1fr))`,
                }
              : undefined
          "
        >
          <FormNode
            v-for="field in member.fields"
            :key="field.name"
            :node="field.node"
            :value="memberValue(field.name)"
            @edit="onFieldEdit"
          />
        </div>
      </fieldset>
    </template>
    <p v-if="node.members.length === 0" class="muted">No fields to edit</p>
  </component>

  <!-- everything else: a field with a title -->
  <div v-else class="form-field" :class="{bare}">
    <label v-if="showTitle && node.kind !== 'boolean'" :for="id" class="label">
      {{ node.title }}
      <span v-if="node.optional" class="muted">(optional)</span>
    </label>
    <p v-if="node.description && !bare" class="description">
      {{ node.description }}
    </p>

    <template v-if="node.kind === 'string'">
      <textarea
        v-if="node.multiline"
        :id="id"
        rows="3"
        :value="typeof value === 'string' ? value : ''"
        :disabled="node.readonly"
        @input="setText"
      />
      <input
        v-else
        :id="id"
        type="text"
        :value="typeof value === 'string' ? value : ''"
        :disabled="node.readonly"
        @input="setText"
      />
    </template>

    <input
      v-else-if="node.kind === 'number'"
      :id="id"
      type="number"
      :min="node.min"
      :max="node.max"
      :step="node.step ?? 'any'"
      :value="typeof value === 'number' ? value : ''"
      :disabled="node.readonly"
      @input="setNumber"
    />

    <label v-else-if="node.kind === 'boolean'" class="checkbox">
      <input
        :id="id"
        type="checkbox"
        :checked="value === true"
        :disabled="node.readonly"
        @change="set(($event.target as HTMLInputElement).checked)"
      />
      {{ node.title }}
    </label>

    <input
      v-else-if="node.kind === 'date'"
      :id="id"
      type="date"
      :value="typeof value === 'string' ? value : ''"
      :disabled="node.readonly"
      @input="setText"
    />

    <input
      v-else-if="node.kind === 'dateTime'"
      :id="id"
      type="text"
      placeholder="2026-01-31T12:00:00Z"
      :value="typeof value === 'string' ? value : ''"
      :disabled="node.readonly"
      @input="setText"
    />

    <code v-else-if="node.kind === 'literal'" class="literal">
      {{ JSON.stringify(node.value) }}
    </code>

    <template v-else-if="node.kind === 'select'">
      <div
        v-if="node.layout === 'radio'"
        :id="id"
        class="radios"
        role="radiogroup"
      >
        <label v-if="node.none !== undefined">
          <input
            type="radio"
            :name="id"
            :checked="value === undefined"
            :disabled="node.readonly"
            @change="unset"
          />
          {{ node.none }}
        </label>
        <label v-for="(choice, i) in node.choices" :key="i">
          <input
            type="radio"
            :name="id"
            :checked="selectedChoice === i"
            :disabled="node.readonly"
            @change="choose(i)"
          />
          {{ choice.title }}
        </label>
      </div>
      <select
        v-else
        :id="id"
        :value="selectedChoice"
        :disabled="node.readonly"
        @change="choose(Number(($event.target as HTMLSelectElement).value))"
      >
        <option v-if="node.none !== undefined" :value="-1">
          {{ node.none }}
        </option>
        <option v-else-if="selectedChoice === -1" :value="-1" disabled>
          Choose…
        </option>
        <option v-for="(choice, i) in node.choices" :key="i" :value="i">
          {{ choice.title }}
        </option>
      </select>
    </template>

    <template v-else-if="node.kind === 'reference'">
      <input
        :id="id"
        type="text"
        placeholder="Document ID"
        :value="typeof objectValue?._ref === 'string' ? objectValue._ref : ''"
        :disabled="node.readonly"
        @input="setReference"
      />
      <p v-if="node.to.length" class="hint">
        A reference to {{ node.to.join(' or ') }}
      </p>
    </template>

    <template v-else-if="node.kind === 'union'">
      <select
        :id="id"
        :value="node.current ? (objectValue?._type as string) : ''"
        :disabled="node.readonly"
        @change="chooseType(($event.target as HTMLSelectElement).value)"
      >
        <option value="" :disabled="!node.optional">
          {{ node.optional ? 'None' : 'Choose a type…' }}
        </option>
        <option v-for="type in node.types" :key="type.name" :value="type.name">
          {{ type.title }}
        </option>
      </select>
      <FormNode
        v-if="node.current"
        class="union-member"
        :node="node.current"
        :value="value"
        bare
        @edit="emit('edit', $event)"
      />
    </template>

    <template v-else-if="node.kind === 'array'">
      <ol v-if="node.items.length" class="items">
        <li
          v-for="(item, index) in node.items"
          :key="item.key"
          :class="{inline: !node.keyed}"
        >
          <template v-if="node.keyed">
            <details
              :open="openItems.has(item.key)"
              @toggle="toggleItem(item.key, $event)"
            >
              <summary>
                <span class="item-summary">
                  {{ item.summary || `Item ${index + 1}` }}
                </span>
                <span v-if="item.issueCount" class="item-issues">
                  {{ item.issueCount }}
                  {{ item.issueCount === 1 ? 'problem' : 'problems' }}
                </span>
                <button
                  v-if="!node.readonly"
                  type="button"
                  class="remove"
                  :aria-label="`Remove item ${index + 1}`"
                  @click.prevent="removeItem(index)"
                >
                  Remove
                </button>
              </summary>
              <FormNode
                :node="item.node"
                :value="arrayValue[index]"
                bare
                @edit="emit('edit', $event)"
              />
            </details>
          </template>
          <template v-else>
            <FormNode
              :node="item.node"
              :value="arrayValue[index]"
              bare
              @edit="emit('edit', $event)"
            />
            <button
              v-if="!node.readonly"
              type="button"
              class="remove"
              :aria-label="`Remove item ${index + 1}`"
              @click="removeItem(index)"
            >
              Remove
            </button>
          </template>
        </li>
      </ol>
      <div v-if="!node.readonly" class="add">
        <button
          v-for="type in node.add"
          :key="type.name"
          type="button"
          @click="addItem(type)"
        >
          Add {{ node.add.length > 1 ? type.title.toLowerCase() : 'item' }}
        </button>
      </div>
    </template>

    <p v-else-if="node.kind === 'unsupported'" class="muted">
      {{ node.reason }}
    </p>

    <ul v-if="node.issues.length" class="issues">
      <li v-for="(issue, i) in node.issues" :key="i">{{ issue }}</li>
    </ul>
  </div>
</template>

<style scoped>
.form-object,
.fieldset {
  display: flex;
  flex-direction: column;
  gap: 18px;
  min-width: 0;
  margin: 0;
  padding: 14px 16px 16px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 6px;
}

.form-object.bare {
  padding: 0;
  border: none;
}

legend,
.fieldset summary,
.label {
  color: var(--vp-c-text-1);
  font-size: 13px;
  font-weight: 600;
}

legend {
  padding: 0 4px;
}

.fieldset summary {
  cursor: pointer;
}

.fieldset[open] summary {
  margin-bottom: 10px;
}

.fieldset-fields {
  display: grid;
  gap: 18px;
}

.form-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.description,
.hint {
  margin: 0;
  color: var(--vp-c-text-2);
  font-size: 13px;
}

.muted {
  margin: 0;
  color: var(--vp-c-text-2);
  font-size: 13px;
  font-weight: 400;
}

input[type='text'],
input[type='number'],
input[type='date'],
textarea,
select {
  width: 100%;
  padding: 4px 8px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 4px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1);
  font-size: 14px;
}

input:focus,
textarea:focus,
select:focus {
  border-color: var(--vp-c-brand-1);
  outline: none;
}

input:disabled,
textarea:disabled,
select:disabled {
  background: var(--vp-c-bg-soft);
  color: var(--vp-c-text-2);
}

textarea {
  resize: vertical;
  font-family: inherit;
}

.checkbox,
.radios label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
}

.checkbox {
  font-weight: 600;
  font-size: 13px;
}

.radios {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
}

.literal {
  font-size: 13px;
}

.groups {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.groups button {
  padding: 2px 10px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 999px;
  color: var(--vp-c-text-2);
  font-size: 13px;
}

.groups button:hover {
  color: var(--vp-c-text-1);
}

.groups button.active {
  border-color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}

.union-member {
  margin-top: 8px;
}

.items {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.items > li {
  border: 1px solid var(--vp-c-divider);
  border-radius: 6px;
}

.items > li.inline {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 4px 4px 8px;
}

.items > li.inline > :first-child {
  flex: 1;
}

.items details {
  padding: 8px 12px;
}

.items details[open] > summary {
  margin-bottom: 10px;
}

.items summary {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  font-size: 14px;
}

.item-summary {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.item-issues {
  color: var(--vp-c-danger-1);
  font-size: 13px;
}

.remove,
.add button {
  padding: 1px 8px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 4px;
  color: var(--vp-c-text-2);
  font-size: 13px;
}

.remove:hover,
.add button:hover {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-brand-1);
}

.add {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 4px;
}

.issues {
  margin: 0;
  padding: 0;
  list-style: none;
  color: var(--vp-c-danger-1);
  font-size: 13px;
}
</style>
