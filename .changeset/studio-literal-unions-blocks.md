---
'@sanity-labs/typed-schema': patch
---

`toStudioSchema()` now converts a `union()` of literals, as a field or an array item, to a string or number type that lists the literal values, instead of leaving the field out or using only the first value. Blocks keep their `style`, `list`, `decorator` and `annotation` options as Studio `styles`, `lists` and `marks`, and the span is no longer listed as an inline type. A block without `annotation` gets no annotations, where Studio would add a link annotation that the schema does not allow.
