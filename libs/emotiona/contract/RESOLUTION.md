# Resolving v1 Lines

The Rust `resolution::resolve_lines` and Studio `resolveLines` functions read authoring JSON and return a v1 executable snapshot with immutable mathematics, the stream version, canonical math and its SHA-256 digest. The digest serves as the ID for newly resolved snapshots. The [v1 Lines vectors](tests/fixtures/lines-v1.json) keep their original definition, snapshot and round IDs. Historical rounds continue to use their original snapshot IDs.

## Authoring input

The root object requires `version` and `streamVersion` (both 1), `evaluatorVersion` (1 for cyclic Lines or 3 for independent Lines), `id` (definition ID), `modeId` (selected mode) and `modes`. Optional `presentation` has string fields `label` and `layout` of at most 1,024 UTF-8 bytes each. Optional `targetHash` is a 64-character lowercase hexadecimal digest supplied by the caller. The resolver returns both metadata fields separately from the executable snapshot.

Each mode has an `id` and optional `parent`, `symbols`, `strips`, `independentWeights`, `lines` and `awards`. Omission or JSON null inherits the nearest defined collection. A mode can specify one source. The nearest mode with either source defines the complete active source, including when it replaces a different source type from an ancestor. The independent source supplies one or more `[symbolId, weight]` pairs with unique enabled IDs and integer weights from 1 to 60. Omit a symbol to give it zero draw probability. Mode IDs are unique across the document. Every parent reference must exist and the entire inheritance graph must be acyclic. The resolver validates the effective mathematics of the selected mode. Abstract or unselected profiles may leave collections unresolved.

The effective `symbols`, `strips` and `lines` use the [v1 Lines definition](tests/fixtures/lines-v1.json) shape. Award entries have `symbolId`, `count`, `amount` and `quantize`. The 5×3 window uses five nonempty cyclic strips, including strips shorter than three stops. Every stop and award refers to a defined symbol, line rows are 0 through 2, and counts are 1 through 5. Reject duplicate symbol IDs, line IDs, line geometries and award keys (symbol ID and count). Definition, mode, symbol and line IDs use 1 to 64 ASCII letters, digits, underscores, periods or hyphens.

The input limit is 256 KiB of UTF-8. Cap collections at 32 modes, 128 symbols, 4,096 stops per strip, 243 lines and 640 awards. A chain permits at most 16 modes, inclusive. Check collection and expression limits before copying the effective configuration or evaluating an expression.

Both entry points consume raw JSON text. Reject duplicate member names after JSON unescaping, unknown properties, positional arrays in place of objects, and unsupported versions. JSON integer fields use an unsigned base-10 integer token from 0 through 4,294,967,295 with no exponent, fraction, sign or leading zeros. Pass the source text to the resolver to preserve the information needed to enforce these rules. The earlier v1 snapshot and round readers still consume their original representations.

## Exact awards

`amount` is a postfix expression of 1 to 31 string tokens. A literal is an unsigned integer, a decimal with digits on both sides of the point, or a fraction `numerator/denominator`. Integer components have up to 20 digits with no leading zeros except `0`, and decimal fractional parts have up to 19 digits. Fraction components fit unsigned 64-bit integers. There are no exponent forms. Operators are `+`, `*` and `/` with two operands. For example, `["1/2","0.25","+"]` is exactly 3/4 of the total wager.

Reduce each literal and each operation to a numerator and a positive denominator that fit unsigned 64-bit integers. Reject a zero denominator, malformed expression or overflow. Convert the final ratio to millionths of the original total wager once. The required `quantize` field is `exact` (reject a remainder), `floor` or `half-up` (ties round up). The resulting positive integer fits unsigned 64 bits and is serialized as a decimal string. Round ledger totals retain the v1 checked addition rules.

## Canonical bytes

Encode this tuple as compact JSON in UTF-8, with no BOM, whitespace or trailing newline.

```text
["emotiona-lines-math",snapshotVersion,definitionVersion,evaluatorVersion,streamVersion,modeId,symbolIds,source,lines,awards]
```

- Sort `symbolIds` and line tuples by ascending ASCII ID. A line tuple is `[lineId,[row0,row1,row2,row3,row4]]`.
- For cyclic Lines, encode the source as the historical array of five strips. Keep the strips and stops in their original order. For independent Lines, encode the source as `{"independentWeights":[[symbolId,weight],…]}` with pairs sorted by ASCII symbol ID. Divide all weights by their greatest common divisor before encoding. Keep row positions in reel order.
- Sort award tuples by ascending ASCII symbol ID, then ascending numeric count. An award tuple is `[symbolId,count,"millionths"]`.
- Use ordinary JSON unsigned integers and double-quoted ASCII IDs and amount strings. The domain tag and admitted IDs require no escape sequences. Hash the bytes with SHA-256 and encode the digest as 64 lowercase hexadecimal characters.

The selected mode ID is part of the event path and contributes to identity. The authoring definition ID, ancestor IDs, key order, quantization policy and expression spelling do not contribute once the effective math is resolved. Presentation and the supplied target digest are separate. The v1 stream slot participates in identity and references the [v1 seeded round stream](ROUND.md). A hash alone does not contain the metadata or canonical bytes needed to reconstruct a snapshot.

[Canonical v1 Lines vector](tests/fixtures/lines-v1-math.txt) (the file's trailing newline is excluded from the hash) · [Exact award vectors](tests/fixtures/lines-v1-exact.json)
