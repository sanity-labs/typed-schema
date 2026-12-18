---
'@sanity-labs/typed-schema': patch
---

`parse()` accepts values that are a multiple of a fractional `step` in `number()`, such as `0.3` for `step: 0.1`. These were rejected before because of floating-point rounding.
