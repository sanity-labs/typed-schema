# Using a typed schema in Sanity Studio

`toStudioSchema(documentSchema, {locale?, fallback?})` converts a document schema to the array of schema type definitions a Studio config expects. It maps `title`, `description`, `deprecated` and `readOnly` from the [annotations](/guide/annotations) onto the Studio definitions, resolving translated text to `locale`, or to `fallback` when `locale` has no entry.

Fields are required unless they are `optional()`, and the constraints given to `number()` become validation rules. Every object with a `_type` literal becomes a named top-level type, referred to by its `_type`: Studio writes `_type` on a value only when its type has a name.

::: warning Not everything is converted
`toStudioSchema` does not emit the document types a `reference()` points to, or Portable Text styles, decorators and annotations. Treat the result as a starting point.
:::

`toStudioSchema()` throws on a recursive object type without a `_type` literal. An image or file can't become a named type, since its `_type` is always `image` or `file`, so a cycle through one must also pass through an object with a `_type` literal or a `reference()`.

```ts twoslash
// @filename: sanity.d.ts
declare module 'sanity' {
  export function defineConfig(config: {
    projectId: string
    dataset: string
    schema: {types: unknown[]}
  }): unknown
}
// @filename: sanity.config.ts
// ---cut---
import * as s from '@sanity-labs/typed-schema'
import {defineConfig} from 'sanity'

const Author = s.document({_type: s.literal('author'), name: s.string()})

type Author = s.Infer<typeof Author>

export default defineConfig({
  projectId: 'abc123',
  dataset: 'production',
  schema: {types: s.toStudioSchema(Author)},
})
```

## Forms

`defineForm(schema, form)` says how a schema is presented in Studio: titles, groups, fieldsets, previews, initial values, and which fields are hidden or read-only. It is checked against the schema, so a field the schema doesn't have, or an initial value of the wrong type, is a type error. A field without an entry is shown with its defaults, in schema order. Pass the form to `toStudioSchema()`:

```ts twoslash
import * as s from '@sanity-labs/typed-schema'

const Pet = s.document({
  _type: s.literal('pet'),
  name: s.string(),
  notes: s.optional(s.string()),
  chipped: s.boolean(),
  chipId: s.optional(s.string()),
})

const petForm = s.defineForm(Pet, {
  groups: [{name: 'health', title: 'Health'}],
  fields: {
    notes: {multiline: true},
    chipped: {group: 'health', initialValue: false},
    // `parent` is the pet as far as it is filled in
    chipId: {group: 'health', hidden: ({parent}) => !parent?.chipped},
  },
})

const types = s.toStudioSchema(Pet, {form: petForm})
```

In the [playground](/playground?example=form&tab=form), export a form as `form` and the Form tab shows it, filled in from the JSON.

For what the form has no option for yet, `studio` copies Studio properties onto the definition as they are: `components`, `options`, `validation` (added to the rules from the schema), or a `type` Studio already has, from a plugin for example.

When several documents use the same named object type, `mergeStudioSchemas(...)` joins their results and keeps one copy of it. It throws if two definitions with the same name differ, for example when one use of the type has a form and another doesn't.

[`examples/compat-studio`](https://github.com/sanity-labs/typed-schema/tree/main/examples/compat-studio) runs a Studio on it.

`toClassicSchema()` and `ToClassicSchemaOptions` are the old names of `toStudioSchema()` and `ToStudioSchemaOptions`. They still work but are deprecated.
