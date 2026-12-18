---
'@sanity-labs/typed-schema': patch
---

`toStudioSchema()` now converts a field that is a `union()` of literals to a string or number field that lists the literal values, instead of leaving the field out. A field that is a `union()` of primitive types, such as `union([string(), number()])`, has no Studio field type: it is still left out, but now with a warning. An array of a primitive `union()` gets a member for each type instead of only the first, and literals become a member that lists their values. Blocks keep their `style`, `list`, `decorator` and `annotation` options as Studio `styles`, `lists` and `marks`, and the span is no longer listed as an inline type. A block without `annotation` gets no annotations, where Studio would add a link annotation that the schema does not allow.
