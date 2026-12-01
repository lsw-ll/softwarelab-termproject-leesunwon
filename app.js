"use strict";

const editor = globalThis.SilenceEditor;
const get = (id) => document.getElementById(id);
const input = get("wav-file");
const select = get("mode");
const button = get("process");
const status = get("status");
const section = get("result");
const canvas = get("wave");
let ownedUrls = [];
let preview;
for (const id of ["original-audio", "edited-audio"]) {
  get(id).addEventListener("play", (event) => {
    for (const other of document.querySelectorAll("audio")) {
      if (other !== event.target) other.pause();
    }
  });
}

function announce(message, error = false) {
  status.textContent = message;
  status.dataset.error = error;
}

function resetResult() {
  section.hidden = true;
  preview = undefined;
  for (const id of ["original-audio", "edited-audio"]) {
    const player = get(id);
    player.pause();
    player.removeAttribute("src");
    player.load();
  }
  for (const url of ownedUrls) URL.revokeObjectURL(url);
  ownedUrls = [];
}

input.addEventListener("change", () => {
  resetResult();
  button.disabled = !input.files.length;
  announce(input.files.length ? "파일이 선택되었습니다." : "WAV 파일을 선택해 주세요.");
});

select.addEventListener("change", () => {
  get("mode-hint").textContent = select.value === "fixed"
    ? "일정한 기준으로 조용한 구간을 찾습니다."
    : "첫 0.25초에 목소리가 없는 녹음에 쓰세요. 저장 전에 편집본을 확인하세요.";
  if (preview) announce("검출 방식이 변경되었습니다. 다시 실행하면 결과가 갱신됩니다.");
});

function blobUrl(content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  ownedUrls.push(url);
  return url;
}

function formatTime(value) {
  return `${value.toFixed(2)}초`;
}

function drawWave() {
  if (!preview) return;
  const { samples, sampleRate, cuts } = preview;
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const resolution = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * resolution);
  canvas.height = Math.round(height * resolution);
  const ctx = canvas.getContext("2d");
  ctx.scale(resolution, resolution);

  const plotWidth = Math.floor(width - 32);
  const plotHeight = height - 31;
  const left = 16;
  const mid = plotHeight / 2;
  const x = (sample) => left + sample / samples.length * plotWidth;
  ctx.fillStyle = "#eaf0ea";
  ctx.fillRect(left, 0, plotWidth, plotHeight);
  ctx.fillStyle = "#edccad";
  for (const cut of cuts) ctx.fillRect(x(cut.start), 0, x(cut.end) - x(cut.start), plotHeight);
  ctx.strokeStyle = "#779287";
  ctx.beginPath();
  ctx.moveTo(left, mid);
  ctx.lineTo(left + plotWidth, mid);
  ctx.stroke();

  let peak = 1;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  const scale = (mid - 10) / peak;
  ctx.strokeStyle = "#194a3b";
  ctx.beginPath();
  for (let column = 0; column < plotWidth; column++) {
    const start = Math.floor(column / plotWidth * samples.length);
    const end = Math.max(start + 1, Math.floor((column + 1) / plotWidth * samples.length));
    let lo = 0;
    let hi = 0;
    for (let i = start; i < end; i++) {
      lo = Math.min(lo, samples[i]);
      hi = Math.max(hi, samples[i]);
    }
    ctx.moveTo(left + column + 0.5, mid - hi * scale);
    ctx.lineTo(left + column + 0.5, mid - lo * scale);
  }
  ctx.stroke();

  ctx.fillStyle = "#315247";
  ctx.font = "12px system-ui";
  const count = width < 440 ? 4 : 7;
  for (let i = 0; i < count; i++) {
    const sample = i * samples.length / (count - 1);
    ctx.textAlign = i === 0 ? "left" : i === count - 1 ? "right" : "center";
    ctx.fillText(`${(sample / sampleRate).toFixed(1)} s`, x(sample), height - 9);
  }
}

function showResult(file, source, result, originalFile) {
  const { samples, sampleRate } = source;
  const stem = file.name.replace(/\.wav$/i, "");
  const wavUrl = blobUrl(editor.writeWav(result.samples, sampleRate), "audio/wav");
  get("original-audio").src = blobUrl(originalFile, "audio/wav");
  get("edited-audio").src = wavUrl;
  get("download-wav").href = wavUrl;
  get("download-wav").download = `${stem}_edited.wav`;
  get("download-csv").href = blobUrl(editor.cutsCsv(result.cuts, sampleRate), "text/csv;charset=utf-8");
  get("download-csv").download = `${stem}_cuts.csv`;
  get("original-length").textContent = formatTime(samples.length / sampleRate);
  get("edited-length").textContent = formatTime(result.samples.length / sampleRate);
  get("saved-length").textContent = formatTime(result.removed / sampleRate);
  get("details").textContent = `20ms 프레임 · 정적 최소 0.8초 · 구간별 0.3초 보존 · RMS 임계값 ${result.threshold.toFixed(4)}`;
  const tbody = get("cut-list");
  tbody.replaceChildren();
  for (const cut of result.cuts) {
    const row = tbody.insertRow();
    for (const value of [
      `${formatTime(cut.quietStart / sampleRate)} – ${formatTime(cut.quietEnd / sampleRate)}`,
      `${formatTime(cut.start / sampleRate)} – ${formatTime(cut.end / sampleRate)}`,
      formatTime((cut.end - cut.start) / sampleRate),
    ]) row.insertCell().textContent = value;
  }
  if (!result.cuts.length) {
    const cell = tbody.insertRow().insertCell();
    cell.colSpan = 3;
    cell.textContent = "검출된 긴 정적이 없습니다.";
  }
  preview = { samples, sampleRate, cuts: result.cuts };
  section.hidden = false;
  drawWave();
  announce(`편집 완료 · 정적 ${result.cuts.length}개 · ${select.selectedOptions[0].textContent}`);
}

new ResizeObserver(drawWave).observe(canvas);

button.addEventListener("click", async () => {
  const file = input.files[0];
  if (!file) return;
  resetResult();
  button.disabled = input.disabled = select.disabled = true;
  announce("WAV를 분석하고 있습니다.");
  try {
    if (file.size > 50_000_000) throw new Error("50 MB 이하의 WAV를 선택해 주세요.");
    const buffer = await file.arrayBuffer();
    const source = editor.readWav(buffer);
    const result = editor.edit(source.samples, source.sampleRate, select.value);
    showResult(file, source, result, buffer);
  } catch (error) {
    resetResult();
    announce(error.message || "WAV를 처리할 수 없습니다.", true);
  } finally {
    button.disabled = input.disabled = select.disabled = false;
  }
});
