# Emotiona Rust and math instructions

The [root instructions](../../AGENTS.md) apply here too. These rules cover this folder and the Rust service in `apps/emotiona/api`.

- The Rust crates cover [game math and execution](core), [shared contracts](contract), the [HTTP service](../../apps/emotiona/api), and [export](export). The TypeScript [package reader](../shared/emotiona-consumer) is a shared library.
- For math or contract changes, trace the result through the affected Rust, API, and Studio paths, including replay or export when affected.
- For changes to payout calculations, weights, or replay, check known inputs against independently derived expected results. See the [symbol model](../../docs/emotiona/symbol-model/README.md) for math and reference fixtures. For changes that produce export packages, reopen the package with the reader and apply the [required checks before download](../../docs/emotiona/studio-design/math.md#required-checks-before-download).
