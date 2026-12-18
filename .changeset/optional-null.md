---
'@sanity-labs/typed-schema': patch
---

An `optional()` field set to `null` now parses as missing instead of failing, so GROQ projections of fields a document doesn't have parse without `coalesce()`. The field is left out of the parsed value, so its type is unchanged.
