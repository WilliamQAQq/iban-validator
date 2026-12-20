# Fastest Bulk IBAN Checksum Validator in Node

![make.fun bounty](https://make.fun/badge/u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9.svg)
![rank](https://make.fun/badge/u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9/WilliamQAQq/iban-validator/rank.svg)
![reward](https://make.fun/badge/u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9/WilliamQAQq/iban-validator/reward.svg)

Bounty: [Fastest Bulk IBAN Checksum Validator in Node](https://make.fun/bounty/u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9)

Entry for the make.fun bounty "Fastest Bulk IBAN Checksum Validator in Node".

The program validates IBAN candidates in bulk, one per input line. Spaces
are removed and letters are upper-cased; a candidate is valid when the
cleaned length is 15–34, it matches `^[A-Z]{2}\d{2}[A-Z0-9]+$`, and the
rearranged value (first four characters moved to the end, letters converted
with A=10 … Z=35) is congruent to 1 modulo 97.

## Usage

The platform entry point is `main.ts`, which imports the implementation in
`main.mjs`:

```sh
node main.ts
```

- **Batch mode** (no arguments, empty stdin): reads every `*.in` file from
  the directory named by the `MAKEFUN_INPUT_DIR` environment variable
  (default `/input`) and writes the corresponding `*.out` files to
  `MAKEFUN_OUTPUT_DIR` (default `/output`).
- **stdin/stdout**: `node main.ts < input.txt > output.txt`
- **File arguments**: `node main.ts input.txt output.txt`
  (also `--input=<file>` / `--output=<file>`)

## Output format

One line per input line:

```
<CC> VALID
<CC> INVALID
```

`<CC>` is the two-letter country code. If the cleaned line does not start
with two ASCII letters, the output is `XX INVALID`.

Example:

```
$ printf 'GB82 WEST 1234 5698 7654 32\nDE89 3704 0044 0532 0130 01\n12345\n' | node main.ts
GB VALID
DE INVALID
XX INVALID
```

## Implementation notes

The input is scanned once as raw bytes with no per-line string allocation
and no regex. Mod-97 state transitions are precomputed lookup tables, lines
that are already known to be format-invalid are skipped with native
`Buffer.indexOf`, and output is written into a preallocated buffer.

## License

MIT — see [LICENSE](LICENSE).
