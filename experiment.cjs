"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { readWav, writeWav, edit, cutsCsv, defaults } = require("./editor.js");

const sampleRate = 16000;
const layout = [
  { label: "calibration", seconds: 0.4, amplitude: 0 },
  { label: "active", seconds: 1.0, amplitude: 0.20 },
  { label: "long_pause", seconds: 1.2, amplitude: 0 },
  { label: "soft_active", seconds: 0.9, amplitude: 0.037 },
  { label: "short_pause", seconds: 0.4, amplitude: 0 },
  { label: "active", seconds: 1.1, amplitude: 0.20 },
  { label: "long_pause", seconds: 1.0, amplitude: 0 },
  { label: "active", seconds: 0.8, amplitude: 0.15 },
];
const truth = [];
let position = 0;
for (const { label, seconds, amplitude } of layout) {
  const end = position + Math.round(seconds * sampleRate);
  truth.push({ label, start: position, end, amplitude });
  position = end;
}
const base = new Float64Array(position);
for (const { start, end, amplitude } of truth) {
  for (let i = start; i < end; i++) {
    const t = (i - start) / sampleRate;
    const envelope = 0.89 + 0.11 * Math.cos(2 * Math.PI * 3 * t);
    const tone = 0.77 * Math.sin(2 * Math.PI * 180 * t) +
      0.16 * Math.sin(2 * Math.PI * 430 * t) + 0.07 * Math.sin(2 * Math.PI * 860 * t);
    base[i] = amplitude * envelope * tone;
  }
}

function gaussian(seed) {
  function uniform() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return (seed + 0.5) / 2 ** 32;
  }
  return () => Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
}

function makeSample(noiseSigma, seed) {
  const random = gaussian(seed);
  return Int16Array.from(base, (x) => Math.max(-32768,
    Math.min(32767, Math.round((x + (noiseSigma ? noiseSigma * random() : 0)) * 32768))));
}

function overlap(a, b) {
  return Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
}

function evaluate(result) {
  const active = truth.filter((region) => region.amplitude > 0);
  const pauses = truth.filter((region) => region.label === "long_pause");
  const activeTotal = active.reduce((total, region) => total + region.end - region.start, 0);
  const keep = Math.round(defaults.keepSeconds * sampleRate);
  const targets = pauses.map((region) => region.end - region.start - keep);
  const idealRemoved = targets.reduce((a, b) => a + b, 0);
  const deletedActive = active.reduce((total, region) => total +
    result.cuts.reduce((sum, cut) => sum + overlap(region, cut), 0), 0);
  const removedPerPause = pauses.map((region) =>
    result.cuts.reduce((total, cut) => total + overlap(region, cut), 0));
  const missedQuiet = targets.reduce((total, target, i) =>
    total + Math.max(0, target - removedPerPause[i]), 0);
  const maxPauseError = Math.max(...targets.map((target, i) => Math.abs(target - removedPerPause[i])));
  return {
    activeLostSeconds: deletedActive / sampleRate,
    activeLostPct: 100 * deletedActive / activeTotal,
    missedRemovalPct: 100 * missedQuiet / idealRemoved,
    lengthErrorMs: 1000 * Math.abs(result.removed - idealRemoved) / sampleRate,
    maxPauseErrorMs: 1000 * maxPauseError / sampleRate,
  };
}

function saveWav(name, samples, folder) {
  fs.writeFileSync(path.join(folder, name), Buffer.from(writeWav(samples, sampleRate)));
}

const dataDir = path.join(__dirname, "..", "data");
const resultsDir = path.join(__dirname, "..", "results");
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(resultsDir, { recursive: true });
const clean = makeSample(0, 2026);
const demoNoise = makeSample(0.02, 2026);
saveWav("synthetic_clean.wav", clean, dataDir);
saveWav("synthetic_noise_0020.wav", demoNoise, dataDir);
const loaded = fs.readFileSync(path.join(dataDir, "synthetic_clean.wav"));
const roundTrip = readWav(Uint8Array.from(loaded).buffer);
assert.deepEqual(roundTrip, { samples: clean, sampleRate });
assert.throws(() => readWav(new ArrayBuffer(10)), /RIFF/);
const badChannels = Uint8Array.from(loaded).buffer;
new DataView(badChannels).setUint16(22, 2, true);
assert.throws(() => readWav(badChannels), /모노/);
assert.throws(() => readWav(Uint8Array.from(loaded.subarray(0, -1)).buffer), /크기/);
const inputWithJunk = new Uint8Array(loaded.length + 12);
inputWithJunk.set(loaded.subarray(0, 12));
inputWithJunk.set([74, 85, 78, 75, 3, 0, 0, 0, 1, 2, 3, 0], 12);
inputWithJunk.set(loaded.subarray(12), 24);
new DataView(inputWithJunk.buffer).setUint32(4, inputWithJunk.length - 8, true);
assert.deepEqual(readWav(inputWithJunk.buffer), roundTrip);

const labels = truth.map(({ label, start, end }) => [label, start / sampleRate, end / sampleRate]);
fs.writeFileSync(path.join(dataDir, "ground_truth.csv"),
  ["label,start_s,end_s", ...labels.map((row) => row.join(","))].join("\n") + "\n");
const noiseLevels = [0, 0.004, 0.010, 0.020, 0.040, 0.070];
const seeds = Array.from({ length: 10 }, (_, i) => 2026 + i);
const rows = [];
for (const sigma of noiseLevels) {
  for (const seed of seeds) {
    const samples = makeSample(sigma, seed);
    for (const mode of ["fixed", "adaptive"]) {
      const result = edit(samples, sampleRate, mode);
      const measurements = evaluate(result);
      if (sigma === 0) {
        assert.equal(result.cuts.length, 2);
        assert.equal(measurements.activeLostSeconds, 0);
        assert.ok(measurements.maxPauseErrorMs <= 50);
        assert.equal(result.samples.length, samples.length - result.removed);
      }
      rows.push({
        sigma, seed, mode, threshold: result.threshold, cuts: result.cuts.length,
        inputSeconds: samples.length / sampleRate, outputSeconds: result.samples.length / sampleRate,
        ...measurements,
      });
    }
  }
}

const columns = Object.keys(rows[0]);
fs.writeFileSync(path.join(resultsDir, "metrics.csv"),
  [columns.join(","), ...rows.map((row) => columns.map((column) => row[column]).join(","))]
    .join("\n") + "\n");
for (const [name, samples] of [["clean", clean], ["noise_0020", demoNoise]]) {
  for (const mode of ["fixed", "adaptive"]) {
    const result = edit(samples, sampleRate, mode);
    saveWav(`edited_${name}_${mode}.wav`, result.samples, resultsDir);
    fs.writeFileSync(path.join(resultsDir, `cuts_${name}_${mode}.csv`),
      cutsCsv(result.cuts, sampleRate));
  }
}

const metrics = noiseLevels.flatMap((sigma) => ["fixed", "adaptive"].map((mode) => {
  const group = rows.filter((row) => row.sigma === sigma && row.mode === mode);
  function mean(key) {
    return Number((group.reduce((sum, row) => sum + row[key], 0) / group.length).toFixed(3));
  }
  return {
    sigma, mode, activeLostPct: mean("activeLostPct"), missedRemovalPct: mean("missedRemovalPct"),
    lengthErrorMs: mean("lengthErrorMs"), outputSeconds: mean("outputSeconds"),
  };
}));
const summary = { sampleRate, seeds, inputSeconds: clean.length / sampleRate, idealOutputSeconds: 5.2, metrics };
fs.writeFileSync(path.join(resultsDir, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
console.log("WAV parser and clean-edit checks passed.");
console.table(metrics);
