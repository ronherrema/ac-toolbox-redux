# data-sections

A private browser rebuild of the data-section side of an algorithmic composition
toolbox, producing MIDI. This repository currently holds **phase 1: the engine core**
(no UI yet). See the build spec doc for the full plan.

## Run it

```bash
npm install
npm test             # golden values, engine tests, reference examples
npm run typecheck
npm run repl         # interactive: type expressions, e.g. (for-example (walk c4 (rv -5 5) c2 c6))
npm run repl -- "(for-example (make-chord '(60 62 64 65 67 69 71) 3) :number 6)"
npm run extract-examples   # regenerate fixtures/reference-examples.json
```

Node 20+ is enough; nothing here needs a browser.

## What phase 1 contains

| Part | File |
| --- | --- |
| Typed values (integers and floats kept distinct) | `src/engine/values.ts` |
| Reader (quotes, `#'`, `#\c`, comments, typographic quotes and dashes from the manual) | `src/engine/reader.ts` |
| Pitch and dynamic symbols, middle-C preference | `src/engine/symbols.ts` |
| Evaluator: special forms, `defun`, lambdas, errors with positions and "did you mean" | `src/engine/eval.ts` |
| Function table and argument binding (`&optional`, `&key`, `&rest`) | `src/engine/define.ts` |
| Value sources and coercion | `src/engine/source.ts` |
| Numeric typing rule and `:round` | `src/engine/numeric.ts` |
| Seeded RNG (sfc32) | `src/engine/rng.ts` |
| Lisp subset (arithmetic, lists, `mapcar`, `funcall`...) | `src/engine/lib/lisp.ts` |
| First toolbox functions (below) | `src/engine/lib/*.ts` |

Toolbox functions so far: `random-value` (rv), `random-choice` (rc), `series-value` (pick, srv),
`series-choice` (sc), `read-from` (rf, index lists and generators), `take`, `loop-through`, `walk`,
`line-segment` (line), `always`, `major`, `harmonic-minor`, `melodic-minor`, `pentatonic`,
`whole-tone`, `chromatic`, `pitch-and-octave` (spread), `transform-material`, `make-chord` (mc),
`bpm`, `mm`, `clock->mm`, `plus-min`, `attacks`, `until-time` (ut), `from-number` (fn),
`on-the-fly` (otf), `make`, `from`, `multiple-bandwidths`, `generate-range`, `produce`,
`for-example`, `plot` (returns values; drawing comes with the UI), `print-result`.

## Tests

- `tests/golden/` — values printed in the tutorial, which must match exactly (10 pass; the
  `convert sine-shape` one waits for shapes in phase 3).
- `tests/engine.test.ts` — reader, typing, seeds, generator behaviour, error messages.
- `tests/reference/` — runs all 2,435 examples extracted from the function reference.
  An example passes if it evaluates without error; examples that call functions not built yet,
  or objects defined in other examples, are counted as pending. Progress is written to
  `fixtures/reference-coverage.json` (phase 1: 180 run, 0 errors).

## Decisions made while building

- **Ratios.** `1/4` reads as an integer when exact, otherwise a float. Common Lisp keeps exact
  ratios; nothing in the examples depends on that.
- **Dynamics.** `ppp 20, pp 31, p 42, mp 53, mf 64, f 85, ff 106, fff 127`: mf = 64 as the manual
  states, equal steps below it, and equal steps above it to 127.
- **Arguments that vary over time.** Following the reference, numeric arguments are pulled on every
  application unless the documentation says a value is fixed (e.g. `walk`'s starting point,
  `line-segment`'s endpoints). `series-value` takes new bounds only when a set is used up.
- **`line-segment :wrap t`** restarts at START plus one increment, the most literal reading of the
  reference.
- **`pitch-and-octave` with a chord** places the chord's first pitch in the octave and keeps the
  other intervals; the reference does not say.
- **`make-chord`** lists pitches in the order they were chosen, matching the tutorial's printout.
- **Documented failures.** Three reference examples are meant to end in an error message
  (`generate-range` #5, `make-chord` #8 and #9); the harness expects them to.

## Note

`reference/function-reference.txt` is the toolbox author's documentation, kept here only to
generate test fixtures. Keep the repository private.
