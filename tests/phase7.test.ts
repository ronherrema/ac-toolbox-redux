import { describe, expect, it } from 'vitest';
import { Ctx, Environment, evalAll, makeObject, print, type SectionOutput } from '../src/engine/index.js';
import { writeMidi } from '../src/engine/midi/write.js';
import { toEvents } from '../src/engine/midi/events.js';
import { ev } from './helpers.js';

const show = (env: Environment, text: string, seed = 7) => print(evalAll(text, new Ctx(env, seed)));
const sectionOf = (env: Environment, name: string) => env.records.get(name)!.output as SectionOutput;

describe('functions added after phase 6', () => {
  it('combine, cal, act-sort, chord tools', () => {
    expect(ev("(for-example (combine '(1 2 3) '(1 2) :function #'*) :number 6)")).toBe('(1 4 3 2 2 6)');
    expect(ev("(cal '(10 20 30) + '(5 6 7 8))")).toBe('(15 26 37 18)');
    expect(ev('(cal 3 + 2 * 2)')).toBe('10');
    expect(ev("(act-sort '(5 1 4 2 3) <)")).toBe('(1 2 3 4 5)');
    expect(ev("(act-sort '(70 40 55 80 45) < 50 or > 75)")).toBe('(40 80 45 70 55)');
    expect(ev("(make (chord-multiplication '(50 52) '(60 64 67)))")).toBe('(50 52 54 56 57 59)');
    expect(ev("(for-example (cleanup-chord (harmonic-chord c3 (from 1 12)) :pitch-class t) :number 1)")).toBe('((48 67 76 82 86 90))');
    expect(ev("(for-example (interpolate-chords '(50 59 63) '(60 64 67) 3) :number 3)")).toBe('((50 59 63) (55 62 65) (60 64 67))');
  });

  it('pulses, sieves, metric values', () => {
    expect(ev("(thin '(5 0 3 1 4 2) 2)")).toBe('(5 -1 3 -1 4 2)');
    expect(ev("(for-example (produce-pulse '(5 0 2 4 1 3) 2) :number 6)")).toBe('(1 -1 1 1 -1 1)');
    expect(ev("(interpret-sieve '(1 1 1 1) '(1 3) 2)")).toBe('(2 2)');
    expect(ev("(interpret-sieve '(1 1 1 1) '(1 3) 4)")).toBe('(-1 2 1)');
    const ph = ev('(pulse-hierarchy 3 2 2)').slice(1, -1).split(' ').map(Number);
    expect(ph[0]).toBe(11);
    expect(new Set([ph[4], ph[8]])).toEqual(new Set([9, 10]));
    expect([...ph].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    const mv = ev('(for-example (metric-values 12) :number 12)').slice(1, -1).split(' ').map(Number);
    let sum = 0;
    for (const x of mv) { expect(12 % x).toBe(0); sum += x; }
    expect(sum % 12).toBe(0);
  });

  it('text, lists and limits', () => {
    expect(ev('(map-text "hi there" :block 32)')).toBe('(104 105 116 104 101 114 101)');
    expect(ev("(map-text '(hi))")).toBe('(72 73)');
    expect(ev("(limit '(1 5 10 15) 5 10)")).toBe('(5 10)');
    expect(ev("(mingle 1 '(1 2 3) 2 '(a b c d))")).toBe('(1 a b 2 c d 3)');
    expect(ev("(flatten '(a (b c) (d (e))))")).toBe('(a b c d e)');
    expect(ev("(for-example (positive-negative '(1 2) :pos 2) :number 6)")).toBe('(1 1 -1 2 2 -2)');
    expect(ev("(get-intervals '(60 64 67) :between t)")).toBe('(4 3)');
  });

  it('shortcut and user help', () => {
    const env = new Environment();
    show(env, "(shortcut 'pick2 #'random-choice)");
    expect(show(env, "(for-example (pick2 '(5)) :number 2)")).toBe('(5 5)');
    show(env, "(add-new-tool 'my-tool \"(my-tool x)\nDoubles x.\" \"(my-tool 2)\")");
    expect(env.userHelp.get('my-tool')?.text).toContain('Doubles');
  });
});

describe('note structures', () => {
  it('prints and renders sequences, parallels, rests and delays', () => {
    expect(ev("(in-sequence (a-note 1 c4 mf 1) (a-rest 2) (a-delay 100))")).toBe('(in-sequence (a-note 1 60 64 1) (a-rest 2) (a-delay 100))');
    const env = new Environment();
    show(env, "(fill-template structured-section s 200 (in-sequence (in-parallel (a-note 2 60 mf 1) (in-sequence (a-note 1 64 mf 2) (a-note 1 67 mf 2))) (a-rest 1) (a-delay 50) (a-note 1 '(48 52) f 1)))");
    const s = sectionOf(env, 's');
    expect(s.notes.map((n) => [n.start, n.dur, n.pitch])).toEqual([[0, 400, 60], [0, 200, 64], [200, 200, 67], [650, 200, [48, 52]]]);
    expect(s.duration).toBe(850);
  });

  it('note sections from generators, sections as collections, until-time', () => {
    const env = new Environment();
    show(env, "(fill-template note-section n1 100 4 (make-note-function '(1 2) '(60 62) mf 1) 0)");
    expect(sectionOf(env, 'n1').notes.map((n) => n.start)).toEqual([0, 100, 300, 400]);
    show(env, "(fill-template note-section n2 100 6 (random-choice n1) 0)");
    expect(sectionOf(env, 'n2').notes.every((n) => n.pitch === 60 || n.pitch === 62)).toBe(true);
    show(env, "(fill-template note-section n3 100 (until-time 1) (make-note-function 3 60 mf 1) 0)");
    expect(sectionOf(env, 'n3').notes.length).toBe(4);
    expect(show(env, "(length (extract 'note n1))")).toBe('4');
  });

  it('insert-to-section inserts a section where a note starts', () => {
    const env = new Environment();
    show(env, "(fill-template data-section a 100 4 1 '(60 61 62 63) mf 1)");
    show(env, "(fill-template data-section b 100 2 1 '(90 91) mf 1)");
    show(env, "(fill-template structured-section c 10 (insert-to-section a 200 b))");
    expect(sectionOf(env, 'c').notes.map((n) => [n.start, n.pitch])).toEqual([[0, 60], [100, 61], [200, 90], [300, 91], [400, 62], [500, 63]]);
  });

  it('chaotic-notes makes notes within the default ranges', () => {
    const env = new Environment();
    show(env, '(fill-template note-section ch 100 50 (chaotic-notes :number 50) 0)');
    const s = sectionOf(env, 'ch');
    expect(s.notes.length).toBe(50);
    for (const n of s.notes) { expect(n.pitch).toBeGreaterThanOrEqual(48); expect(n.pitch).toBeLessThanOrEqual(84); }
  });
});

describe('MIDI controller and program objects', () => {
  it('make controller values and program changes, combine, transform and export them', () => {
    const env = new Environment();
    show(env, "(fill-template controller-data-object cc1 100 4 1 '(0 40 80 120) 7 1 100)");
    const cc = sectionOf(env, 'cc1');
    expect(cc.ctrl!.map((c) => [c.start, c.number, c.value])).toEqual([[0, 7, 0], [100, 7, 40], [200, 7, 80], [300, 7, 120], [400, 7, 100]]);
    show(env, "(fill-template program-density-object pr 2 3 '(0 50 100) '(1 2 3) 2)");
    expect(sectionOf(env, 'pr').ctrl!.map((c) => [c.start, c.value, c.ch])).toEqual([[0, 1, 2], [1000, 2, 2], [2000, 3, 2]]);
    show(env, "(fill-template data-section ds 100 3 1 60 mf 1)");
    show(env, '(fill-template parallel-section par1 ds cc1)');
    expect(sectionOf(env, 'par1').ctrl!.length).toBe(5);
    show(env, "(fill-template transform t1 par1 :pitch (transpose 12) :whatever (controller-transform 'value (transpose 60)))");
    const t1 = sectionOf(env, 't1');
    expect(t1.notes[0].pitch).toBe(72);
    expect(t1.ctrl!.map((c) => c.value)).toEqual([60, 100, 127, 127, 127]);
    show(env, "(fill-template filter filt1 cc1 (other (controller-filter 'value (low-pass 60))) 'whatever nil)");
    expect(sectionOf(env, 'filt1').ctrl!.map((c) => c.value)).toEqual([0, 40]);
    const { events } = toEvents(t1.notes, {}, t1.ctrl);
    expect(events.filter((e) => e.kind === 'cc').length).toBe(5);
    const bytes = writeMidi(t1.notes, { ctrl: t1.ctrl }).bytes;
    const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join(' ');
    expect(hex).toContain('b0 07 3c');
    const pcBytes = [...writeMidi([], { ctrl: sectionOf(env, 'pr').ctrl }).bytes].map((b) => b.toString(16).padStart(2, '0')).join(' ');
    expect(pcBytes).toContain('c1 00');
  });

  it('a controller value object is one message at the start', () => {
    const env = new Environment();
    makeObject(env, { name: 'pan', type: 'controller-value', input: { value: '0', controller: '10', channel: '1' } }, 1);
    expect(sectionOf(env, 'pan').ctrl).toEqual([{ start: 0, type: 'cc', number: 10, value: 0, ch: 1 }]);
  });
});

import { newLive, streamRunner } from '../src/engine/index.js';
import { StreamPlayer } from '../src/io/streamplayer.js';

describe('streams', () => {
  it('a data stream steps through time and reads the live input as it goes', () => {
    const env = new Environment();
    env.live = newLive();
    show(env, "(fill-template make-midi-data-stream st 100 '(1 -1 2) (slider-value 1 40 80) (test-value 1) 1)");
    expect(env.records.get('st')!.output).toEqual({ stream: 'data-stream' });
    const ctx = new Ctx(env, 1);
    const r = streamRunner(env, 'st', ctx);
    const a = r.next(ctx);
    expect([a.at, a.notes[0].pitch, a.notes[0].vel]).toEqual([0, 40, 0]);
    env.live.sliders[1] = 1;
    env.live.test[1] = evalAll('(random-value 90 91)', ctx);
    const b = r.next(ctx);            // the rest
    expect([b.at, b.notes.length]).toEqual([100, 0]);
    const c = r.next(ctx);
    expect([c.at, c.notes[0].pitch, c.notes[0].dur]).toEqual([200, 80, 200]);
    expect([90, 91]).toContain(c.notes[0].vel);
  });

  it('external-value reads controller numbers or channels; parallel streams merge in time', () => {
    const env = new Environment();
    env.live = newLive();
    env.live.cc[7] = 127;
    env.live.ccByChannel[2] = 0;
    show(env, '(fill-template data-stream a 300 1 (external-value 7 40 80) mf 1)');
    show(env, '(fill-template controller-stream b 200 1 (ex 2 0 100) 10 2)');
    show(env, '(fill-template parallel-stream both a b)');
    const ctx = new Ctx(env, 1);
    const r = streamRunner(env, 'both', ctx);
    const steps = Array.from({ length: 5 }, () => r.next(ctx));
    expect(steps.map((s) => s.at)).toEqual([0, 0, 200, 300, 400]);
    expect(steps[0].notes[0]?.pitch ?? steps[1].notes[0].pitch).toBe(80);
    env.live.ccMode = 'channels';
    const cc = steps.find((s) => s.ctrl.length)!.ctrl[0];
    expect([cc.number, cc.ch]).toEqual([10, 2]);
  });

  it('the testing stream and the stream player', () => {
    const env = new Environment();
    const ctx = new Ctx(env, 1);
    const r = streamRunner(env, 'testing', ctx);
    let now = 0;
    let tick: (() => void) | undefined;
    const sent: { data: number[]; t?: number }[] = [];
    const sp = new StreamPlayer({ send: (data, t) => sent.push({ data, t }) }, {
      now: () => now, setInterval: (fn) => { tick = fn; return 1; }, clearInterval: () => { tick = undefined; },
    });
    sp.start(() => r.next(ctx), (e) => { throw e; });
    for (let i = 0; i < 40; i++) { now += 25; tick?.(); }
    const ons = sent.filter((m) => m.data[0] === 0x90);
    expect(ons.length).toBeGreaterThanOrEqual(4);
    expect(ons.every((m) => m.data[1] === 60)).toBe(true);
    sp.stop();
    expect(sent.filter((m) => m.data[0] === 0xb0 && m.data[1] === 123).length).toBeGreaterThanOrEqual(1);
    expect(sp.playing).toBe(false);
  });
});

import { NeedFile, serializeProject, parseProject, loadProject } from '../src/engine/index.js';
import { decodeSound } from '../src/engine/lib/files.js';
import { wavBytes } from '../src/engine/lib/rules.js';
import { withFileName } from '../src/ui/files.js';

const SPEAR = `par-text-partials-format
point-type time frequency amplitude
partials-count 3
partials-data
0 3 0.0 0.2
0.0 440.0 0.5 0.1 440.0 0.6 0.2 440.0 0.4
1 2 0.1 0.2
0.1 880.0 0.2 0.2 880.0 0.2
2 2 0.0 0.1
0.0 261.63 0.9 0.1 277.18 0.8
`;

describe('files, spectra and tracks', () => {
  const env = () => {
    const e = new Environment();
    e.files.set('voice.txt', { name: 'voice.txt', encoding: 'text', data: SPEAR });
    return e;
  };

  it('asks for a file it does not have, and names it in the expression afterwards', () => {
    expect(() => ev('(read-text-file)')).toThrow(NeedFile);
    expect(withFileName('(fill-template construct-stockpile s (read-spectrum-file :round 1))', 'read-spectrum-file', 'a b.txt'))
      .toBe('(fill-template construct-stockpile s (read-spectrum-file :file "a b.txt" :round 1))');
    expect(withFileName('(map-text (read-text-file))', 'read-text-file', 'x.txt')).toBe('(map-text (read-text-file "x.txt"))');
    const e = new Environment();
    e.files.set('words.txt', { name: 'words.txt', encoding: 'text', data: 'hello there 12 c4' });
    expect(show(e, '(read-text-file "/Users/joe/words.txt")')).toBe('(hello there 12 c4)');
  });

  it('reads a spectrum from SPEAR partials, loudest first, and the spectrum tools use it', () => {
    const e = env();
    show(e, '(fill-template construct-stockpile sp (read-spectrum-file :file "voice.txt" :round 1))');
    expect(show(e, '(spectrum->pitch sp)')).toBe('(60 69 81)');
    expect(show(e, '(spectrum->pitch sp :sort t :name t)')).toBe('(c4 a4 a5)');
    expect(show(e, '(spectrum->amp sp)')).toBe('(90 64 30)');
    expect(show(e, '(peaks? sp)')).toBe('3');
    expect(show(e, '(for-example (spectrum->chord sp 2) :number 1)')).toBe('((60 69))');
    expect(show(e, '(spectrum->range sp)')).toBe('(60 81)');
    expect(show(e, '(spectrum->pitch (limit-spectrum sp :low 65))')).toBe('(69 81)');
    expect(show(e, '(spectrum->pitch (spectrum->mirror 69 0 sp))')).toBe('(78 69 57)');
    expect(show(e, '(spectrum->structure sp 2 1 1)')).toBe('(in-parallel (a-note 1 60 90 1) (a-note 1 69 64 1))');
    expect(show(e, '(spectrum->window sp)')).toContain('a4');
  });

  it('reads tracks and maps them to notes', () => {
    const e = env();
    show(e, '(fill-template construct-stockpile v (read-tracks-file :file "voice.txt" :round 1))');
    expect(show(e, '(tracks? v)')).toBe('3');
    expect(show(e, '(pitch-track v 1)')).toBe('(69 69 69)');
    expect(show(e, '(pitch-track v 1 :filter t)')).toBe('(69)');
    show(e, "(fill-template structured-section m 1 (map-tracks v '(1 2) 1 :filter t))");
    const s = sectionOf(e, 'm');
    expect(s.notes.map((n) => [n.start, n.pitch])).toEqual([[0, 69], [100, 81]]);
  });

  it('sound files: decode what wavBytes writes; write-sf makes a sound object', () => {
    const bytes = wavBytes({ rate: 8000, samples: [0, 1000, -1000, 32767] });
    expect(decodeSound(bytes)).toEqual({ rate: 8000, samples: [0, 1000, -1000, 32767] });
    const e = new Environment();
    e.sampleRate = 8000;
    show(e, '(fill-template write-sf line-shape 100)');
    const out = e.records.get('sound1')!.output as unknown as { sound: { samples: number[] } };
    expect(out.sound.samples.length).toBe(100);
    expect(out.sound.samples[0]).toBe(-32767);
    expect(show(e, '(seconds->samples 2)')).toBe('16000');
    e.files.set('s.wav', { name: 's.wav', encoding: 'base64', data: btoa(String.fromCharCode(...bytes)) });
    expect(show(e, '(load-sound-file :file "s.wav" :size 2)')).toBe('(500 16884)');
  });

  it('files are saved with the project', () => {
    const e = env();
    const back = new Environment();
    loadProject(back, parseProject(serializeProject(e, 'p1', 'test')), 'replace');
    expect(back.files.get('voice.txt')?.data).toBe(SPEAR);
  });
});

describe('rules, wilhelmus and communities', () => {
  it('the default wilhelmus is the toolbox transcription of 62 notes', () => {
    const env = new Environment();
    show(env, '(fill-template structured-section w 150 wilhelmus)');
    const s = sectionOf(env, 'w');
    expect(s.notes.length).toBe(62);
    expect(s.notes.slice(0, 4).map((n) => n.pitch)).toEqual([62, 67, 67, 69]);
    show(env, '(fill-template note-section ws 150 62 (random-choice wilhelmus) 0)');
    expect(sectionOf(env, 'ws').notes.length).toBe(62);
  });

  it('rewrite expands rules (words with :reality nil, notes as a sequence)', () => {
    const env = new Environment();
    show(env, "(fill-template rule-stockpile g s -> (collect-things n v n) n -> (random-choice '(ann bob)) v -> sees)");
    expect(show(env, "(rewrite 's g :reality nil)")).toMatch(/^\((ann|bob) sees (ann|bob)\)$/);
    show(env, "(fill-template rule-stockpile r m -> (x y x) x -> (a-note 1 60 mf 1) y -> (a-note 2 62 mf 1))");
    show(env, "(fill-template structured-section rs 100 (rewrite 'm r :sequence t))");
    expect(sectionOf(env, 'rs').notes.map((n) => n.start)).toEqual([0, 100, 300]);
  });

  it('a community plays its members together; generate-community varies a section', () => {
    const env = new Environment();
    show(env, "(fill-template data-section ca 100 2 1 '(60 62) mf 1)");
    show(env, "(fill-template data-section cb 100 2 1 '(70 72) mf 2)");
    show(env, '(fill-template community com ca cb)');
    const c = sectionOf(env, 'com');
    expect(c.members).toEqual(['ca', 'cb']);
    expect(c.notes.length).toBe(4);
    show(env, "(fill-template generate-stockpile p1 4 (random-value c3 c5))");
    show(env, '(fill-template data-section s1 100 4 1 p1 mf 1)');
    show(env, '(fill-template generate-community gc 3 (remake&vary p1 s1))');
    expect(sectionOf(env, 'gc').notes.length).toBe(12);
  });
});

describe('repeated notes on the same key (playback)', () => {
  it('ends a note before the same key is struck again, so the note-off is sent first', () => {
    // Three repeated c4s, each starting where the previous one ends (0.1 + 0.2 style float sums too).
    const notes = [0, 100.00000000000001, 200].map((start) => ({ start, dur: 100, pitch: 60, vel: 64, ch: 1 }));
    const live = toEvents(notes, { repeatGapMs: 2 }).events.map((e) => [e.time, e.kind]);
    expect(live).toEqual([[0, 'on'], [98.00000000000001, 'off'], [100.00000000000001, 'on'], [198, 'off'], [200, 'on'], [300, 'off']]);
    // Files keep the notes exact (ordered off-before-on in the same tick).
    const file = toEvents(notes).events.map((e) => [Math.round(e.time), e.kind]);
    expect(file).toEqual([[0, 'on'], [100, 'off'], [100, 'on'], [200, 'off'], [200, 'on'], [300, 'off']]);
    // A different key or channel is left alone; a very short note keeps at least half of its time.
    const mixed = toEvents([{ start: 0, dur: 100, pitch: 60, vel: 64, ch: 1 }, { start: 100, dur: 100, pitch: 62, vel: 64, ch: 1 }, { start: 0, dur: 2, pitch: 70, vel: 64, ch: 1 }, { start: 2, dur: 2, pitch: 70, vel: 64, ch: 1 }], { repeatGapMs: 2 }).events;
    expect(mixed.filter((e) => e.key === 60 && e.kind === 'off')[0].time).toBe(100);
    expect(mixed.filter((e) => e.key === 70 && e.kind === 'off')[0].time).toBe(1);
  });
});

describe('rhythm names', () => {
  it('count in quarters, with dots, triplets, rests and ties', () => {
    expect(ev("(list w h q e s x q. q.. te tq -q -h. h+e q+te)")).toBe('(4 2 1 0.5 0.25 0.125 1.5 1.75 0.333 0.667 -1 -3 2.5 1.333)');
    expect(ev('t')).toBe('t');
    const env = new Environment();
    show(env, "(fill-template data-section rn (mm 120) 6 '(q e e -q te+q h.) 60 mf 1)");
    expect(sectionOf(env, 'rn').notes.map((n) => [Math.round(n.start), Math.round(n.dur)])).toEqual([[0, 500], [500, 250], [750, 250], [1500, 667], [2167, 1500]]);
    // An object with the same name comes first.
    show(env, "(fill-template specify-stockpile q 60 62)");
    expect(show(env, '(get-stockpile q)')).toBe('(60 62)');
  });
});

describe('repeating with a star', () => {
  it('splices N copies into a quoted list, and is a list on its own', () => {
    expect(ev("'(q e*5 h)")).toBe('(q e e e e e h)');
    expect(ev('e*3')).toBe('(e e e)');
    expect(ev("'(-e*2 q.*2 1/3*3 2*2)")).toBe('(-e -e q. q. 0.333 0.333 0.333 2 2)');
    expect(ev("(for-example (otf e*4 * 0.5) :number 4)")).toBe('(0.25 0.25 0.25 0.25)');
    // Other symbols with a star are left alone.
    expect(ev("'(a*3 * ** 3*x)")).toBe('(a*3 * ** 3*x)');
    expect(() => ev("'(e*0)")).toThrow(/count should be 1/);
    const env = new Environment();
    show(env, "(fill-template data-section st 1000 7 '(q e*5 h) 60 mf 1)");
    expect(sectionOf(env, 'st').notes.map((n) => n.start)).toEqual([0, 1000, 1500, 2000, 2500, 3000, 3500]);
  });
});
