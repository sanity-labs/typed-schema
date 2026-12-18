import {
  array,
  call,
  type Code,
  comment,
  type Entry,
  literal,
  object,
  property,
  raw,
  ref,
  refsIn,
  render,
  shape,
} from './code'
import {splitValidation} from './validation'

/** A Studio schema type or field definition, read loosely */
type Def = {readonly [key: string]: any}

/** A copy of a definition's `options`, emptied as they are read */
type Options = {[key: string]: any}

/**
 * How a schema is presented, collected while converting it and printed as
 * the object given to `defineForm()`, or nested in one
 */
class Form {
  readonly props = new Map<string, Code>()
  readonly studio = new Map<string, Code>()
  readonly comments: string[] = []

  /**
   * Copies another form's entries, before this form has any: what is set
   * after wins
   */
  inherit(other: Form) {
    for (const [name, value] of other.props) this.props.set(name, value)
    for (const [name, value] of other.studio) this.studio.set(name, value)
    this.comments.push(...other.comments)
  }

  entries(): Entry[] {
    const order = (name: string) => FORM_ORDER.indexOf(name)
    return [
      ...this.comments.map(comment),
      ...[...this.props]
        .sort(([a], [b]) => order(a) - order(b))
        .map(([name, value]) => property(name, value)),
      ...(this.studio.size > 0
        ? [
            property(
              'studio',
              object(
                [...this.studio].map(([name, value]) => property(name, value)),
              ),
            ),
          ]
        : []),
    ]
  }

  get isEmpty() {
    return this.entries().length === 0
  }
}

// The order of form properties in the output, `studio` last
const FORM_ORDER = [
  'title',
  'description',
  'hidden',
  'readonly',
  'group',
  'fieldset',
  'initialValue',
  'multiline',
  'layout',
  'none',
  'types',
  'draggable',
  'item',
  'items',
  'groups',
  'fieldsets',
  'preview',
  'liveEdit',
  'fields',
]

/** A converted type: its schema and how it is presented */
interface Converted {
  schema: Code
  form: Form
  /** Comments to print above the field or member */
  comments: string[]
}

/** A converted member of an array or union */
interface Member extends Converted {
  /** The `_type` it is stored with, for `items` in the form */
  typeName: string | undefined
  /**
   * `opaque` members are objects a form can't describe as array items yet:
   * references, images, files and geopoints
   */
  kind: 'object' | 'opaque' | 'primitive' | 'block'
  /** Names the member in comments */
  label: string
}

interface NamedType {
  name: string
  def: Def
  /** The name of the generated const */
  constName: string
  converted?: Converted
}

interface Context {
  named: Map<string, NamedType>
  /** Documents referred to but not given, declared as stubs */
  stubs: Map<string, string>
  /** Named types being converted, to stop at recursion */
  converting: Set<string>
  usedNames: Set<string>
}

const BUILT_IN_PRIMITIVES: {[type: string]: string} = {
  string: 'string',
  text: 'string',
  url: 'string',
  email: 'string',
  number: 'number',
  boolean: 'boolean',
  date: 'date',
  datetime: 'dateTime',
}

/** Studio types with no counterpart, with the reason */
const UNSUPPORTED: {[type: string]: string} = {
  crossDatasetReference: 'cross-dataset references have no typed counterpart',
  globalDocumentReference:
    'global document references have no typed counterpart',
  span: 'a span is only valid as a block child',
}

// Names a generated const must not take: they would shadow globals that
// printed functions may use
const RESERVED = new Set([
  'Array',
  'Boolean',
  'Date',
  'Error',
  'Function',
  'JSON',
  'Map',
  'Math',
  'Number',
  'Object',
  'Promise',
  'RegExp',
  'Set',
  'String',
  'Symbol',
])

// Field and type properties read by the converter; others become `studio`
// overrides
const FIELD_PROPERTIES = new Set([
  'name',
  'type',
  'title',
  'description',
  'hidden',
  'readOnly',
  'group',
  'fieldset',
  'initialValue',
  'validation',
  'deprecated',
  'options',
  'fields',
  'of',
  'to',
  'groups',
  'fieldsets',
  'preview',
  'styles',
  'lists',
  'marks',
])

// Properties whose values are components: their source refers to imports
// that the generated code doesn't have
const COMPONENT_PROPERTIES = new Set(['components', 'icon', 'component'])

/**
 * Converts Studio schema types, the `defineType()`/`defineField()`
 * objects in a Studio config's `schema.types`, to the source of a module that
 * declares them as typed schemas: one const per named type, and a
 * `defineForm()` per document for what is only presentation.
 *
 * Functions in the definitions (`hidden`, `prepare`, custom validation) are
 * printed from their source; any imports they need have to be added by hand.
 * What cannot be converted is left as a comment in the output.
 * @param types - the Studio schema types
 */
export function studioToTypedCode(types: readonly unknown[]): string {
  const context: Context = {
    named: new Map(),
    stubs: new Map(),
    converting: new Set(),
    usedNames: new Set(['s']),
  }
  const skipped: string[] = []
  for (const type of types as Def[]) {
    if (typeof type?.name !== 'string' || typeof type.type !== 'string') {
      skipped.push(
        `A type without a name or type is not converted: ${brief(type)}`,
      )
      continue
    }
    if (context.named.has(type.name)) {
      skipped.push(`A second type named "${type.name}" is not converted`)
      continue
    }
    context.named.set(type.name, {
      name: type.name,
      def: type,
      constName: constName(type.name, context),
    })
  }
  for (const named of context.named.values()) {
    convertNamed(named, context)
  }

  const declarations = orderDeclarations(context)
  const position = new Map(
    declarations.map((declaration, index) => [declaration.type, index]),
  )
  const names = new Map([
    ...[...context.named].map(
      ([type, named]) => [type, named.constName] as const,
    ),
    ...context.stubs,
  ])

  const lines = [IMPORT, '']
  for (const text of skipped) {
    lines.push(`// ${text}`)
  }
  if (skipped.length > 0) lines.push('')
  for (const declaration of declarations) {
    const own = position.get(declaration.type)!
    const forward = new Set(declarations.slice(own).map(({type}) => type))
    const options = {names, forward}
    for (const text of declaration.comments) {
      lines.push(`// ${text}`)
    }
    const name = names.get(declaration.type)!
    const start = `export const ${name} = `
    lines.push(`${start}${render(declaration.schema, options, start.length)}`)
    if (declaration.exportType) {
      lines.push(`export type ${name} = s.Infer<typeof ${name}>`)
    }
    lines.push('')
  }
  for (const named of context.named.values()) {
    const {form} = named.converted!
    if (named.def.type !== 'document' || form.isEmpty) continue
    const start = `export const ${lowerFirst(named.constName)}Form = s.defineForm(${named.constName}, `
    const options = {names, forward: new Set<string>()}
    lines.push(
      `${start}${render(object(form.entries()), options, start.length)})`,
      '',
    )
  }
  const code = lines.join('\n')
  // the validation the converter writes types its rule
  return code.includes('(rule: Rule) =>')
    ? code.replace(IMPORT, `${IMPORT}\nimport {type Rule} from 'sanity'`)
    : code
}

const IMPORT = "import * as s from '@sanity-labs/typed-schema'"

interface Declaration {
  type: string
  schema: Code
  comments: string[]
  exportType: boolean
}

/**
 * Stubs first, then the named types, each after the types it refers to
 * where a cycle allows it. A cycle is broken at a field of an object, which
 * is printed as a getter, rather than by `lazy()`: a reference outside an
 * object's shape, such as the target of a `reference()` in an array type, is
 * followed first.
 */
function orderDeclarations(context: Context): Declaration[] {
  const declarations: Declaration[] = [...context.stubs].map(([type]) => ({
    type,
    schema: call(
      'document',
      shape([property('_type', call('literal', literal(type)))]),
    ),
    comments: [
      `"${type}" is not among the converted types: a stub for references to it`,
    ],
    exportType: false,
  }))
  const dependencies = (named: NamedType) =>
    refsIn(named.converted!.schema).filter(({type}) => context.named.has(type))

  // the types a type needs declared before it, as they are not in a getter
  const reachEagerly = (named: NamedType, reached = new Set<string>()) => {
    for (const {type, deferrable} of dependencies(named)) {
      if (!deferrable && !reached.has(type)) {
        reached.add(type)
        reachEagerly(context.named.get(type)!, reached)
      }
    }
    return reached
  }

  const visited = new Set<string>()
  const inProgress = new Set<string>()
  const visit = (named: NamedType) => {
    if (visited.has(named.name)) return
    visited.add(named.name)
    inProgress.add(named.name)
    const deps = dependencies(named)
    for (const {type} of deps.filter(dep => !dep.deferrable)) {
      visit(context.named.get(type)!)
    }
    for (const {type} of deps.filter(dep => dep.deferrable)) {
      // a type that needs one in progress before it waits, and this one
      // refers to it in a getter
      const dependency = context.named.get(type)!
      const needs = reachEagerly(dependency)
      if (![...inProgress].some(name => needs.has(name))) visit(dependency)
    }
    inProgress.delete(named.name)
    const {schema, comments} = named.converted!
    declarations.push({type: named.name, schema, comments, exportType: true})
  }
  for (const named of context.named.values()) {
    visit(named)
  }
  return declarations
}

function convertNamed(named: NamedType, context: Context): Converted {
  if (named.converted) return named.converted
  context.converting.add(named.name)
  const {def} = named
  let converted: Converted
  if (def.type === 'document' || def.type === 'object') {
    converted = convertObjectType(def, context, {
      typeName: def.name,
      kind: def.type === 'document' ? 'document' : 'named',
    })
  } else {
    // a named alias of another type: an array of blocks, a string with a
    // list of options
    const {name: _name, ...alias} = def
    converted = convertType(alias, context, {site: 'field'})
    if (['image', 'file', 'reference', 'geopoint'].includes(def.type)) {
      converted.comments.unshift(
        `Studio stores "${def.name}" values with _type "${def.name}", the typed ${def.type} with _type "${def.type}"`,
      )
    }
  }
  context.converting.delete(named.name)
  named.converted = converted
  return converted
}

interface ObjectOptions {
  /** The `_type` literal: the name of a named type or array member */
  typeName?: string
  /**
   * A document, a named object type, or an object declared where it is used,
   * whose title and so on are read with the field or member
   */
  kind: 'document' | 'named' | 'inline'
}

/**
 * An object or document type. Title and description are the form's for a
 * document; for a named object type they are annotations, since a form is
 * given per document and describes each use of the type there.
 */
function convertObjectType(
  def: Def,
  context: Context,
  {typeName, kind}: ObjectOptions,
): Converted {
  const isDocument = kind === 'document'
  const form = new Form()
  const comments: string[] = []
  const entries: Entry[] = []
  if (typeName !== undefined) {
    entries.push(property('_type', call('literal', literal(typeName))))
  }
  const fieldForms: Entry[] = []
  for (const field of (def.fields ?? []) as Def[]) {
    const converted = convertField(field, context)
    entries.push(...converted.entries)
    if (!converted.form.isEmpty) {
      fieldForms.push(
        property(converted.name, object(converted.form.entries())),
      )
    }
  }

  const annotations: Entry[] = []
  if (kind !== 'inline') {
    for (const name of ['title', 'description'] as const) {
      if (def[name] === undefined) continue
      if (isDocument) form.props.set(name, literal(def[name]))
      else annotations.push(property(name, literal(def[name])))
    }
    if (def.deprecated?.reason !== undefined) {
      annotations.push(property('deprecated', literal(def.deprecated.reason)))
    }
  }
  if (Array.isArray(def.groups)) {
    form.props.set('groups', groupsCode(def.groups, form))
  }
  if (Array.isArray(def.fieldsets)) {
    form.props.set('fieldsets', fieldsetsCode(def.fieldsets))
  }
  if (def.preview !== undefined) {
    form.props.set('preview', previewCode(def.preview, form))
  }
  if (isDocument) {
    if (def.liveEdit !== undefined) {
      form.props.set('liveEdit', literal(def.liveEdit))
    }
    if (typeof def.readOnly === 'boolean') {
      form.props.set('readonly', literal(def.readOnly))
    } else if (def.readOnly !== undefined) {
      form.studio.set('readOnly', literal(def.readOnly))
    }
  }
  if (kind !== 'inline') {
    // on a named object type, these apply wherever it is used
    for (const name of ['hidden', 'initialValue'] as const) {
      if (def[name] !== undefined) form.studio.set(name, literal(def[name]))
    }
    if (!isDocument && def.readOnly !== undefined) {
      form.studio.set('readOnly', literal(def.readOnly))
    }
    const validation = splitValidation(def.validation, false)
    if (validation.rest) {
      form.studio.set('validation', validation.rest)
    }
  }
  copyUnknownProperties(def, form, ['liveEdit'])
  if (fieldForms.length > 0) {
    form.props.set('fields', object(fieldForms))
  }

  const args = [shape(entries)]
  if (annotations.length > 0) args.push(object(annotations))
  return {
    schema: call(isDocument ? 'document' : 'object', ...args),
    form,
    comments,
  }
}

interface ConvertedField {
  name: string
  /** Shape entries: the field, and any comments about it */
  entries: Entry[]
  form: Form
}

function convertField(
  field: Def,
  context: Context,
  {titlesAsAnnotations = false}: {titlesAsAnnotations?: boolean} = {},
): ConvertedField {
  if (typeof field?.name !== 'string') {
    return {
      name: '',
      entries: [comment(`A field without a name: ${brief(field)}`)],
      form: new Form(),
    }
  }
  const isNumber = field.type === 'number' && !context.named.has('number')
  const validation = splitValidation(field.validation, isNumber)
  const annotations: Entry[] = []
  if (titlesAsAnnotations) {
    for (const name of ['title', 'description'] as const) {
      if (field[name] !== undefined) {
        annotations.push(property(name, literal(field[name])))
      }
    }
  }
  if (field.deprecated?.reason !== undefined) {
    annotations.push(property('deprecated', literal(field.deprecated.reason)))
  }
  const {title: _title, description: _description, ...rest} = field
  const converted = convertType(titlesAsAnnotations ? rest : field, context, {
    site: 'field',
    constraints: validation.constraints,
    annotations,
  })
  const entries = converted.comments.map(text =>
    comment(`${field.name}: ${text}`),
  )
  if (converted.schema.kind === 'raw' && converted.schema.text === '') {
    // nothing to declare: the comments say why
    return {name: field.name, entries, form: new Form()}
  }
  const form = converted.form
  if (validation.rest) {
    form.studio.set('validation', validation.rest)
  }
  if (validation.unanalyzed) {
    entries.push(
      comment(
        `${field.name}: its validation could not be read, so the field may be required`,
      ),
    )
  }
  entries.push(
    property(
      field.name,
      validation.required
        ? converted.schema
        : call('optional', converted.schema),
    ),
  )
  return {name: field.name, entries, form}
}

interface TypeOptions {
  site: 'field' | 'member'
  /** `number()` constraints from the validation */
  constraints?: Entry[]
  annotations?: Entry[]
}

/** Nothing to declare: the comments say why */
const NOTHING = raw('')

const OPAQUE_TYPES = new Set(['reference', 'image', 'file', 'geopoint'])

/**
 * A field or array member's type, with the form entries that come with it.
 * Fields with a type that has no typed counterpart, and the rest of what a
 * field can say, are reported in `comments`.
 */
function convertType(
  def: Def,
  context: Context,
  options: TypeOptions,
): Converted {
  const converted = convertTypeOnly(def, context, options)
  if (options.site === 'field') {
    readCommonForm(def, converted.form, {
      initialValue: supportsInitialValue(converted.schema),
    })
  }
  return converted
}

function convertTypeOnly(
  def: Def,
  context: Context,
  {constraints = [], annotations = []}: TypeOptions,
): Converted {
  const form = new Form()
  const comments: string[] = []
  const type: unknown = def.type
  const named = typeof type === 'string' ? context.named.get(type) : undefined
  const options: Options = {...def.options}

  if (named) {
    if (named.def.type === 'document') {
      return {
        schema: NOTHING,
        form,
        comments: [
          `a document type ("${named.name}") can't be a field type; use a reference`,
        ],
      }
    }
    if (annotations.length > 0) {
      comments.push(
        'its annotations (deprecated, or the title of an image or file field) are not converted on a field of a named type',
      )
    }
    if (!context.converting.has(named.name)) {
      form.inherit(convertNamed(named, context).form)
    }
    copyUnknownProperties(def, form, [], options)
    return {schema: ref(named.name), form, comments}
  }
  if (typeof type !== 'string') {
    return {
      schema: NOTHING,
      form,
      comments: [`a definition without a type: ${brief(def)}`],
    }
  }

  let schema: Code
  if (Array.isArray(options.list) && type in BUILT_IN_PRIMITIVES) {
    const hasLayout =
      options.layout === 'radio' || options.layout === 'dropdown'
    schema = enumCode(options.list, form, annotations, comments, !hasLayout)
    delete options.list
    if (hasLayout) {
      form.props.set('layout', literal(options.layout))
      delete options.layout
    }
    if (type !== 'string' && type !== 'number') {
      form.studio.set('type', literal(type))
    }
  } else if (type in BUILT_IN_PRIMITIVES) {
    const creator = BUILT_IN_PRIMITIVES[type]!
    if (creator === 'number') {
      const settings = [...constraints, ...annotations]
      schema =
        settings.length > 0 ? call('number', object(settings)) : call('number')
    } else {
      schema = annotate(call(creator), annotations)
    }
    if (type === 'text') form.props.set('multiline', literal(true))
    if (type === 'url' || type === 'email') {
      form.studio.set('type', literal(type))
    }
  } else if (type === 'slug') {
    schema = annotate(
      call(
        'object',
        shape([
          property('_type', call('literal', literal('slug'))),
          property('current', call('string')),
        ]),
      ),
      annotations,
    )
    form.studio.set('type', literal('slug'))
  } else if (type === 'geopoint') {
    schema = annotate(call('geopoint'), annotations)
  } else if (type === 'object') {
    const converted = convertObjectType(def, context, {kind: 'inline'})
    schema = annotate(converted.schema, annotations)
    form.inherit(converted.form)
    return {schema, form, comments: [...comments, ...converted.comments]}
  } else if (type === 'image' || type === 'file') {
    const fields = (def.fields ?? []) as Def[]
    const entries: Entry[] = []
    for (const field of fields) {
      // a form can't describe the fields of an image or file yet: their
      // title and description become annotations
      const converted = convertField(field, context, {
        titlesAsAnnotations: true,
      })
      entries.push(...converted.entries)
      if (!converted.form.isEmpty) {
        comments.push(
          `the form of ${type} field "${converted.name}" is not converted: a form can't describe the fields of an ${type} yet`,
        )
      }
    }
    schema =
      entries.length > 0 || annotations.length > 0
        ? call(type, ...annotationArgs(shape(entries), annotations))
        : call(type)
  } else if (type === 'reference') {
    const converted = referenceCode(def, context, annotations, comments)
    if (!converted) {
      return {
        schema: NOTHING,
        form,
        comments: [...comments, 'a reference without document types in `to`'],
      }
    }
    schema = converted
  } else if (type === 'array') {
    return arrayType(def, context, annotations, options)
  } else if (type === 'block') {
    // a field's name is not a type name
    schema = annotate(
      blockCode({...def, name: undefined}, context, comments),
      annotations,
    )
  } else if (type in UNSUPPORTED) {
    return {
      schema: NOTHING,
      form,
      comments: [`"${type}" is not converted: ${UNSUPPORTED[type]}`],
    }
  } else if (type === 'document') {
    return {
      schema: NOTHING,
      form,
      comments: ['an inline document is not converted'],
    }
  } else {
    return {
      schema: NOTHING,
      form,
      comments: [
        `"${type}" is not converted: it is not a built-in type or one of the given types, from a plugin perhaps`,
      ],
    }
  }
  copyUnknownProperties(def, form, [], options)
  return {schema, form, comments}
}

/**
 * Reads the form properties fields and members share: title, description,
 * hidden, readOnly, group, fieldset and initialValue
 */
function readCommonForm(
  def: Def,
  form: Form,
  {initialValue}: {initialValue: boolean},
) {
  for (const name of ['title', 'description'] as const) {
    if (typeof def[name] === 'string') form.props.set(name, literal(def[name]))
    else if (def[name] !== undefined) form.studio.set(name, literal(def[name]))
  }
  if (def.hidden !== undefined) form.props.set('hidden', literal(def.hidden))
  if (def.readOnly !== undefined) {
    form.props.set('readonly', literal(def.readOnly))
  }
  if (def.group !== undefined) form.props.set('group', literal(def.group))
  if (def.fieldset !== undefined) {
    form.props.set('fieldset', literal(def.fieldset))
  }
  if (def.initialValue !== undefined) {
    if (initialValue && typeof def.initialValue !== 'function') {
      form.props.set('initialValue', literal(def.initialValue))
    } else {
      form.studio.set('initialValue', literal(def.initialValue))
    }
  }
}

/** Whether a form can give the schema an `initialValue` */
function supportsInitialValue(schema: Code): boolean {
  if (schema.kind !== 'call') return false
  const creator = schema.callee.slice('s.'.length)
  if (creator === 'array') {
    const [element] = schema.args
    return element?.kind === 'call' && supportsInitialValue(element)
  }
  return [
    'string',
    'number',
    'boolean',
    'date',
    'dateTime',
    'literal',
    'enum',
  ].includes(creator)
}

/**
 * Properties the converter doesn't read become `studio` overrides, and so do
 * the options it hasn't used. Components are left out with a comment: their
 * source refers to imports the generated code doesn't have.
 */
function copyUnknownProperties(
  def: Def,
  form: Form,
  read: string[],
  options: Options = def.options,
) {
  const components: string[] = []
  for (const [name, value] of Object.entries(def)) {
    if (
      FIELD_PROPERTIES.has(name) ||
      read.includes(name) ||
      value === undefined
    ) {
      continue
    }
    if (COMPONENT_PROPERTIES.has(name)) {
      components.push(name)
      continue
    }
    form.studio.set(name, literal(value))
  }
  if (
    options &&
    typeof options === 'object' &&
    Object.keys(options).length > 0
  ) {
    form.studio.set('options', literal(options))
  }
  if (components.length > 0) {
    form.comments.push(
      `Not converted: ${components.join(', ')}. Add with studio: {${components.join(', ')}}`,
    )
  }
}

/**
 * `options.list` as an `enum()`. A list of plain values, without titles, is a
 * `literal()` or a `union()` of them instead, which is how `toStudioSchema()`
 * writes those; only an `enum()` can have a layout in the form.
 * @param canBeUnion - the form has no layout for the list
 */
function enumCode(
  list: unknown[],
  form: Form,
  annotations: Entry[],
  comments: string[],
  canBeUnion: boolean,
): Code {
  const items = list.map(item =>
    typeof item === 'object' && item !== null
      ? {title: (item as Def).title, value: (item as Def).value}
      : {title: undefined, value: item},
  )
  const none = items.find(item => item.value === undefined)
  if (none && typeof none.title === 'string') {
    form.props.set('none', object([property('title', literal(none.title))]))
  }
  const values = items.filter(
    (item): item is {title: unknown; value: string | number} =>
      typeof item.value === 'string' || typeof item.value === 'number',
  )
  if (values.length < items.length - (none ? 1 : 0)) {
    comments.push('list values that are not strings or numbers are left out')
  }
  const isPlain = list.every(item => typeof item !== 'object' || item === null)
  if (isPlain && values.length === 1) {
    return annotate(call('literal', literal(values[0]!.value)), annotations)
  }
  if (isPlain && canBeUnion && values.length > 1) {
    const literals = values.map(({value}) => call('literal', literal(value)))
    return annotate(call('union', array(literals)), annotations)
  }
  const allStrings = values.every(item => typeof item.value === 'string')
  const titles: Entry[] = []
  for (const {title, value} of values) {
    if (typeof title === 'string' && title !== String(value)) {
      titles.push(
        property(String(value), object([property('title', literal(title))])),
      )
    }
  }
  if (titles.length > 0) form.props.set('types', object(titles))
  const enumArg = allStrings
    ? literal(values.map(item => item.value))
    : object(
        values.map(item => property(String(item.value), literal(item.value))),
      )
  return annotate(call('enum', enumArg), annotations)
}

function referenceCode(
  def: Def,
  context: Context,
  annotations: Entry[],
  comments: string[],
): Code | undefined {
  const to = [def.to ?? []].flat() as Def[]
  const targets = [
    ...new Set(
      to
        .map(target => target?.type)
        .filter((type): type is string => typeof type === 'string'),
    ),
  ]
  const refs = targets.flatMap(type => {
    const named = context.named.get(type)
    if (named && named.def.type !== 'document') {
      comments.push(
        `reference target "${type}" is not converted: a reference can only point to documents`,
      )
      return []
    }
    if (!named && !context.stubs.has(type)) {
      // a stub keeps the reference typed by the target's `_type`
      context.stubs.set(type, constName(type, context))
    }
    return [ref(type)]
  })
  if (refs.length === 0) return undefined
  return call(
    'reference',
    ...annotationArgs(
      refs.length === 1 ? refs[0]! : call('union', array(refs)),
      annotations,
    ),
  )
}

function arrayType(
  def: Def,
  context: Context,
  annotations: Entry[],
  options: Options,
): Converted {
  const form = new Form()
  const comments: string[] = []
  const members = ((def.of ?? []) as Def[]).map(member =>
    convertMember(member, context),
  )
  for (const member of members) {
    comments.push(...member.comments)
  }
  const converted = members.filter(member => member.schema !== NOTHING)
  if (converted.length === 0) {
    return {
      schema: NOTHING,
      form,
      comments: [...comments, 'an array without members that can be converted'],
    }
  }
  const objects = converted.filter(member => member.kind !== 'primitive')
  const primitives = converted.filter(member => member.kind === 'primitive')
  let kept = converted
  if (objects.length > 0 && primitives.length > 0) {
    comments.push(
      'an array of both objects and primitive values is not allowed; the primitive members are left out',
    )
    kept = objects
  }

  const blocks = kept.filter(member => member.kind === 'block')
  let element: Code
  if (blocks.length === 1 && kept.length > 1) {
    const elements = kept.filter(member => member.kind !== 'block')
    element = call(
      'portableText',
      object([
        property('block', blocks[0]!.schema),
        property(
          'element',
          elements.length === 1
            ? elements[0]!.schema
            : call('union', array(elements.map(m => m.schema))),
        ),
      ]),
    )
  } else {
    element =
      kept.length === 1
        ? kept[0]!.schema
        : call('union', array(kept.map(m => m.schema)))
  }

  // portableText() is the array
  const schema =
    element.kind === 'call' && element.callee === 's.portableText'
      ? annotate(element, annotations)
      : call('array', ...annotationArgs(element, annotations))

  if (typeof options.sortable === 'boolean') {
    form.props.set('draggable', literal(options.sortable))
    delete options.sortable
  }
  const itemForms: Entry[] = []
  for (const member of kept) {
    if (member.form.isEmpty) continue
    if (member.kind === 'object' && member.typeName !== undefined) {
      itemForms.push(property(member.typeName, object(member.form.entries())))
    } else if (member.kind === 'object') {
      // the only member, without a `_type`
      form.props.set('item', object(member.form.entries()))
    } else if (member.kind === 'primitive' && kept.length === 1) {
      // the form of a primitive item only has a title
      const title = member.form.props.get('title')
      if (title) form.props.set('item', object([property('title', title)]))
      if (
        member.form.props.size > (title ? 1 : 0) ||
        member.form.studio.size > 0
      ) {
        comments.push(
          'the form of a primitive array item can only have a title; the rest is not converted',
        )
      }
    } else {
      comments.push(
        `${member.label}: its form is not converted, a form can't describe it yet`,
      )
    }
  }
  if (itemForms.length > 0) form.props.set('items', object(itemForms))
  copyUnknownProperties(def, form, [], options)
  return {schema, form, comments}
}

/** One member of an array's `of` */
function convertMember(def: Def, context: Context): Member {
  const type: unknown = def?.type
  const named = typeof type === 'string' ? context.named.get(type) : undefined
  const prefix = `array member ${typeof def?.name === 'string' ? `"${def.name}"` : `of type "${String(type)}"`}`
  if (named) {
    const namedType: string = named.def.type
    if (namedType === 'document' || namedType === 'array') {
      return {
        ...nothing(prefix),
        comments: [
          namedType === 'document'
            ? `${prefix}: a document type can't be an array member; use a reference`
            : `${prefix}: an array can't be an array member`,
        ],
      }
    }
    const converted = convertType(def, context, {site: 'member'})
    readMemberForm(def, converted.form)
    const isObject = namedType === 'object'
    if (def.name !== undefined && def.name !== named.name) {
      converted.comments.push(
        `${prefix}: stored with _type "${named.name}", not its own name`,
      )
    }
    return {
      ...converted,
      schema: asElement(converted.schema, context),
      typeName: isObject ? named.name : undefined,
      kind: isObject
        ? 'object'
        : OPAQUE_TYPES.has(namedType)
          ? 'opaque'
          : 'primitive',
      label: prefix,
    }
  }
  if (type === 'object') {
    // Studio stores an inline object member with its name as `_type`; one
    // without a name is the array's only member, and needs none
    const converted = convertObjectType(def, context, {
      typeName: typeof def.name === 'string' ? def.name : undefined,
      kind: 'inline',
    })
    readMemberForm(def, converted.form)
    return {...converted, typeName: def.name, kind: 'object', label: prefix}
  }
  if (type === 'block') {
    const comments: string[] = []
    return {
      schema: blockCode(def, context, comments),
      form: new Form(),
      comments,
      typeName: typeof def.name === 'string' ? def.name : 'block',
      kind: 'block',
      label: prefix,
    }
  }
  const converted = convertType(def, context, {site: 'member'})
  readMemberForm(def, converted.form)
  const isOpaque = OPAQUE_TYPES.has(type as string)
  const isObject = type === 'slug'
  if (
    (isOpaque || isObject) &&
    typeof def.name === 'string' &&
    def.name !== type
  ) {
    converted.comments.push(
      `${prefix}: stored with _type "${String(type)}" in the typed schema`,
    )
  }
  return {
    ...converted,
    schema: asElement(converted.schema, context),
    comments: converted.comments.map(text =>
      text.startsWith('array member') ? text : `${prefix}: ${text}`,
    ),
    typeName: isOpaque || isObject ? (type as string) : undefined,
    kind: isObject ? 'object' : isOpaque ? 'opaque' : 'primitive',
    label: prefix,
  }
}

/**
 * An `enum()` can't be an array element: as one, or as a reference to a named
 * type that is one, it becomes a union of literals
 */
function asElement(schema: Code, context: Context): Code {
  const target =
    schema.kind === 'ref'
      ? context.named.get(schema.type)!.converted?.schema
      : schema
  if (target?.kind !== 'call' || target.callee !== 's.enum') return schema
  const [values] = target.args
  // `enumCode` writes the values as an array, or an object of properties
  const literals =
    values!.kind === 'array'
      ? values!.items
      : (values as {entries: {value: Code}[]}).entries.map(({value}) => value)
  return call('union', array(literals.map(value => call('literal', value))))
}

function nothing(label: string): Member {
  return {
    schema: NOTHING,
    form: new Form(),
    comments: [],
    typeName: undefined,
    kind: 'primitive',
    label,
  }
}

/** Array members only have a title in the form */
function readMemberForm(def: Def, form: Form) {
  if (typeof def.title === 'string') form.props.set('title', literal(def.title))
  for (const name of ['hidden', 'readOnly', 'initialValue', 'validation']) {
    if (def[name] !== undefined) form.studio.set(name, literal(def[name]))
  }
}

/**
 * A Studio block as `block()`. Its `styles`, `lists` and `marks.decorators`
 * become unions of their values, `marks.annotations` the annotation types and
 * `of` the inline types. A member of `of` named `span` is read as the span
 * itself, the way `toClassicSchema()` wrote it up to 0.7: its `marks` list
 * gives the decorators.
 */
function blockCode(def: Def, context: Context, comments: string[]): Code {
  const options: Entry[] = []
  if (typeof def.name === 'string' && def.name !== 'block') {
    options.push(property('_type', call('literal', literal(def.name))))
  }
  let titled = false
  const valuesOf = (list: unknown): Code | undefined => {
    if (!Array.isArray(list)) return undefined
    const values = list
      .map(item => {
        const value =
          typeof item === 'object' && item !== null ? item.value : item
        if (
          typeof item === 'object' &&
          item?.title !== undefined &&
          item.title !== value
        ) {
          titled = true
        }
        return value
      })
      .filter((value): value is string => typeof value === 'string')
    if (values.length === 0) return undefined
    const literals = values.map(value => call('literal', literal(value)))
    return literals.length === 1 ? literals[0]! : call('union', array(literals))
  }

  const inline: Code[] = []
  let decorators: Code | undefined = valuesOf(def.marks?.decorators)
  for (const member of (def.of ?? []) as Def[]) {
    if (member?.type === 'object' && member.name === 'span') {
      const marks = ((member.fields ?? []) as Def[]).find(
        field => field?.name === 'marks',
      )
      decorators ??= valuesOf(
        ((marks?.of ?? []) as Def[]).flatMap(item => item?.options?.list ?? []),
      )
      continue
    }
    const converted = convertMember(member, context)
    comments.push(...converted.comments)
    if (converted.schema === NOTHING) continue
    if (converted.kind !== 'object' && converted.kind !== 'opaque') {
      comments.push(
        `block member of type "${String(member?.type)}" is not converted: inline members must be objects`,
      )
      continue
    }
    inline.push(converted.schema)
  }

  const annotations: Code[] = []
  for (const annotation of (def.marks?.annotations ?? []) as Def[]) {
    const converted = convertMember(annotation, context)
    comments.push(...converted.comments)
    if (converted.schema !== NOTHING && converted.kind !== 'primitive') {
      annotations.push(converted.schema)
    }
  }

  const style = valuesOf(def.styles)
  if (style) options.push(property('style', style))
  const list = valuesOf(def.lists)
  if (list) options.push(property('list', list))
  if (decorators) options.push(property('decorator', decorators))
  if (annotations.length > 0) {
    options.push(
      property(
        'annotation',
        annotations.length === 1
          ? annotations[0]!
          : call('union', array(annotations)),
      ),
    )
  }
  if (inline.length > 0) {
    options.push(
      property(
        'inline',
        inline.length === 1 ? inline[0]! : call('union', array(inline)),
      ),
    )
  }
  if (titled) {
    comments.push(
      'titles of block styles, lists and decorators are not converted',
    )
  }
  return call('block', object(options))
}

function groupsCode(groups: Def[], form: Form): Code {
  if (groups.some(group => group?.icon !== undefined)) {
    form.comments.push('Not converted: group icons')
  }
  return literal(groups.map(({icon: _icon, ...group}) => group))
}

/** Studio fieldsets have their display settings in `options` */
function fieldsetsCode(fieldsets: Def[]): Code {
  return literal(
    fieldsets.map(({options, ...fieldset}) => ({
      ...fieldset,
      ...(options?.collapsible !== undefined && {
        collapsible: options.collapsible,
      }),
      ...(options?.collapsed !== undefined && {collapsed: options.collapsed}),
      ...(options?.columns !== undefined && {columns: options.columns}),
    })),
  )
}

function previewCode(preview: Def, form: Form): Code {
  const {component, ...rest} = preview
  if (component !== undefined) {
    form.comments.push('Not converted: preview.component')
  }
  return literal(rest)
}

/** Adds annotations to a creator call that takes them as its last argument */
function annotate(code: Code, annotations: Entry[]): Code {
  if (annotations.length === 0 || code.kind !== 'call') return code
  const creator = code.callee.slice('s.'.length)
  // creators that take a value before their annotations
  const takesValue = ![
    'string',
    'boolean',
    'date',
    'dateTime',
    'geopoint',
  ].includes(creator)
  const [first = object([])] = code.args
  return {
    ...code,
    args: takesValue ? [first, object(annotations)] : [object(annotations)],
  }
}

function annotationArgs(first: Code, annotations: Entry[]): Code[] {
  return annotations.length > 0 ? [first, object(annotations)] : [first]
}

/** A PascalCase const name for a type name, unique in the module */
function constName(typeName: string, context: Context): string {
  let name = typeName
    .split(/[^A-Za-z0-9_$]+/)
    .filter(Boolean)
    .map(part => part[0]!.toUpperCase() + part.slice(1))
    .join('')
  if (name === '' || /^\d/.test(name)) name = `Type${name}`
  if (RESERVED.has(name)) name = `${name}Type`
  let unique = name
  for (let n = 2; context.usedNames.has(unique); n++) unique = `${name}${n}`
  context.usedNames.add(unique)
  return unique
}

function lowerFirst(name: string) {
  return name[0]!.toLowerCase() + name.slice(1)
}

function brief(value: unknown) {
  const text = JSON.stringify(value) ?? String(value)
  return text.length > 60 ? `${text.slice(0, 57)}...` : text
}
