// Fast bulk IBAN checksum validator.
//
// Usage:
//   node main.mjs < input.txt > output.txt
//   node main.mjs input.txt output.txt
//   node main.mjs --input=input.txt --output=output.txt
//   node main.mjs            (empty stdin: batch mode, see below)
// Batch mode reads *.in from $MAKEFUN_INPUT_DIR (default /input) and writes
// the matching *.out files to $MAKEFUN_OUTPUT_DIR (default /output).
//
// One candidate per input line; spaces are removed and letters upper-cased.
// Output per line: "<CC> VALID" or "<CC> INVALID" ("XX" when the cleaned
// line does not start with two ASCII letters).
//
// Speed notes: the whole input is scanned once as raw bytes. There is no
// per-line string allocation, no regex, and no division in the hot loop:
// mod-97 state transitions for digits and letters are precomputed tables.
// A line that is already known to be format-invalid (or longer than 34
// cleaned characters) is emitted immediately and the rest of the line is
// skipped with Buffer.indexOf (native memchr). Output is written byte by
// byte into a preallocated buffer.

import fs from 'node:fs';

// DIGIT_NEXT[rem * 10 + d]      = (rem * 10 + d) % 97        for d in 0..9
// LETTER_NEXT[rem * 26 + i]     = (rem * 100 + 10 + i) % 97  for i in 0..25
// (a letter contributes its two-digit value A=10 .. Z=35)
const DIGIT_NEXT = new Uint8Array(97 * 10);
const LETTER_NEXT = new Uint8Array(97 * 26);
for (let rem = 0; rem < 97; rem++) {
  for (let d = 0; d < 10; d++) DIGIT_NEXT[rem * 10 + d] = (rem * 10 + d) % 97;
  for (let i = 0; i < 26; i++) LETTER_NEXT[rem * 26 + i] = (rem * 100 + 10 + i) % 97;
}

// Validate every line in `input` (a Buffer) and return the output Buffer.
function processBuffer(input) {
  const len = input.length;

  // Output is 9 bytes ("CC VALID\n") or 11 bytes ("CC INVALID\n") per line.
  // For ordinary IBAN lines that is smaller than the input line, so sizing
  // the buffer to the input avoids copies; it doubles if short invalid
  // lines make the output larger than the input.
  let cap = len + 16;
  if (cap < 64) cap = 64;
  let out = Buffer.allocUnsafe(cap);
  let o = 0;

  // Per-line state. `rem` is the mod-97 remainder of the cleaned characters
  // from position 4 onward; the first four characters (f0..f3) are applied
  // at the end, which is exactly the IBAN rearrangement.
  let cleanLen = 0;
  let rem = 0;
  let cc0 = 0;
  let cc1 = 0;
  let ccValid = false;
  let f0 = 0;
  let f1 = 0;
  let f2 = 0;
  let f3 = 0;

  // Emit the current line and reset the per-line state. `forceInvalid` is
  // set when a format error (or excess length) already decides the result.
  // Otherwise the format is known good (any format error would have forced
  // an early emit), so only length and checksum remain to be checked.
  function emit(forceInvalid) {
    let valid = false;
    if (!forceInvalid && cleanLen >= 15 && cleanLen <= 34) {
      let r = rem;
      r = LETTER_NEXT[r * 26 + f0 - 65];
      r = LETTER_NEXT[r * 26 + f1 - 65];
      r = DIGIT_NEXT[r * 10 + f2 - 48];
      r = DIGIT_NEXT[r * 10 + f3 - 48];
      valid = r === 1;
    }

    if (o + 11 > cap) {
      const next = Buffer.allocUnsafe(Math.max(cap * 2, o + 11));
      out.copy(next, 0, 0, o);
      out = next;
      cap = next.length;
    }

    if (ccValid) {
      out[o++] = cc0;
      out[o++] = cc1;
    } else {
      out[o++] = 88; // X
      out[o++] = 88; // X
    }
    out[o++] = 32; // space
    if (valid) {
      out[o++] = 86; // V
      out[o++] = 65; // A
      out[o++] = 76; // L
      out[o++] = 73; // I
      out[o++] = 68; // D
    } else {
      out[o++] = 73; // I
      out[o++] = 78; // N
      out[o++] = 86; // V
      out[o++] = 65; // A
      out[o++] = 76; // L
      out[o++] = 73; // I
      out[o++] = 68; // D
    }
    out[o++] = 10; // \n

    cleanLen = 0;
    rem = 0;
    ccValid = false;
  }

  let i = 0;
  let finished = false; // final line already emitted via the skip path

  while (i < len) {
    let b = input[i++];

    if (b > 32) {
      // Ordinary character (the common case).
      if (b >= 97 && b <= 122) b -= 32; // a-z -> A-Z
      const pos = cleanLen++;

      if (pos >= 4) {
        if (pos === 34) {
          // 35th cleaned character: too long no matter what follows.
          emit(true);
        } else if (b >= 48 && b <= 57) {
          rem = DIGIT_NEXT[rem * 10 + b - 48];
          continue;
        } else if (b >= 65 && b <= 90) {
          rem = LETTER_NEXT[rem * 26 + b - 65];
          continue;
        } else {
          emit(true); // illegal character in the body
        }
      } else if (pos === 0) {
        cc0 = b;
        f0 = b;
        if (b >= 65 && b <= 90) continue;
        emit(true); // does not start with a letter -> XX
      } else if (pos === 1) {
        cc1 = b;
        f1 = b;
        if (b >= 65 && b <= 90) {
          ccValid = true;
          continue;
        }
        emit(true); // second character is not a letter -> XX
      } else if (pos === 2) {
        f2 = b;
        if (b >= 48 && b <= 57) continue;
        emit(true); // check digits must be digits
      } else {
        f3 = b;
        if (b >= 48 && b <= 57) continue;
        emit(true);
      }
    } else if (b === 10) {
      emit(false); // end of line
      continue;
    } else if (b === 32 || b === 13) {
      continue; // space (removed by cleaning) or CR of a CRLF ending
    } else {
      // Tab or another control character: not removed by cleaning, so it
      // is an illegal character wherever it appears. The country code is
      // already settled (ccValid is true only if two letters came first).
      emit(true);
    }

    // The line was just emitted as invalid; skip to the next line.
    const nl = input.indexOf(10, i);
    if (nl === -1) {
      finished = true;
      break;
    }
    i = nl + 1;
  }

  // A final line without a trailing newline still counts. (An input ending
  // in "\n" has no extra empty line after it, and empty input has none.)
  if (!finished && len > 0 && input[len - 1] !== 10) emit(false);

  return out.subarray(0, o);
}

function writeAllSync(fd, buf) {
  let off = 0;
  while (off < buf.length) {
    off += fs.writeSync(fd, buf, off, buf.length - off);
  }
}

function writeOutput(outputPath, buf) {
  if (outputPath === null || outputPath === '-') writeAllSync(1, buf);
  else fs.writeFileSync(outputPath, buf);
}

// <inputDir>/<id>.in -> <outputDir>/<id>.out for every regular file in the
// input directory. The directories come from the MAKEFUN_INPUT_DIR and
// MAKEFUN_OUTPUT_DIR environment variables, falling back to /input and
// /output when they are unset (or empty).
function processInputDirectory() {
  const inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';

  let names;
  try {
    names = fs.readdirSync(inputDir);
  } catch (err) {
    if (err.code === 'ENOENT') return; // nothing to do
    throw err;
  }
  names = names.filter((name) => name.endsWith('.in')).sort();
  if (names.length === 0) return;

  fs.mkdirSync(outputDir, { recursive: true });
  for (const name of names) {
    const inPath = inputDir + '/' + name;
    if (!fs.statSync(inPath).isFile()) continue;
    const result = processBuffer(fs.readFileSync(inPath));
    fs.writeFileSync(outputDir + '/' + name.slice(0, -3) + '.out', result);
  }
}

function main() {
  const args = process.argv.slice(2);
  let inputPath = null;
  let outputPath = null;
  const positional = [];

  for (let k = 0; k < args.length; k++) {
    const arg = args[k];
    if (arg === '-i' || arg === '--input') {
      if (++k >= args.length) throw new Error('missing value for ' + arg);
      inputPath = args[k];
    } else if (arg === '-o' || arg === '--output') {
      if (++k >= args.length) throw new Error('missing value for ' + arg);
      outputPath = args[k];
    } else if (arg.startsWith('--input=')) {
      inputPath = arg.slice('--input='.length);
    } else if (arg.startsWith('--output=')) {
      outputPath = arg.slice('--output='.length);
    } else {
      positional.push(arg);
    }
  }
  if (positional.length > 2) {
    throw new Error('usage: node main.mjs [input-file [output-file]]');
  }
  if (positional.length >= 1) {
    if (inputPath !== null) throw new Error('input file given twice');
    inputPath = positional[0];
  }
  if (positional.length === 2) {
    if (outputPath !== null) throw new Error('output file given twice');
    outputPath = positional[1];
  }

  if (inputPath !== null && inputPath !== '-') {
    writeOutput(outputPath, processBuffer(fs.readFileSync(inputPath)));
    return;
  }

  // Read stdin unless it is an interactive terminal.
  let data = Buffer.alloc(0);
  if (!process.stdin.isTTY) {
    try {
      data = fs.readFileSync(0);
    } catch (err) {
      if (err.code !== 'EBADF') throw err; // closed stdin counts as empty
    }
  }

  if (data.length > 0 || inputPath === '-' || outputPath !== null) {
    // Explicit stdin/stdout use, or stdin actually carried the input.
    writeOutput(outputPath, processBuffer(data));
  } else {
    // No arguments and empty stdin: batch mode over the input directory.
    processInputDirectory();
  }
}

try {
  main();
} catch (err) {
  fs.writeSync(2, 'main.mjs: ' + err.message + '\n');
  process.exitCode = 1;
}
