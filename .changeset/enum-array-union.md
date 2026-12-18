---
'@sanity-labs/typed-schema': minor
---

`enum()` can be an `array()` element and a member of a `union()` of primitives. `array(s.enum(['a', 'b']))` infers `('a' | 'b')[]`, and `toStudioSchema()` converts it to an array of strings or numbers with `options.list`.
