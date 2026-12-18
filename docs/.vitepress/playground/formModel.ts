import {
  getAnnotations,
  isLazySchema,
  isOptionalSchema,
  parse,
  type Path,
  type Schema,
} from '@sanity-labs/typed-schema'

/**
 * The form the Form tab renders, built in the run worker from the default
 * export, the `form` export and the current input. Plain data, so it can be
 * posted from the worker: `hidden` and `readonly` callbacks have already been
 * called with the current input, and previews have been prepared.
 *
 * Field values are not part of it. The tab reads them from the input it
 * holds, so a field being typed in never shows an older value from the
 * worker.
 */
export interface FormModel {
  root: FormNode
  /** The document's preview, from the form's `preview` */
  preview?: {title?: string; subtitle?: string; description?: string}
  /** The value a new document or object starts with, from `initialValue`s */
  initialValue?: Record<string, unknown>
  /** Parse issues at a path the form shows no field for */
  otherIssues: number
}

/** A path into the JSON input: object keys and array indexes */
type JsonPath = (string | number)[]

export type FormEdit =
  | {type: 'set'; path: JsonPath; value: unknown}
  | {type: 'unset'; path: JsonPath}
  /** Inserts `value` into the array at `path`, at `index` */
  | {type: 'insert'; path: JsonPath; index: number; value: unknown}

interface NodeBase {
  path: JsonPath
  title: string
  description?: string
  readonly: boolean
  optional: boolean
  /** Parse issue messages for this value */
  issues: string[]
}

interface Choice {
  value: string | number | boolean
  title: string
}

/** A type a union field or array item can be, and the value it starts as */
export interface TypeChoice {
  name: string
  title: string
  template: unknown
}

export type FormMember =
  | {kind: 'field'; name: string; groups: string[]; node: FormNode}
  | {
      kind: 'fieldset'
      name: string
      title: string
      description?: string
      collapsible: boolean
      collapsed: boolean
      columns?: number
      groups: string[]
      fields: {name: string; groups: string[]; node: FormNode}[]
    }

interface FormGroup {
  name: string
  title: string
  default: boolean
}

interface ArrayItem {
  /** `_key`, or the index for items without one */
  key: string
  summary: string
  /** Parse issues in the item, for when it is collapsed */
  issueCount: number
  node: FormNode
}

export type FormNode =
  | (NodeBase & {kind: 'string'; multiline: boolean})
  | (NodeBase & {kind: 'number'; min?: number; max?: number; step?: number})
  | (NodeBase & {kind: 'boolean' | 'date' | 'dateTime'})
  | (NodeBase & {kind: 'literal'; value: string | number | boolean})
  | (NodeBase & {
      kind: 'select'
      choices: Choice[]
      layout: 'dropdown' | 'radio'
      /** The choice with no value, for an optional field */
      none?: string
    })
  | (NodeBase & {kind: 'reference'; to: string[]})
  | (NodeBase & {
      kind: 'object'
      /** What a missing object starts as when one of its fields is set */
      template: Record<string, unknown>
      groups: FormGroup[]
      members: FormMember[]
    })
  | (NodeBase & {
      kind: 'union'
      types: TypeChoice[]
      /** The member the value's `_type` picks, if any */
      current: FormNode | null
    })
  | (NodeBase & {
      kind: 'array'
      items: ArrayItem[]
      /** One entry per type an item can be */
      add: TypeChoice[]
      /** Whether items are objects, which get a `_key` */
      keyed: boolean
    })
  | (NodeBase & {kind: 'unsupported'; reason: string})

/** A form definition as the builder reads it: checked by `defineForm()` */
type Def = {readonly [key: string]: any} | undefined

type Issue = {path: Path; message: string}

interface Context {
  path: JsonPath
  document: unknown
  readonly: boolean
  depth: number
  /** Issue messages by `pathKey` */
  issues: Map<string, string[]>
  /** Issue paths, to count the issues within a value */
  issuePaths: JsonPath[]
  placed: Set<string>
}

// Past this, the form shows a note instead of more fields. A recursive
// schema with no input to follow would otherwise nest without end.
const MAX_DEPTH = 12

/**
 * Builds the form for `schema` as presented by `form`, for `value`
 * @param schema - the default export
 * @param form - the `form` export, from `defineForm()`
 * @param value - the current input
 * @param issues - what `parse` reported for the input
 */
export function buildFormModel(
  schema: Schema,
  form: Def,
  value: unknown,
  issues: Issue[],
): FormModel {
  const byPath = new Map<string, string[]>()
  const issuePaths = issues.map(issue => toJsonPath(issue.path))
  issues.forEach((issue, index) => {
    const key = pathKey(issuePaths[index]!)
    byPath.set(key, [...(byPath.get(key) ?? []), issue.message])
  })
  const context: Context = {
    path: [],
    document: value,
    readonly: false,
    depth: 0,
    issues: byPath,
    issuePaths,
    placed: new Set(),
  }
  const root = buildNode(schema, form, value, context, undefined)
  const resolved = unwrap(schema).schema
  const isObject = isObjectLike(resolved)
  return {
    root,
    ...(isObject &&
      form?.preview && {preview: preparePreview(form.preview, value)}),
    ...(isObject && {
      initialValue: initialValueOf(resolved, form, 0) as Record<
        string,
        unknown
      >,
    }),
    otherIssues: [...byPath.entries()]
      .filter(([key]) => !context.placed.has(key))
      .reduce((count, [, messages]) => count + messages.length, 0),
  }
}

function buildNode(
  original: Schema,
  def: Def,
  value: unknown,
  context: Context,
  name: string | undefined,
): FormNode {
  const {schema, optional} = unwrap(original)
  const annotations = getAnnotations(original)
  const key = pathKey(context.path)
  const issues = context.issues.get(key) ?? []
  if (issues.length > 0) context.placed.add(key)
  const base: NodeBase = {
    path: context.path,
    title: def?.title ?? annotations?.title ?? titleFromName(name),
    ...((def?.description ?? annotations?.description) !== undefined && {
      description: def?.description ?? annotations?.description,
    }),
    readonly:
      context.readonly ||
      annotations?.readOnly === true ||
      (schema.typeName === 'document' && def?.readonly === true),
    optional,
    issues,
  }

  if (context.depth > MAX_DEPTH) {
    return {...base, kind: 'unsupported', reason: 'Nested too deep to show'}
  }

  const s = schema as any
  switch (schema.typeName) {
    case 'string':
      return {...base, kind: 'string', multiline: def?.multiline === true}
    case 'number':
      return {...base, kind: 'number', ...s.constraints}
    case 'boolean':
    case 'date':
    case 'dateTime':
      return {...base, kind: schema.typeName}
    case 'literal':
      return {...base, kind: 'literal', value: s.value}
    case 'enum':
      return {
        ...base,
        kind: 'select',
        layout: def?.layout === 'radio' ? 'radio' : 'dropdown',
        choices: Object.entries(s.enum as Record<string, string | number>)
          .filter(([enumKey]) => def?.types?.[enumKey]?.hidden !== true)
          .map(([enumKey, enumValue]) => ({
            value: enumValue,
            title: def?.types?.[enumKey]?.title ?? enumKey,
          })),
        ...(optional && {none: def?.none?.title ?? 'None'}),
      }
    case 'primitiveUnion': {
      const members = (s.union as Schema[]).map(m => unwrap(m).schema as any)
      if (!members.every(member => member.typeName === 'literal')) {
        return {
          ...base,
          kind: 'unsupported',
          reason: 'A union of primitive types: edit it in the JSON input',
        }
      }
      return {
        ...base,
        kind: 'select',
        layout: 'dropdown',
        choices: members.map(member => ({
          value: member.value,
          title: def?.types?.[String(member.value)]?.title ?? member.value,
        })),
        ...(optional && {none: 'None'}),
      }
    }
    case 'reference':
      return {...base, kind: 'reference', to: referenceTargets(s.referenceType)}
    case 'object':
    case 'document':
    case 'image':
    case 'file':
      return buildObject(base, schema, def, value, context)
    case 'block':
      return {
        ...base,
        kind: 'unsupported',
        reason: 'Portable Text: edit it in the JSON input',
      }
    case 'union':
      return buildUnion(base, s.union, def, value, context)
    case 'objectArray':
    case 'primitiveArray':
      return buildArray(base, schema, def, value, context)
    default:
      return {
        ...base,
        kind: 'unsupported',
        reason: `No input for ${schema.typeName}`,
      }
  }
}

function buildObject(
  base: NodeBase,
  schema: Schema,
  def: Def,
  value: unknown,
  context: Context,
): FormNode {
  const shape = (schema as any).shape as Record<string, Schema>
  const parent = isPlainObject(value) ? value : undefined
  const fieldsets = new Map<string, Extract<FormMember, {kind: 'fieldset'}>>()
  for (const fieldset of (def?.fieldsets ?? []) as any[]) {
    fieldsets.set(fieldset.name, {
      kind: 'fieldset',
      name: fieldset.name,
      title: fieldset.title ?? titleFromName(fieldset.name),
      ...(fieldset.description !== undefined && {
        description: fieldset.description,
      }),
      collapsible: fieldset.collapsible === true,
      collapsed: fieldset.collapsed === true,
      ...(fieldset.columns !== undefined && {columns: fieldset.columns}),
      groups: [],
      fields: [],
    })
  }

  const members: FormMember[] = []
  for (const [name, fieldSchema] of Object.entries(shape)) {
    // system fields are not edited in Studio either
    if (name.startsWith('_')) continue
    const fieldDef: Def = def?.fields?.[name]
    const fieldValue = parent?.[name]
    const callbackContext = {
      parent,
      document: context.document,
      value: fieldValue,
    }
    if (evaluate(fieldDef?.hidden, callbackContext)) continue
    const node = buildNode(
      fieldSchema,
      fieldDef,
      fieldValue,
      {
        ...context,
        path: [...context.path, name],
        readonly:
          base.readonly || evaluate(fieldDef?.readonly, callbackContext),
        depth: context.depth + 1,
      },
      name,
    )
    const groups = toArray(fieldDef?.group)
    const fieldset =
      fieldDef?.fieldset === undefined
        ? undefined
        : fieldsets.get(fieldDef.fieldset)
    if (fieldset) {
      // a fieldset shows where its first visible field is
      if (fieldset.fields.length === 0) members.push(fieldset)
      fieldset.fields.push({name, groups, node})
      fieldset.groups = [...new Set([...fieldset.groups, ...groups])]
    } else {
      members.push({kind: 'field', name, groups, node})
    }
  }

  return {
    ...base,
    kind: 'object',
    template: templateOf(schema),
    groups: ((def?.groups ?? []) as any[]).map(group => ({
      name: group.name,
      title: group.title ?? titleFromName(group.name),
      default: group.default === true,
    })),
    members,
  }
}

function buildUnion(
  base: NodeBase,
  members: Schema[],
  def: Def,
  value: unknown,
  context: Context,
): FormNode {
  const types = members.map(member => typeChoice(member, def?.types))
  const type = isPlainObject(value) ? value._type : undefined
  const current = members.find(member => typeNameOf(member) === type)
  return {
    ...base,
    kind: 'union',
    types,
    current: current
      ? {
          ...buildNode(
            current,
            def?.types?.[type],
            value,
            {...context, readonly: base.readonly, depth: context.depth + 1},
            undefined,
          ),
          // shown on the union field already
          issues: [],
        }
      : null,
  }
}

function buildArray(
  base: NodeBase,
  schema: Schema,
  def: Def,
  value: unknown,
  context: Context,
): FormNode {
  const keyed = schema.typeName === 'objectArray'
  const element = unwrap((schema as any).element).schema as any
  const members: Schema[] =
    element.typeName === 'union' ? element.union : [element]
  const items = Array.isArray(value) ? value : []
  const itemDef = (member: Schema): Def => {
    const name = typeNameOf(member)
    return (name !== undefined && def?.items?.[name]) || def?.item
  }

  return {
    ...base,
    kind: 'array',
    keyed,
    add: members.map(member =>
      keyed
        ? typeChoice(member, def?.items)
        : {
            name: 'item',
            title: def?.item?.title ?? 'Item',
            template: defaultPrimitive(member),
          },
    ),
    items: items.map((item, index) => {
      const member = keyed
        ? (members.find(m => typeNameOf(m) === item?._type) ??
          (members.length === 1 && typeNameOf(members[0]!) === undefined
            ? members[0]
            : undefined))
        : members[0]
      const itemContext = {
        ...context,
        path: [...context.path, index],
        readonly: base.readonly,
        depth: context.depth + 1,
      }
      const node: FormNode = member
        ? buildNode(member, itemDef(member), item, itemContext, undefined)
        : {
            path: itemContext.path,
            title: '',
            readonly: true,
            optional: false,
            issues: [],
            kind: 'unsupported',
            reason: `The array has no type ${JSON.stringify(item?._type)}`,
          }
      return {
        key:
          isPlainObject(item) && typeof item._key === 'string'
            ? item._key
            : String(index),
        summary: summarize(item, member, itemDef(member ?? members[0]!)),
        issueCount: context.issuePaths.filter(path =>
          itemContext.path.every((segment, i) => path[i] === segment),
        ).length,
        node: {...node, title: ''},
      }
    }),
  }
}

/** How an array item is labelled: its preview title, or a likely field */
function summarize(value: unknown, member: Schema | undefined, def: Def) {
  if (!isPlainObject(value)) {
    return value === undefined ? '' : String(value)
  }
  if (def?.preview) {
    const preview = preparePreview(def.preview, value)
    if (preview.title) return preview.title
  }
  if (value._type === 'block' && Array.isArray(value.children)) {
    return value.children
      .map((child: any) => (typeof child?.text === 'string' ? child.text : ''))
      .join('')
  }
  for (const field of ['title', 'name', 'label', 'heading']) {
    if (typeof value[field] === 'string' && value[field]) return value[field]
  }
  const firstText = Object.entries(value).find(
    ([key, field]) => !key.startsWith('_') && typeof field === 'string',
  )
  if (firstText) return firstText[1] as string
  return member ? typeChoice(member, undefined).title : ''
}

type Preview = NonNullable<FormModel['preview']>

function preparePreview(preview: any, value: unknown): Preview {
  const selection: Record<string, unknown> = {}
  for (const [key, path] of Object.entries(preview.select ?? {})) {
    selection[key] = getAt(value, String(path).split('.'))
  }
  let prepared: Record<string, unknown> = selection
  if (typeof preview.prepare === 'function') {
    try {
      prepared = preview.prepare(selection) ?? {}
    } catch {
      prepared = {}
    }
  }
  const text = (field: unknown) =>
    typeof field === 'string' ||
    typeof field === 'number' ||
    typeof field === 'boolean'
      ? String(field)
      : undefined
  const result: Preview = {}
  for (const key of ['title', 'subtitle', 'description'] as const) {
    const field = text(prepared[key])
    if (field !== undefined) result[key] = field
  }
  return result
}

/** The value an object starts with: its `_type`, and fields' initial values */
function initialValueOf(schema: Schema, def: Def, depth: number): unknown {
  const initial: Record<string, unknown> = templateOf(schema)
  if (depth > MAX_DEPTH) return initial
  const shape = (schema as any).shape as Record<string, Schema>
  for (const [name, fieldSchema] of Object.entries(shape)) {
    if (name.startsWith('_')) continue
    const fieldDef: Def = def?.fields?.[name]
    if (fieldDef?.initialValue !== undefined) {
      initial[name] = fieldDef.initialValue
      continue
    }
    const inner = unwrap(fieldSchema).schema
    if (inner.typeName === 'object') {
      const nested = initialValueOf(inner, fieldDef, depth + 1) as Record<
        string,
        unknown
      >
      // only objects that have more than their _type to start with
      if (Object.keys(nested).some(key => key !== '_type')) {
        initial[name] = nested
      }
    }
  }
  return initial
}

function typeChoice(member: Schema, defs: Def): TypeChoice {
  const name = typeNameOf(member) ?? 'object'
  return {
    name,
    title:
      defs?.[name]?.title ??
      getAnnotations(member)?.title ??
      titleFromName(name),
    template: itemTemplate(unwrap(member).schema),
  }
}

/**
 * The value a new array item or union member starts as. A Portable Text
 * block starts as an empty paragraph: the form can't edit blocks, so a new
 * one must be valid as it is. Objects in arrays get their `_key` when added.
 */
function itemTemplate(schema: Schema): Record<string, unknown> {
  if (schema.typeName !== 'block') return templateOf(schema)
  const style = (schema as any).shape.style
  return {
    _type: 'block',
    ...(style && parse(style, 'normal').ok && {style: 'normal'}),
    markDefs: [],
    children: [{_type: 'span', text: '', marks: []}],
  }
}

function templateOf(schema: Schema): Record<string, unknown> {
  const name = typeNameOf(schema)
  return name === undefined ? {} : {_type: name}
}

/** The `_type` a value of this schema has, if it is fixed */
function typeNameOf(original: Schema): string | undefined {
  const schema = unwrap(original).schema as any
  switch (schema.typeName) {
    case 'reference':
      return 'reference'
    case 'block':
      return 'block'
    case 'image':
      return 'image'
    case 'file':
      return 'file'
    default: {
      const type = schema.shape?._type
      const literal = type && unwrap(type).schema
      return literal?.typeName === 'literal' ? literal.value : undefined
    }
  }
}

function referenceTargets(referenceType: Schema): string[] {
  const target = unwrap(referenceType).schema as any
  const members: Schema[] =
    target.typeName === 'documentUnion' ? target.union : [target]
  return members
    .map(member => typeNameOf(member))
    .filter(name => name !== undefined)
}

function defaultPrimitive(member: Schema): unknown {
  const schema = unwrap(member).schema as any
  switch (schema.typeName) {
    case 'number':
      return 0
    case 'boolean':
      return false
    case 'literal':
      return schema.value
    case 'primitiveUnion':
      return defaultPrimitive(schema.union[0])
    default:
      return ''
  }
}

function unwrap(schema: Schema): {schema: Schema; optional: boolean} {
  let current = schema
  let optional = false
  for (;;) {
    if (isLazySchema(current)) current = current.get()
    else if (isOptionalSchema(current)) {
      optional = true
      current = current.type
    } else return {schema: current, optional}
  }
}

function isObjectLike(schema: Schema) {
  return ['object', 'document', 'image', 'file'].includes(schema.typeName)
}

/** Calls a `hidden` or `readonly` callback. One that throws counts as false. */
function evaluate(condition: unknown, context: object): boolean {
  if (typeof condition === 'function') {
    try {
      return condition(context) === true
    } catch {
      return false
    }
  }
  return condition === true
}

function toArray(group: unknown): string[] {
  if (group === undefined) return []
  return Array.isArray(group) ? group : [String(group)]
}

/** `firstName` becomes "First name", the way Studio titles fields */
export function titleFromName(name: string | undefined): string {
  if (!name) return ''
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

function getAt(value: unknown, path: string[]): unknown {
  let current = value
  for (const segment of path) {
    if (!isPlainObject(current)) return undefined
    current = current[segment]
  }
  return current
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Keyed array segments become indexes, as in the JSON input */
function toJsonPath(path: Path): JsonPath {
  return path.map(segment =>
    typeof segment === 'object' ? segment.index : segment,
  )
}

function pathKey(path: JsonPath): string {
  return JSON.stringify(path)
}
