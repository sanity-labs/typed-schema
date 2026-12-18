import type * as classic from '@sanity/types'

import {
  isAssetSchema,
  isBlockSchema,
  isBooleanSchema,
  isDateSchema,
  isDateTimeSchema,
  isDocumentSchema,
  isDocumentUnionSchema,
  isEnumSchema,
  isLiteralSchema,
  isNeverSchema,
  isNumberSchema,
  isObjectArraySchema,
  isObjectLikeSchema,
  isObjectSchema,
  isObjectUnionSchema,
  isOptionalSchema,
  isPrimitiveArraySchema,
  isPrimitiveUnionSchema,
  isReferenceSchema,
  isStringSchema,
} from '../../asserters'
import {
  type AssetSchema,
  type BlockSchema,
  type DocumentSchema,
  type NumberConstraints,
  type ObjectArraySchema,
  type ObjectLikeSchema,
  type ObjectShape,
  type ObjectUnionSchema,
  type ReferenceSchema,
  type Schema,
} from '../../defs'
import {type FormDef} from '../../form/types'
import {
  type GetAnnotationsOptions,
  getAnnotations,
} from '../../helpers/annotations'
import {getLazySchema} from '../../helpers/getLazySchema'
import {listReferenceTargets} from '../../helpers/referenceTargets'

export type ToClassicSchemaOptions<S extends Schema = Schema> =
  GetAnnotationsOptions & {
    /** How the document is presented, from `defineForm()` */
    form?: FormDef<S>
  }

/**
 * A form definition as the converter reads it. `defineForm()` has checked it
 * against the schema, so here it is only looked up by key.
 */
type Def = {readonly [key: string]: any}

function isGeopointSchema(schema: Schema) {
  if (!isObjectSchema(schema)) return false
  const typeLiteral = schema.shape._type
  return (
    typeLiteral !== undefined &&
    isLiteralSchema(typeLiteral) &&
    typeLiteral.value === 'geopoint'
  )
}

/**
 * The classic field/type properties a schema's annotations map to
 * @param schema - the schema to read annotations from
 * @param options - which locale to resolve annotation text in
 */
function classicAnnotations(schema: Schema, options: GetAnnotationsOptions) {
  const annotations = getAnnotations(schema, options)
  if (!annotations) {
    return {}
  }
  return {
    ...(annotations.title !== undefined && {title: annotations.title}),
    ...(annotations.description !== undefined && {
      description: annotations.description,
    }),
    ...(annotations.deprecated !== undefined && {
      deprecated: {reason: annotations.deprecated},
    }),
    ...(annotations.readOnly !== undefined && {readOnly: annotations.readOnly}),
  }
}

/** The classic properties the form options shared by all types map to */
function classicFormOptions(def: Def | undefined) {
  if (!def) {
    return {}
  }
  return {
    ...(def.title !== undefined && {title: def.title}),
    ...(def.description !== undefined && {description: def.description}),
    ...(def.readonly !== undefined && {readOnly: def.readonly}),
    ...(def.hidden !== undefined && {hidden: def.hidden}),
    ...(def.group !== undefined && {group: def.group}),
    ...(def.fieldset !== undefined && {fieldset: def.fieldset}),
    ...(def.initialValue !== undefined && {initialValue: def.initialValue}),
  }
}

/** The classic properties the form options of objects and documents map to */
function classicObjectFormOptions(def: Def | undefined) {
  if (!def) {
    return {}
  }
  return {
    ...(def.groups !== undefined && {groups: def.groups}),
    ...(def.fieldsets !== undefined && {
      fieldsets: (def.fieldsets as Def[]).map(
        ({collapsible, collapsed, columns, ...fieldset}) => ({
          ...fieldset,
          ...((collapsible ?? collapsed ?? columns) !== undefined && {
            options: {collapsible, collapsed, columns},
          }),
        }),
      ),
    }),
    ...(def.preview !== undefined && {preview: def.preview}),
  }
}

/**
 * Copies `def.studio` onto a definition. `options` are merged rather than
 * replaced, and `validation` is left for {@link classicValidation} to combine
 * with what the schema requires.
 */
function withStudioOverrides<T extends object>(
  definition: T,
  def: Def | undefined,
): T {
  if (!def?.studio) {
    return definition
  }
  const {options, validation: _validation, ...overrides} = def.studio as Def
  return {
    ...definition,
    ...overrides,
    ...(options !== undefined && {
      options: {...(definition as Def).options, ...options},
    }),
  }
}

type Rule = any

function constrain(rule: Rule, constraints: NumberConstraints | undefined) {
  if (!constraints) {
    return rule
  }
  let constrained = rule
  if (constraints.min !== undefined) {
    constrained = constrained.min(constraints.min)
  }
  if (constraints.max !== undefined) {
    constrained = constrained.max(constraints.max)
  }
  if (constraints.gt !== undefined) {
    constrained = constrained.greaterThan(constraints.gt)
  }
  if (constraints.lt !== undefined) {
    constrained = constrained.lessThan(constraints.lt)
  }
  if (constraints.step === 1) {
    constrained = constrained.integer()
  }
  return constrained
}

/**
 * The `validation` of a field: required unless the schema is `optional()`,
 * within the constraints given to `number()`, and whatever `studio.validation`
 * adds
 */
function classicValidation(lazySchema: Schema, def: Def | undefined) {
  const schema = getLazySchema(lazySchema)
  const isRequired = !isOptionalSchema(schema)
  const type = isOptionalSchema(schema) ? getLazySchema(schema.type) : schema
  const constraints = isNumberSchema(type) ? type.constraints : undefined
  const custom = def?.studio?.validation as ((rule: Rule) => Rule) | undefined

  if (!isRequired && !constraints && !custom) {
    return {}
  }
  return {
    validation: (rule: Rule) => {
      const fromSchema = constrain(
        isRequired ? rule.required() : rule,
        constraints,
      )
      return custom ? [fromSchema, custom(rule)].flat() : fromSchema
    },
  }
}

// Untyped objects are keyed by identity. A `lazy()` that builds a new schema
// each time it resolves never repeats an identity, so past this depth the
// cycle is reported instead of overflowing the stack.
const MAX_DEPTH = 100

interface Context {
  /**
   * Objects with a `_type`, emitted as named top-level types after the
   * document and referred to by their `_type` name. Studio writes `_type`
   * on a value only when its type has a name.
   */
  hoisted: Map<
    string,
    {schema: ObjectLikeSchema; definition: classic.SchemaTypeDefinition}
  >
  /**
   * Object types currently being converted, outermost first. Typed objects
   * are matched by their `_type` name (`name`), other object-like types by
   * the schema. Identity is not enough for typed objects: `array()` copies
   * object elements to add `_key`, and `deepPartial` wraps getter fields in a
   * `lazy()` that builds a new schema on every resolution, so a cycle matched
   * by identity might never close.
   */
  converting: Array<{name: string | undefined; schema: ObjectLikeSchema}>
  /** `_type` names of object types found to contain themselves */
  recursive: Set<string>
  options: GetAnnotationsOptions
}

export function toClassicSchema<S extends DocumentSchema>(
  schema: S,
  options: ToClassicSchemaOptions<S> = {},
): classic.SchemaTypeDefinition[] {
  const typeLiteral = schema.shape._type

  if (
    !typeLiteral ||
    !isLiteralSchema(typeLiteral) ||
    typeof typeLiteral.value !== 'string'
  ) {
    throw new Error('Expected _type property of schema to be a string literal')
  }

  const {form, ...annotationOptions} = options
  const def = form as Def | undefined

  const context: Context = {
    hoisted: new Map(),
    converting: [],
    recursive: new Set(),
    options: annotationOptions,
  }
  const document = withStudioOverrides(
    {
      type: 'document',
      name: typeLiteral.value,
      ...classicAnnotations(schema, annotationOptions),
      ...(def?.title !== undefined && {title: def.title}),
      ...(def?.description !== undefined && {description: def.description}),
      ...(def?.liveEdit !== undefined && {liveEdit: def.liveEdit}),
      ...(def?.readonly !== undefined && {readOnly: def.readonly}),
      ...classicObjectFormOptions(def),
      fields: convertFields(schema.shape, context, def?.fields),
    },
    def,
  )
  return [
    document,
    ...[...context.hoisted.values()].map(({definition}) => definition),
  ]
}

function convertFields(shape: ObjectShape, context: Context, defs?: Def) {
  const names = Object.keys(shape).filter(
    fieldName => !fieldName.startsWith('_'),
  )
  if (defs) {
    const unknown = Object.keys(defs).filter(
      fieldName => !names.includes(fieldName),
    )
    if (unknown.length > 0) {
      throw new Error(
        `The form has fields the schema does not: ${unknown.join(', ')}`,
      )
    }
  }
  return names.flatMap(fieldName =>
    convertField(fieldName, shape[fieldName]!, context, defs?.[fieldName]),
  )
}

function convertItem(
  lazySchema: Schema,
  context: Context,
  def?: Def,
): classic.ArrayOfType | classic.ArrayOfType[] {
  const items = convertItemType(lazySchema, context, def)
  const annotations = classicAnnotations(lazySchema, context.options)
  return Array.isArray(items)
    ? items.map(item => ({...item, ...annotations}))
    : {...items, ...annotations}
}

/** The form definition of one member of an array, by its `_type` name */
function itemDef(
  schema: ObjectLikeSchema,
  def: Def | undefined,
): Def | undefined {
  if (!def) {
    return undefined
  }
  const typeLiteral = schema.shape._type
  const typeName =
    typeLiteral && isLiteralSchema(typeLiteral) ? typeLiteral.value : undefined
  return typeof typeName === 'string' && def.items?.[typeName] !== undefined
    ? def.items[typeName]
    : def.item
}

function convertItemType(
  lazySchema: Schema,
  context: Context,
  def?: Def,
): classic.ArrayOfType | classic.ArrayOfType[] {
  const schema = getLazySchema(lazySchema)
  if (isDocumentUnionSchema(schema)) {
    throw new Error(
      'A union() of documents can only be a reference() target in a classic schema, e.g. reference(union([Author, Book]))',
    )
  }
  if (isAssetSchema(schema)) {
    return assetToClassicSchema(schema, context) as classic.ArrayOfType
  }
  if (isBlockSchema(schema)) {
    return blockToClassicSchema(schema, context)
  }
  if (isPrimitiveUnionSchema(schema)) {
    // we don't support this currently in v3, so fallback to the first type
    const unionType = schema.union[0]
    if (!unionType) {
      throw new Error('Expected union schema to have at least one member type')
    }
    return convertItem(unionType, context)
  }
  if (isReferenceSchema(schema)) {
    return referenceToClassicSchema(schema)
  }
  if (isGeopointSchema(schema)) {
    return {type: 'geopoint'}
  }
  if (isObjectLikeSchema(schema)) {
    const item = itemDef(schema, def)
    return withStudioOverrides(
      {
        ...objectToClassicSchema(schema, context, schema.shape, item),
        ...classicFormOptions(item),
      },
      item,
    ) as classic.ArrayOfType
  }
  if (isLiteralSchema(schema)) {
    return {
      type: typeof schema.value,
      options: {
        list: [schema.value],
      },
    }
  }
  if (
    isStringSchema(schema) ||
    isBooleanSchema(schema) ||
    isNumberSchema(schema)
  ) {
    return {
      type: schema.typeName,
    }
  }
  if (isDateTimeSchema(schema)) {
    return {type: 'datetime'}
  }
  if (isDateSchema(schema)) {
    return {type: 'date'}
  }
  if (isNeverSchema(schema)) {
    return []
  }
  if (isObjectUnionSchema(schema)) {
    return schema.union.flatMap(unionType =>
      convertItem(unionType, context, def),
    )
  }
  throw new Error(`Unsupported schema type ${schema.typeName}`)
}

function convertField(
  fieldName: string,
  lazySchema: Schema,
  context: Context,
  def?: Def,
): classic.FieldDefinition | classic.FieldDefinition[] {
  const fields = convertFieldType(fieldName, lazySchema, context, def)
  const properties = {
    ...classicAnnotations(lazySchema, context.options),
    ...classicFormOptions(def),
    ...classicValidation(lazySchema, def),
  }
  return [fields]
    .flat()
    .map(field => withStudioOverrides({...field, ...properties}, def))
}

function convertFieldType(
  fieldName: string,
  lazySchema: Schema,
  context: Context,
  def?: Def,
): classic.FieldDefinition | classic.FieldDefinition[] {
  const schema = getLazySchema(lazySchema)
  if (isOptionalSchema(schema)) {
    return convertFieldType(fieldName, schema.type, context, def)
  }
  if (isDocumentUnionSchema(schema)) {
    throw new Error(
      'A union() of documents can only be a reference() target in a classic schema, e.g. reference(union([Author, Book]))',
    )
  }

  if (typeof def?.studio?.type === 'string') {
    // a type Studio already has, from a plugin for example
    return {name: fieldName, type: def.studio.type}
  }
  if (isGeopointSchema(schema)) {
    return {name: fieldName, type: 'geopoint'}
  }
  if (isObjectSchema(schema)) {
    return [
      {
        ...objectToClassicSchema(schema, context, schema.shape, def),
        name: fieldName,
      },
    ]
  }
  if (isLiteralSchema(schema)) {
    return [
      {
        name: fieldName,
        type: typeof schema.value,
        options: {
          list: [schema.value],
        },
      },
    ]
  }
  if (isReferenceSchema(schema)) {
    return {...referenceToClassicSchema(schema), name: fieldName}
  }
  if (isAssetSchema(schema)) {
    return {...assetToClassicSchema(schema, context), name: fieldName}
  }
  if (isDateTimeSchema(schema)) {
    return {name: fieldName, type: 'datetime'}
  }
  if (isDateSchema(schema)) {
    return {name: fieldName, type: 'date'}
  }
  if (isStringSchema(schema)) {
    return {name: fieldName, type: def?.multiline ? 'text' : 'string'}
  }
  if (isBooleanSchema(schema) || isNumberSchema(schema)) {
    return {
      name: fieldName,
      type: schema.typeName,
    }
  }
  if (isObjectArraySchema(schema) || isPrimitiveArraySchema(schema)) {
    return {
      name: fieldName,
      type: 'array',
      of: [convertItem(schema.element, context, def)]
        .flat()
        .map(item =>
          isPrimitiveArraySchema(schema) && def?.item
            ? {...item, ...classicFormOptions(def.item)}
            : item,
        ),
      ...(def?.draggable !== undefined && {
        options: {sortable: def.draggable},
      }),
    }
  }
  if (isEnumSchema(schema)) {
    const valueTypes = new Set(
      Object.values(schema.enum).map(value => typeof value),
    )
    if (valueTypes.size > 1) {
      // eslint-disable-next-line no-console
      console.warn(
        "Multiple types in enum is not backwards compatible, falling back to 'string' type.",
      )
    }

    const type = valueTypes.size === 1 ? [...valueTypes][0] : 'string'

    return {
      name: fieldName,
      type: type!,
      options: {
        list: [
          ...(def?.none ? [{title: def.none.title, value: undefined}] : []),
          ...Object.entries(schema.enum)
            .filter(([key]) => !def?.types?.[key]?.hidden)
            .map(([key, value]) => ({
              title: def?.types?.[key]?.title ?? key,
              value,
            })),
        ],
        ...(def?.layout !== undefined && {layout: def.layout}),
      },
    }
  }

  return []
}

/**
 * Converts an object-like schema to an inline classic definition, or, for a
 * typed object that contains itself, to `{type: <_type name>}` with the
 * definition hoisted to the top level. `shape` lets assets leave out their
 * system fields while keeping the schema's identity.
 */
function objectToClassicSchema<S extends ObjectLikeSchema>(
  schema: S,
  context: Context,
  shape: ObjectShape = schema.shape,
  def?: Def,
) {
  const typeLiteral = schema.shape._type

  const typeName =
    typeLiteral && isLiteralSchema(typeLiteral) ? typeLiteral.value : undefined

  // Only plain objects can become named top-level types: `image` and `file`
  // have the built-in type name as their `_type`, and so does a block's `span`
  const hoistableName =
    isObjectSchema(schema) &&
    typeof typeName === 'string' &&
    typeName !== 'span'
      ? typeName
      : undefined

  if (
    hoistableName !== undefined &&
    context.hoisted.get(hoistableName)?.schema === schema
  ) {
    return {type: hoistableName}
  }

  if (context.converting.length >= MAX_DEPTH) {
    throw new Error(
      `Cannot convert schema: objects are nested more than ${MAX_DEPTH} levels deep. A recursive object type needs a \`_type\` literal to become a named type`,
    )
  }
  if (hoistableName === undefined) {
    // An untyped object can't be referred to by name. Converting it again is
    // fine as long as the cycle passes through a typed object, which closes
    // it further in
    const previous = context.converting.findLastIndex(
      entry => entry.schema === schema,
    )
    if (
      previous !== -1 &&
      !context.converting
        .slice(previous)
        .some(entry => entry.name !== undefined)
    ) {
      throw new Error(
        isAssetSchema(schema)
          ? `Cannot convert recursive ${schema.typeName} schema: an image or file cannot become a named type, so the cycle must pass through an object with a \`_type\` literal or a reference()`
          : `Cannot convert recursive ${schema.typeName} schema: it needs a \`_type\` literal to become a named type`,
      )
    }
  } else {
    const cycleStart = context.converting.findIndex(
      entry => entry.name === hoistableName,
    )
    if (cycleStart !== -1) {
      // Copies of one type have the same fields; a different type that
      // shares the name is not recursion
      if (
        fieldNames(context.converting[cycleStart]!.schema) !==
        fieldNames(schema)
      ) {
        throw new Error(
          `Cannot convert schema: two different object types have the \`_type\` "${hoistableName}"`,
        )
      }
      for (const entry of context.converting.slice(cycleStart)) {
        if (entry.name !== undefined) {
          context.recursive.add(entry.name)
        }
      }
      return {type: hoistableName}
    }
  }

  context.converting.push({name: hoistableName, schema})
  const definition = {
    type: schema.typeName,
    name: typeName,
    ...classicAnnotations(schema, context.options),
    ...classicObjectFormOptions(def),
    fields: convertFields(shape, context, def?.fields),
  }
  context.converting.pop()

  if (hoistableName !== undefined) {
    const existing = context.hoisted.get(hoistableName)
    // `array()` and `deepPartial` produce several schema objects for the
    // same type; they are the same type if they convert the same
    if (existing && !isSameDefinition(existing.definition, definition)) {
      throw new Error(
        `Cannot convert schema: two different object types have the \`_type\` "${hoistableName}". If it is one type used twice, give both uses the same form`,
      )
    }
    context.hoisted.set(hoistableName, {
      schema,
      definition: definition as classic.SchemaTypeDefinition,
    })
    return {type: hoistableName}
  }
  return definition
}
/** Functions are compared by their source */
function isSameDefinition(a: unknown, b: unknown) {
  const serialize = (definition: unknown) =>
    JSON.stringify(definition, (_key, value: unknown) =>
      typeof value === 'function' ? String(value) : value,
    )
  return serialize(a) === serialize(b)
}

/**
 * Joins the results of several `toClassicSchema()` calls for a Studio config.
 * A named object type that more than one document uses is kept once.
 */
export function mergeClassicSchemas(
  ...schemas: classic.SchemaTypeDefinition[][]
): classic.SchemaTypeDefinition[] {
  const merged = new Map<string, classic.SchemaTypeDefinition>()
  for (const definition of schemas.flat()) {
    const existing = merged.get(definition.name)
    if (existing && !isSameDefinition(existing, definition)) {
      throw new Error(
        `Two different types are named "${definition.name}". If it is one type used by two documents, give both uses the same form`,
      )
    }
    merged.set(definition.name, existing ?? definition)
  }
  return [...merged.values()]
}

function fieldNames(schema: ObjectLikeSchema) {
  return Object.keys(schema.shape)
    .filter(fieldName => !fieldName.startsWith('_'))
    .sort()
    .join()
}

function referenceToClassicSchema(schema: ReferenceSchema) {
  const to = listReferenceTargets(schema.referenceType).map(target => {
    const referenceType = getLazySchema(target)
    if (!isDocumentSchema(referenceType)) {
      throw new Error(
        'References can only reference documents, not other types',
      )
    }
    const typeLiteral = referenceType.shape._type
    if (!isLiteralSchema(typeLiteral)) {
      throw new Error('References can only reference named document types')
    }
    return typeLiteral.value
  })
  const types = Array.from(new Set(to), type => ({type}))
  return {type: 'reference', to: types.length === 1 ? types[0] : types}
}
function blockToClassicSchema<S extends BlockSchema>(
  schema: S,
  context: Context,
) {
  const typeLiteral = schema.shape._type

  const typeName =
    typeLiteral && isLiteralSchema(typeLiteral) ? typeLiteral.value : undefined

  const {children} = schema.shape
  return {
    type: 'block',
    name: typeName,
    of: (
      (children as ObjectArraySchema).element as ObjectUnionSchema
    ).union.flatMap(u => convertItem(u, context)),
  }
}

function assetToClassicSchema<S extends AssetSchema>(
  schema: S,
  context: Context,
) {
  const systemFieldNames = ['asset']

  return objectToClassicSchema(
    schema,
    context,
    Object.fromEntries(
      Object.entries(schema.shape).filter(
        ([fieldName]) => !systemFieldNames.includes(fieldName),
      ),
    ),
  )
}
