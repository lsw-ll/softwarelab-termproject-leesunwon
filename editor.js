(function (root) {
  "use strict";

  const defaults = Object.freeze({
    frameSeconds: 0.02,
    minimumSeconds: 0.8,
    keepSeconds: 0.3,
    fixedThreshold: 0.012,
    calibrationSeconds: 0.25,
    noiseMultiplier: 2,
    minimumAdaptiveThreshold: 0.004,
  });

  function readWav(buffer) {
    const view = new DataView(buffer);
    const tag = (offset) => String.fromCharCode(
      ...new Uint8Array(buffer, offset, 4),
    );
    if (view.byteLength < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") {
      throw new Error("RIFF/WAVE 파일을 선택해 주세요.");
    }
    const end = 8 + view.getUint32(4, true);
    if (end < 12 || end > view.byteLength) throw new Error("WAV 크기 정보가 올바르지 않습니다.");
    let format;
    let data;
    for (let offset = 12; offset + 8 <= end;) {
      const size = view.getUint32(offset + 4, true);
      const start = offset + 8;
      if (start + size + (size % 2) > end) throw new Error("불완전한 WAV 청크입니다.");
      if (tag(offset) === "fmt " && size >= 16 && !format) {
        format = {
          type: view.getUint16(start, true),
          channels: view.getUint16(start + 2, true),
          sampleRate: view.getUint32(start + 4, true),
          alignment: view.getUint16(start + 12, true),
          bits: view.getUint16(start + 14, true),
        };
      }
      if (tag(offset) === "data" && !data) data = { start, size };
      offset = start + size + (size % 2);
    }
    if (!format || format.type !== 1 || format.channels !== 1 ||
        format.bits !== 16 || format.alignment !== 2 || !format.sampleRate) {
      throw new Error("16비트 모노 PCM WAV만 지원합니다.");
    }
    if (!data || data.size === 0 || data.size % 2 !== 0) {
      throw new Error("읽을 수 있는 PCM 샘플이 없습니다.");
    }
    const samples = new Int16Array(data.size / 2);
    for (let i = 0; i < samples.length; i++) {
      samples[i] = view.getInt16(data.start + 2 * i, true);
    }
    return { samples, sampleRate: format.sampleRate };
  }

  function writeWav(samples, sampleRate) {
    const bytes = samples.length * 2;
    const buffer = new ArrayBuffer(44 + bytes);
    const view = new DataView(buffer);
    function tag(offset, value) {
      for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
    }
    tag(0, "RIFF");
    view.setUint32(4, 36 + bytes, true);
    tag(8, "WAVE");
    tag(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    tag(36, "data");
    view.setUint32(40, bytes, true);
    for (let i = 0; i < samples.length; i++) view.setInt16(44 + 2 * i, samples[i], true);
    return buffer;
  }

  // Time-average square approximates (1/T) ∫ x(t)^2 dt.
  function rms(samples, start, end) {
    let power = 0;
    for (let i = start; i < end; i++) power += (samples[i] / 32768) ** 2;
    return Math.sqrt(power / (end - start));
  }

  function edit(samples, sampleRate, mode = "adaptive", options = {}) {
    const settings = { ...defaults, ...options };
    if (mode !== "fixed" && mode !== "adaptive") throw new Error("알 수 없는 검출 방식입니다.");
    if (!(settings.keepSeconds >= 0 && settings.keepSeconds < settings.minimumSeconds)) {
      throw new Error("남길 정적 길이는 검출할 최소 길이보다 짧아야 합니다.");
    }
    const frameSize = Math.max(1, Math.round(sampleRate * settings.frameSeconds));
    const minSize = Math.round(sampleRate * settings.minimumSeconds);
    const keepSize = Math.round(sampleRate * settings.keepSeconds);
    const calibrationEnd = Math.min(samples.length,
      Math.max(1, Math.round(sampleRate * settings.calibrationSeconds)));
    const noiseRms = rms(samples, 0, calibrationEnd);
    const threshold = mode === "fixed" ? settings.fixedThreshold :
      Math.max(settings.minimumAdaptiveThreshold, settings.noiseMultiplier * noiseRms);
    const cuts = [];
    let runStart = -1;

    function closeRun(end) {
      if (runStart >= 0 && end - runStart >= minSize && end - runStart > keepSize) {
        const start = runStart + Math.floor(keepSize / 2);
        const stop = end - Math.ceil(keepSize / 2);
        cuts.push({ quietStart: runStart, quietEnd: end, start, end: stop });
      }
      runStart = -1;
    }

    for (let start = 0; start < samples.length; start += frameSize) {
      const end = Math.min(start + frameSize, samples.length);
      if (rms(samples, start, end) <= threshold) {
        if (runStart < 0) runStart = start;
      } else {
        closeRun(start);
      }
    }
    closeRun(samples.length);

    const removed = cuts.reduce((total, cut) => total + cut.end - cut.start, 0);
    const edited = new Int16Array(samples.length - removed);
    let source = 0;
    let destination = 0;
    for (const cut of cuts) {
      edited.set(samples.subarray(source, cut.start), destination);
      destination += cut.start - source;
      source = cut.end;
    }
    edited.set(samples.subarray(source), destination);
    return { samples: edited, cuts, removed, threshold, noiseRms };
  }

  function cutsCsv(cuts, sampleRate) {
    const rows = cuts.map((cut) =>
      [cut.quietStart, cut.quietEnd, cut.start, cut.end, cut.end - cut.start]
        .map((value) => (value / sampleRate).toFixed(6)).join(","));
    return ["quiet_start_s,quiet_end_s,cut_start_s,cut_end_s,removed_s", ...rows].join("\n") + "\n";
  }

  const api = { readWav, writeWav, edit, cutsCsv, defaults };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.SilenceEditor = api;
})(globalThis);
