# AC Toolbox Redux

An independent browser rebuild of Paul Berg's AC Toolbox, made with his permission, producing
MIDI. It is separate from the original: a reimplementation for the browser, without Csound and
OSC. For private use; not to be published.

## Run the app

```bash
npm install
npm run dev          # then open http://localhost:5173 in Chrome, Edge or Firefox
```

1. Click **Connect MIDI** (top right) and allow access. On a Mac, enable the IAC Driver in
   Audio MIDI Setup first, then pick its bus and route it to an instrument in Logic or Ableton.
2. Pick an object on the left, edit its fields, press **Make** (or Cmd/Ctrl-Enter in a field).
3. **Play** / **Stop** (Esc). Drag across the piano roll to play just a range; tick **Loop**.
4. **Export .mid** writes format 1 (one track per channel) or format 0. The tempo defaults
   to the section's clock as a metronome mark, so one clock unit = one beat.

**Projects.** The bar at the top holds the open project's name (• means unsaved changes) and
New, Open…, Add from… and Save… (Cmd/Ctrl-S). Save lets you name the project and tick which
sections and stockpiles to include, so you can save a group as its own project. In Chrome and
Edge you choose where the file goes; other browsers download it. Files end in `.dsproj.json`
and keep each object's fields, its made values and seed, and the middle-C setting. Open replaces
what is open (it asks first if there are unsaved changes); Add from… adds a file's objects to
the current project and asks before replacing any with the same name.

When `npm run dev` starts it prints the version and the folder it is serving, and the same
version appears next to the title and in the browser tab. Each archive unpacks into a folder
named after its version (e.g. `ac-toolbox-redux-0.8.0`; earlier ones were `data-sections-…`). If you delete a folder, open a new terminal
or `cd` into the new one: a terminal left inside a deleted folder keeps serving the old files.

Work is saved in the browser automatically (environment files come in phase 4). Web MIDI
needs `localhost` or https; Safari has no Web MIDI.

## Developer commands

```bash
npm test             # golden values, engine, sections, MIDI, player, reference examples
npm run typecheck
npm run build        # static site in dist/
npm run repl         # interactive: type expressions, e.g. (for-example (walk c4 (rv -5 5) c2 c6))
npm run repl -- "(for-example (make-chord '(60 62 64 65 67 69 71) 3) :number 6)"
npm run extract-examples   # regenerate fixtures/reference-examples.json
```

The engine, REPL and tests need only Node 20+; the app needs a browser.

## Versions

The name stays AC Toolbox Redux; each release is a git tag (`v0.9.0`, `v0.8.2`, ...) and a
GitHub release. The version shown next to the title comes from `package.json`. To make a new
release: change `"version"` in `package.json`, commit, then `git tag v0.9.1 && git push --tags`.

## Layout

Drag the bars on either side of the editor to change the width of the objects list and of the
values and expressions panel (double-click a bar for the default width; with a bar focused,
the arrow keys move it, Shift for bigger steps). The chevron at the top right of that panel
collapses it to a thin strip. The bar along the top of the piano roll / events panel
changes its height the same way. The widths and the collapsed state are remembered in this
browser, like the piano roll's. The layout does not rearrange for small windows: below
1300 × 640 pixels the page scrolls instead.

## Rhythm names

Rhythms can be written as note-value names, counted in quarters (clock = a quarter in ms,
e.g. `(mm 120)`): `w` 4, `h` 2, `q` 1, `e` 1/2, `s` 1/4, `x` 1/8; dotted `q.` 1.5 and `q..` 1.75;
triplets `te` 1/3 and `tq` 2/3; rests `-q`; ties `h+e`. They work wherever a number does, e.g.
`'(q e e -q te te te h.)`. A star repeats: `e*5` is five eighths, so `'(q e*5 h)` is
`(q e e e e e h)` (also `-e*2`, `q.*3`, `1/3*3`). An object with the same name comes first. See "rhythm names" in Help.

## Expressions box

Enter evaluates; Up and Down bring back earlier entries, as in a terminal (Down past the
newest returns to what you were typing). The last 200 are kept in this browser.

## Repeated notes through MIDI

When the same key is struck again on the same channel just as the previous note on it ends,
playback ends that note 2 ms early. Messages with the same timestamp can reach a synth out of
order (Chromium on Linux does this), and a note-off arriving just after the new note-on cuts
the new note off (Pianoteq shows it clearly). Streams end every note 2 ms early for the same
reason. Exported MIDI files keep the exact durations.

## Keyboard

| Keys | Does |
| --- | --- |
| Alt-P | play or stop (works while typing in a field) |
| Esc | stop |
| Alt-L | loop on or off |
| Alt-. | all notes off on all 16 channels (stuck notes); also the All notes off button |
| Ctrl/Cmd-Enter in a field | make |
| Ctrl/Cmd-click Make | specify without making |
| Alt-/ | help for the name at the cursor (outside a field: the help window) |

Alt is Option on a Mac. The shortcuts avoid Ctrl/Cmd letters (print, find ...) and function
keys, which are often taken by other software; they go by key position, so they work with
any keyboard layout's Option characters.

## Combining, controllers and schemes (phase 4)

**+ More…** offers the phase 4 objects:

- **Sequential section**: sections one after another, `s1 s2 2 s1` (a number is a gap in seconds).
- **Parallel section**: sections together, `s1 2 s2` (a number delays only the next section).
- **Timed section**: start times, `0 s1 4.5 s2`.
- **Generate sequential / parallel section**: N variants of a section (or of sections chosen by
  a generator, e.g. `(random-choice '(ds1 ds2))`), with an offset (seconds) between them or from
  the start, optionally remaking other objects (or applying a scheme) before each variant.
- **Controller**: a value source that remembers where it is between makes. Put its name in a
  field and each make takes the next value: a controller of `'(10 20 30)` in Number gives 10,
  then 20, then 30 events. The right panel shows its history; Restart starts it again.
  `(sync c)` follows another controller; `take-one`, `get-most-recent` read it from code.
- **Scheme of variations**: names of objects to make in order. **Apply scheme** makes them.

**Specify** saves an object's input without making it (top-down work: specify everything,
then make it with a scheme). **Make variant** makes a new object with the same input and new
values. In code: `vary`, `remake&vary`, `make-many-variants`, `apply-object`, `define`.

Combined sections use the current values of their members. Remaking a member marks the
combination stale; remake it (or put both in a scheme) to update it. A controller's position
is not saved in project files: after opening a project, controllers start again.

## Transforming, filtering and editing (phase 5)

On a made section or stockpile, the **Methods…** menu offers:

- **Transform…**: a new object whose fields each take a transformer. Pitch, Velocity,
  Channel and Duration change those values; **Tempo** changes the time to the next note
  *and* the note's length (`(stretch 2)` = half speed); **Attacks** changes only the time
  to the next note; **Whatever** takes the section-wide transformers (`transform-if`,
  `transform-and`, `transform-or`, `if-channel`, `insert-rest`). All 38 transformers of the
  reference are there, plus `compose`, `show-transformation`, `transform-stockpile` and
  `transform/time`.
- **Filter…**: a filter (`(low-pass 60)`, `(band-pass 60 72)`, `(shotgun 30)`, or
  `(other ...)` with `filter-and`, `filter-or`, `filter-if`, `select-channel`,
  `pitch-interval-filter`, `pitch-repetition-filter`, `sieve-filter` ...), the parameter it
  tests, and **Leave gaps** (untick it and later notes move earlier to close the holes).
- **Backwards**, **Slice…**, **Join…**: these make an object "from an expression", e.g.
  `(slice ds1 0 50)` (percent of the time) or `(slice ds1 1 5 :by-number t)`. The same
  operators work in any field or the Expressions box.

**Events** (beside Piano roll, bottom right) lists a section's notes. Click a value to
change it (pitch names and dynamics work; several pitches make a chord) or × to delete a
note. The section is then marked *edited*; making it again from its fields replaces the edits.
`show-text`, `show-info` and `extract` print or list a section's values.

**Output → This browser (soundfont)** plays sections without any other software, with
General MIDI instruments chosen per channel under **Instruments**. Each instrument's
samples are downloaded once (from the midi-js-soundfonts collection on GitHub Pages) and
then cached by the browser. MIDI ports appear in the same menu after **Connect MIDI**.

## Density sections, your own functions, MIDI import (phase 6)

Under **+ More…**:

- **Density section**: time first. *Time* (seconds) is filled with *Number* notes whose start
  points come from *Attack*, in percent of the time (0-100), e.g. `(random-value 0.0 100)`
  or `(attacks (exponential-value 0.0 0.1 100))`; they are put in time order. *Duration* is
  in milliseconds; Pitch, Velocity and Channel work as in a data section, and
  `(from-number)` is the number of notes.
- **Density curve section**: the number of notes in each *Unit* of time (seconds, default 1)
  follows a *Shape* between *Minimum* and *Maximum*. `density-of-start-times` (`density`)
  gives the same start times as a list.
- **Code (your own functions)**: Lisp `defun`s, or JavaScript. Make the code object and its
  functions work in every field, like the built-in ones; they are saved with the project
  and defined again when it is opened. In JavaScript, lists arrive as arrays and a
  generator as a function to call for its next value; return a number, an array (a list),
  or a function / `function*` generator (a toolbox generator). `random()`,
  `randomInt(lo, hi)` and `choose(array)` use the make's seed, so variants replay exactly.
  camelCase names become hyphenated (`octaveUp` → `octave-up`); `define("name", fn)` names
  anything. A list in a field plays its values in turn, so for a chord on every note return
  arrays from a generator, or wrap: `(list (major-chord 48))`.
- **Import MIDI file…**: the notes of a MIDI file become an imported section (notes that
  start and end together on one channel become a chord; the clock is a quarter note, so
  `(extract 'rhythm ...)` gives quarters). Use **Methods** to transform, filter, slice it.

## Everything else from the reference (0.7)

Only Csound and OSC are left out (and the XY section, which the reference doesn't describe).
Under **+ More…**:

- **Note section** (clock, number, a generator of notes) and **Structured section** (clock, one
  note structure). Note structures: `a-note`, `a-rest`, `a-delay`, `in-sequence`,
  `in-parallel`, `create-sequence`, `make-note-function`, `chaotic-notes`, `insert-to-section`,
  `extract 'note`, `simplify-chords`. The default note structure **wilhelmus** is the
  toolbox's own transcription (from the rule system in the help for REWRITE: 62 notes).
  A section also counts as a collection of its notes: `(random-choice section1)`.
- **MIDI controller value / data / density** and **MIDI program change / data / density**.
  They play, export (controller and program messages in the .mid) and combine in parallel and
  sequential sections. `controller-transform` / `program-transform` in a transform's WHATEVER,
  `controller-filter` / `program-filter` with OTHER in a filter. Controller values are drawn
  along the bottom of the piano roll.
- **Streams**: data, note, controller, program, parallel and generated parallel streams. They
  play until Stop. **Live** (top right) has 8 stream sliders (`slider-value`), 16 test values
  (`test-value`, a number, list or generator) and a MIDI input whose controllers
  `external-value` reads. The default stream **testing** plays middle C.
- **Community** and **Generate community**: sections joined in name only; they play together.
- **Rule stockpile** (a grammar, `name -> replacement` per line) for `rewrite`.
- **Sound file (from numbers)**: `write-sf`; Play sound, Save .wav.

Files: `read-text-file`, `read-spectrum-file` (SPEAR partials as text, Audacity, Amadeus),
`read-tracks-file`, `load-sound-file` (WAVE or AIFF). A web page cannot open a path on disk,
so the first time a file is needed you choose it; it is kept **with the project** (saved in
the project file) and its name is written into the expression, e.g.
`(read-spectrum-file :file "voice.txt" :round 1)`, so it is read again without asking. Hetro
files are a Csound format and are left out; export partials from SPEAR as text instead.

Also new: around 120 functions and tools that were missing (`combine`, `cal`, `act-sort`,
`mingle`, `interpolate-chords`, the pulse and sieve tools, `metric-values`, `split`,
`map-text`, `function-of-x`, `plot-many`, the spectrum tools, `shortcut`, `add-new-generator`
and the other help-adding tools, and so on). Two things cannot work in a browser and say so:
`unix` (running a shell command) and `act-choose-directory-dialog`.

## Help

**Help** (top right, or Alt-/) opens the function reference: every function and topic, with a
search that also looks through the descriptions. Put the cursor on a name in any field and
press **Alt-/** (Option-/ on a Mac) to open its entry; `(show-help 'walk)` in the expressions box
does the same. Each example has **Run** (result shown underneath, plots drawn) and **Copy**
(into the expressions box). Entries marked n/a are not in this app. The help text is built
from `reference/function-reference.txt` by `npm run extract-help`.

## Shapes and masks

**+ Shape** and **+ Mask** create them. The mode menu offers **Draw** (drag across the area;
a mask has Top and Bottom lines to choose between), **Specify** (type the points, e.g.
`0 100 50`) and **Generate** (a number of points from a generator). Make stores them; the made
shape or mask is drawn on the right. Use them by name in any field, e.g. pitch
`(convert mask1 100 c3 c5)` or `(read-from (from 40 80) sine-shape 50)`. The read-only
`line-shape`, `sine-shape` and `expo-shape` are always there.

## What phase 3 adds

| Part | File |
| --- | --- |
| Shape and mask objects, drawing canvas, previews | `src/engine/shapes.ts`, `src/ui/components/LineCanvas.tsx` |
| convert, convert2, convert/time(2), anchor, 2-masks, masks&values, tendency masks, map/time, mapvalue | `src/engine/lib/masks.ts` |
| Distributions: alea, beta, linear, triangle, exponential, gaussian, cauchy, weibull, 1/f, noise, lehmer, custom density, changing weights | `src/engine/lib/distributions.ts` |
| Selection: shuffle, rearrange, group, stutter, sample, select-*, transition tables, lookup tables, permutations | `src/engine/lib/selection.ts` |
| Lines and motions: generate-line, grow, sine, piecewise, jump, jitter, shake, spray, morph, interpolate, mutate | `src/engine/lib/motion.ts` |
| Chaos: henon, lorenz, roessler, duffing, pendulum, standard-map, logist, logist2 | `src/engine/lib/chaos.ts` |
| Constraints and filters: with, without, anything, pitch-class, duplicates, intervals, act-if, histograms, ranges | `src/engine/lib/filters.ts` |
| Spectral chords (fm, ring modulation, frequency shift, harmonics), all-interval rows, pitch matrices | `src/engine/lib/spectral.ts` |

The default shapes are 128 points, each i/128 of the way along; this reproduces both printed
conversions (`(convert sine-shape 10 40 80)` in the tutorial and the `line-shape` lookup table
in the function reference).

## What phase 2 adds

| Part | File |
| --- | --- |
| Data section make algorithm (column order, rests, chords, until-time, from-number, delay, field errors) | `src/engine/sections/data.ts` |
| Object records, make/specify, stale marking, stockpiles (specify, generate, construct) | `src/engine/objects.ts` |
| Note events (chords split, overlaps resolved, offs before ons, articulation) | `src/engine/midi/events.ts` |
| MIDI file writer (format 0/1, 480 ppq) and reader | `src/engine/midi/write.ts`, `read.ts` |
| Look-ahead scheduler, stop with All Notes Off, selection and loop | `src/io/player.ts` |
| Web MIDI ports | `src/io/webmidi.ts` |
| Interface: object list, editors with bracket matching, piano roll, transport, export, REPL | `src/ui/` |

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

- `tests/phase6.test.ts` — density sections, Lisp and JavaScript code objects, MIDI import.
- `tests/phase4.test.ts`, `tests/phase5.test.ts` — combinations, controllers, schemes;
  transformers (checked against the reference's printed examples), filters, methods, editing.
- `tests/golden/` — values printed in the tutorial and reference, which must match exactly.
- `tests/engine.test.ts` — reader, typing, seeds, generator behaviour, error messages.
- `tests/section.test.ts` — the data section against the tutorial (the p. 51 rest example gives
  exactly 33 notes in the printed order), seeds, field errors, stockpiles, stale marking.
- `tests/midi.test.ts` — round trips through the writer and reader at several tempos; exported
  files were also checked with an independent parser (Python `mido`).
- `tests/player.test.ts` — the scheduler with a fake clock: timestamps, stop, loop.
- `tests/reference/` — runs all 2,435 examples extracted from the function reference.
  An example passes if it evaluates without error; examples that call functions not built yet,
  or objects defined in other examples, are counted as pending. Progress is written to
  `fixtures/reference-coverage.json` (now about 2,130 run, 0 errors). What remains pending is
  Csound and OSC, examples that need a file you choose (a SPEAR analysis, a sound file), and
  examples that use objects made in another entry's examples. Examples the reference itself shows ending
  in an error message are listed in `EXPECTED_ERRORS` and must fail.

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
