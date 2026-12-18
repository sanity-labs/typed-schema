import {
  type ArraySchema,
  type AssetSchema,
  type BlockSchema,
  type BooleanSchema,
  type DateSchema,
  type DateTimeSchema,
  type DocumentSchema,
  type EnumSchema,
  type Infer,
  type LazySchema,
  type LiteralSchema,
  type NeverSchema,
  type NumberSchema,
  type ObjectArraySchema,
  type ObjectLikeSchema,
  type ObjectSchema,
  type ObjectShape,
  type ObjectUnionSchema,
  type OptionalSchema,
  type OutputOf,
  type PrimitiveArraySchema,
  type PrimitiveSchema,
  type PrimitiveUnionSchema,
  type ReferenceSchema,
  type Schema,
  type StringSchema,
  type TypedObjectSchema,
} from '../defs'

/**
 * Classic Studio properties copied onto the generated definition as they are:
 * `components`, `options`, `validation`, a custom `type`. For what the form
 * vocabulary has no word for yet.
 */
export type StudioOverrides = {readonly [property: string]: unknown}

/** What a `hidden` or `readonly` callback is called with */
export type FieldContext<Parent = unknown> = {
  /** The object the field is in, as far as it has been filled in */
  parent: Partial<Parent> | undefined
  document: {readonly [field: string]: unknown} | undefined
  value: unknown
}

export type Conditional<Parent = unknown> =
  | boolean
  | ((context: FieldContext<Parent>) => boolean)

export type CommonFormOptions<Parent = unknown> = {
  /** Overrides the schema's `title` annotation */
  title?: string
  /** Overrides the schema's `description` annotation */
  description?: string
  readonly?: Conditional<Parent>
  hidden?: Conditional<Parent>
  /** A group, or groups, declared in `groups` on the enclosing form */
  group?: string | string[]
  /** A fieldset declared in `fieldsets` on the enclosing form */
  fieldset?: string
  studio?: StudioOverrides
}

type WithInitialValue<T extends Schema> = {initialValue?: Infer<T>}

export type GroupDef = {
  name: string
  title?: string
  default?: boolean
}

export type FieldsetDef = {
  name: string
  title?: string
  description?: string
  collapsible?: boolean
  collapsed?: boolean
  columns?: number
}

export type PreviewValue = {
  title?: unknown
  subtitle?: unknown
  description?: unknown
  media?: unknown
}

export type PreviewDef = {
  /** Selection key to field path, e.g. `{home: 'home.name'}` */
  select?: {[key: string]: string}
  prepare?: (selection: any) => PreviewValue
}

type Geopoint = {
  typeName: 'object'
  shape: {_type: LiteralSchema<'geopoint'>}
}

export type FieldDef<T extends Schema, Parent = unknown> =
  T extends OptionalSchema<infer Inner extends Schema>
    ? FieldDef<Inner, Parent>
    : T extends LazySchema<infer Inner extends Schema>
      ? FieldDef<Inner, Parent>
      : T extends Geopoint
        ? CommonFormOptions<Parent>
        : T extends ObjectSchema
          ? ObjectFormDef<T, Parent>
          : T extends ArraySchema<any>
            ? ArrayFormDef<T, Parent>
            : T extends StringSchema
              ? StringFormDef<T, Parent>
              : T extends
                    | NumberSchema
                    | BooleanSchema
                    | DateSchema
                    | DateTimeSchema
                    | LiteralSchema
                ? CommonFormOptions<Parent> & WithInitialValue<T>
                : T extends EnumSchema
                  ? EnumFormDef<T, Parent>
                  : T extends ReferenceSchema<any> | AssetSchema
                    ? CommonFormOptions<Parent>
                    : T extends ObjectUnionSchema<
                          infer UnionTypes extends ObjectUnionMember
                        >
                      ? ObjectUnionFormDef<UnionTypes, Parent>
                      : T extends PrimitiveUnionSchema<infer UnionTypes>
                        ? PrimitiveUnionFormDef<UnionTypes, Parent>
                        : CommonFormOptions<Parent>

export type SystemFields =
  | '_type'
  | '_id'
  | '_createdAt'
  | '_updatedAt'
  | '_rev'
  | '_key'

export type FindTypeByName<
  Type extends ObjectLikeSchema | ObjectUnionSchema,
  SearchName extends string,
> =
  Type extends ObjectUnionSchema<infer S>
    ? S extends ObjectLikeSchema
      ? FindTypeByName<S, SearchName>
      : unknown
    : Type extends ObjectSchema<{_type: LiteralSchema<infer TName>}>
      ? SearchName extends TName
        ? Type
        : never
      : Type

export type UnpackShapes<Type extends ObjectLikeSchema | ObjectUnionSchema> =
  Type extends ObjectUnionSchema<infer O>
    ? O extends ObjectSchema
      ? UnpackShapes<O>
      : unknown
    : Type extends ObjectSchema<infer Shape>
      ? Shape
      : never

export type ExtractArrayItemTypeNames<T extends ObjectArraySchema> =
  UnpackShapes<T['element']>

export type Pluck<T, K extends keyof any> = K extends keyof T ? T[K] : never
export type GetType<T> =
  T extends LiteralSchema<infer Name>
    ? Name extends string
      ? Name
      : never
    : never

export type ArrayItemTypeNames<T extends ObjectArraySchema<any>> = GetType<
  Pluck<ExtractArrayItemTypeNames<T>, '_type'>
>

export type ArrayTypeMap<T extends ObjectArraySchema> = {
  [Name in ArrayItemTypeNames<T>]: FindTypeByName<T['element'], Name>
}

/** The element schema as it was given to `array()`, without `_key` */
type UnkeyedElement<T extends ObjectArraySchema> = T['element'] extends {
  readonly unkeyed: infer Unkeyed extends Schema
}
  ? Unkeyed
  : T['element']

export type ObjectArrayFormDef<
  T extends ObjectArraySchema,
  Parent = unknown,
> = CommonFormOptions<Parent> & {
  draggable?: boolean
} & ([ArrayItemTypeNames<T>] extends [never]
    ? // items that have no `_type` to tell them apart by
      {item?: FieldDef<UnkeyedElement<T>>}
    : {
        items?: {
          [Name in keyof ArrayTypeMap<T>]?: ArrayTypeMap<T>[Name] extends Schema
            ? FieldDef<ArrayTypeMap<T>[Name]>
            : never
        }
      })

type ObjectUnionMember =
  | TypedObjectSchema
  | ReferenceSchema
  | BlockSchema
  | AssetSchema
  | NeverSchema

export type ObjectUnionFormDef<
  T extends ObjectUnionMember,
  Parent = unknown,
> = CommonFormOptions<Parent> & {
  types?: {
    [Name in GetType<Exclude<T, NeverSchema>['shape']['_type']>]?: FieldDef<
      Extract<FindTypeByName<Exclude<T, NeverSchema>, Name>, Schema>
    >
  }
}

export type PrimitiveUnionFormDef<
  T extends PrimitiveSchema | LiteralSchema | NeverSchema,
  Parent = unknown,
> = CommonFormOptions<Parent> &
  ([GetType<T>] extends [never]
    ? unknown
    : {types?: {[Name in GetType<T>]?: {title?: string}}})

export type PrimitiveArrayFormDef<
  T extends PrimitiveArraySchema,
  Parent = unknown,
> = CommonFormOptions<Parent> &
  WithInitialValue<T> & {
    draggable?: boolean
    item?: {title?: string}
  }

export type StringFormDef<
  T extends StringSchema,
  Parent = unknown,
> = CommonFormOptions<Parent> &
  WithInitialValue<T> & {
    multiline?: boolean
  }

export type EnumFormDef<
  T extends EnumSchema,
  Parent = unknown,
> = CommonFormOptions<Parent> &
  WithInitialValue<T> & {
    layout?: 'dropdown' | 'radio'
    /**
     * Per enum key. A value is titled by its key unless given a title here,
     * and offered by the input unless hidden here.
     */
    types?: {[Key in keyof T['enum']]?: {title?: string; hidden?: boolean}}
    /** For an optional field: the choice with no value, listed first */
    none?: {title: string}
  }

export type ArrayFormDef<
  T extends ArraySchema<any>,
  Parent = unknown,
> = T extends ObjectArraySchema
  ? ObjectArrayFormDef<T, Parent>
  : T extends PrimitiveArraySchema
    ? PrimitiveArrayFormDef<T, Parent>
    : never

/** Options per field. A field without an entry is shown with its defaults. */
type FieldDefs<T extends Schema & {shape: ObjectShape}> = Omit<
  {[Key in keyof T['shape']]?: FieldDef<T['shape'][Key], OutputOf<T>>},
  SystemFields
>

type ObjectFormOptions = {
  groups?: GroupDef[]
  fieldsets?: FieldsetDef[]
  preview?: PreviewDef
}

export type ObjectFormDef<
  T extends ObjectSchema,
  Parent = unknown,
> = CommonFormOptions<Parent> &
  ObjectFormOptions & {
    fields?: FieldDefs<T>
  }

export type DocumentFormDef<T extends DocumentSchema> = Pick<
  CommonFormOptions,
  'title' | 'description' | 'studio'
> &
  ObjectFormOptions & {
    liveEdit?: boolean
    readonly?: boolean
    fields?: FieldDefs<T>
  }

export type FormDef<T extends Schema> = T extends DocumentSchema
  ? DocumentFormDef<T>
  : FieldDef<T>
