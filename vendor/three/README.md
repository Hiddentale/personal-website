# three.js r128 (vendored)

Served from this domain so the CSP can stay at `script-src 'self'`.

Source: npm package `three@0.128.0`
Integrity: `sha512-i0ap/E+OaSfzw7bD1TtYnPo3VEplkl70WX5fZqZnfZsE3k3aSFudqrrC9ldFZfYFkn1zwDmBcdGfiIm/hnbyZA==`

The folder layout mirrors the package so the files' relative imports resolve.

## Local modification

In `examples/jsm/**`, the bare specifier `from 'three'` is rewritten to
`from '../../../build/three.module.js'`. Bare specifiers need an inline import map,
which the CSP blocks. Repeat this rewrite when upgrading.
