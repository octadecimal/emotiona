# Studio consumer archive v1

The Rust reader accepts a byte stream and optionally returns one round for playback. It checks the entire archive before returning a result, including rounds the caller did not select. It has no Studio, database, or network dependency.

## Run the consumer example

From the repository root, run the example against the checked-in [golden archive](examples/fixtures/lines-v1.tar).

~~~sh
cargo run --locked -p emotiona-export --example inspect -- crates/emotiona-export/examples/fixtures/lines-v1.tar win
cargo run --locked -p emotiona-export --example inspect -- crates/emotiona-export/examples/fixtures/lines-v1.tar loss
~~~

Omit the round ID to inspect only the package and odds. The example works with the same 5×3 grid and two rounds as the [Foundation Lines vectors](../emotiona-contract/tests/fixtures/README.md). Expect a hit probability of 1/4 and mean gross return of 2,750,000/4 millionths of the wager (68.75%). The winning grid starts with five amber symbols across the top. The example prints credits of 2,000,000 and 750,000, then a gross return of 2,750,000. The losing round has a gross return of 0.

## Container

Use uncompressed POSIX USTAR with these five regular files in order. The reader consumes the stream directly and writes no files.

| Path | Content | Maximum bytes |
| --- | --- | ---: |
| `manifest.json` | Version, provenance, file integrity and numeric evidence | 16,384 |
| `definition.json` | Foundation Lines resolved snapshot and its nested definition | 1,048,576 |
| `targets.json` | Versioned illustrative payout mix | 1,048,576 |
| `pool.ndjson` | One weight and seed per round | 16,777,216 |
| `events.ndjson` | One complete Foundation Lines round per line | 134,217,728 |

Each 512-byte USTAR header uses magic `ustar` plus NUL, version `00`, type `0`, and a valid unsigned header checksum. Store the exact path in the name field followed by zero fill. The prefix, linkname and reserved padding must be zero. Encode the positive entry size as eleven octal digits followed by NUL. The reader ignores file ownership, permissions and timestamps. Each body has zero padding up to the next 512-byte block. Follow the final body and its padding with exactly two zero blocks and EOF. Links, extensions, sparse files, alternate paths, compression and extra entries are outside this version of the format.

Manifest file lengths and digests describe the bodies only, including their final LF and excluding TAR headers and padding. Use lowercase SHA-256 hex with all 64 digits. These digests establish internal byte integrity. Trust in the run producer and a comparison to the frozen run belong to the release gate.

## JSON encoding

Every body is UTF-8 and every JSON record ends with exactly one LF. The three JSON files contain one record each. NDJSON files contain one record per line. Each NDJSON line, including LF, is limited to 262,144 bytes.

Use compact JSON with all object keys sorted lexicographically by UTF-8 bytes, with no whitespace outside strings. Encode Unicode scalar values literally except for quotation marks, backslashes and U+0000 through U+001F. Use the short escapes for backspace, tab, LF, form feed and CR, and lowercase four-digit `\u` escapes for the other characters in that range. Duplicate keys, alternate escape spellings, unknown or missing fields, and arrays in place of named objects are invalid.

Bare JSON numbers are reserved for unsigned 32-bit integers such as versions, ordinals, indices and counts within the Lines definition. Use digits without leading zeroes, signs, fractions or exponents. Record amounts, weights, lengths, seeds and summary counts are strings of unsigned decimal digits without leading zeroes. Zero is `"0"`. They fit `u64`, except `weightedReturn`, which fits `u128`. IDs start with an ASCII letter or digit, may also contain hyphens or underscores, and have a maximum length of 80 bytes.

## Manifest and provenance

The manifest requires these fields.

| Field | Required value or fields |
| --- | --- |
| `version` | `1` |
| `kind` | `"illustrative"` |
| `files` | Four objects, one for each body after the manifest, in container order. Each has `path`, `bytes`, and `sha256`. |
| `provenance` | `runId`, `revisionId`, `definitionId`, `snapshotId`, `definitionVersion`, `snapshotVersion`, `evaluatorVersion`, `streamId`, `streamVersion`, `roundVersion`. The five versions are independently `1`. The stream ID is `"fixture"`. |
| `evidence` | `roundCount`, `eventCount`, `totalWeight`, `hitWeight`, `weightedReturn`. |

Definition and snapshot IDs and versions must agree with the decoded snapshot. Round IDs are unique in the pool and every event record must point back to the same snapshot. The fixture stream identity names hand-written inputs. Its seeds are distinct example identifiers. The manifest records a revision ID and run ID. Writer verification will compare these claims with trusted provenance.

## Pool, targets and events

Each pool record carries `roundId`, `seed`, `weight`, and `return`. The pool has 1 to 100,000 records, unique seeds and round IDs, and strictly positive weights. Weight divided by the sum of weights gives exact probability. For a given return, group all weights of rounds with that return. Sum weights for nonzero returns to get `hitWeight`. Sum weight times return to get `weightedReturn`. Divide those two totals separately by `totalWeight` to get the hit rate and mean gross return in millionths of the wager. The reader derives these quantities and compares the manifest's counts and totals.

The target section requires `version: 1`, `kind: "illustrative"`, and `payouts`. Each element of `payouts` contains `return` and `weight`, with returns in strictly ascending numeric order. This example binds the target rows to the illustrative pool distribution. The next slice owns the frozen allocation schema, required tolerances, and checks against the trusted run.

Each event record is a [Foundation Lines round](../emotiona-contract/tests/fixtures/README.md), in the same order as its matching pool record. For v1 the definition allows 1 to 256 symbols, five nonempty strips with at most 8,192 stops each, at most 243 lines, and at most 1,280 paytable entries. The reader checks unique IDs, mode paths, grid and win references, award credits in recorded win order, and the running sum of the award ledger. It also checks the round's gross return against the pool. To render, display the recorded columns and apply the recorded credits. Determining which wins should have been emitted and replaying random draws are release-gate responsibilities.

The golden archive contains the unmodified snapshot and round values from the Foundation vectors, encoded as canonical JSON. Its added pool inputs are weights 1 and 3 and example seeds 0 and 1. `read_package` can also be called directly with any Rust `Read` implementation, as shown in the [integration tests](tests/consumer.rs).
