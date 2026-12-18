---
'@sanity-labs/typed-schema': minor
---

Add `defineForm()`, which says how a schema is presented in Studio: titles, groups, fieldsets, previews, initial values, hidden and read-only fields. Pass it to `toClassicSchema(schema, {form})`. `mergeClassicSchemas()` joins the types of several documents. `toClassicSchema()` now marks fields as required unless they are `optional()`, turns `number()` constraints into validation rules, converts `geopoint()`, and emits every object with a `_type` literal as a named type instead of inline.
