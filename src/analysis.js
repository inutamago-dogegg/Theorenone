// Background feature extraction. Input PCM remains on this machine.
self.onmessage = ({ data: { left, right, harmony, method } }) => {
  if (method === "parts" || method === "persistent" || method === "melody") {
    const data = inspectParts(left, right, method === "persistent", method === "melody");
    self.postMessage(
      data,
      data.parts.flat().map((x) => x.buffer),
    );
    return;
  }
  if (harmony) {
    self.postMessage(estimateHarmony(left, right, harmony));
    return;
  }
  const transient = method === "transient";
  let previous = 0;
  const hop = 441,
    blocks = Math.ceil(left.length / hop),
    energy = new Float32Array(blocks);
  let mid = 0,
    side = 0,
    peak = 0,
    changes = 0,
    maxBlock = 0;
  let envelope = new Float32Array(700);
  // Complementary one-pole filters. Relative energies are descriptive features.
  const bass = 1 - Math.exp((-2 * Math.PI * 250) / 44100),
    treble = 1 - Math.exp((-2 * Math.PI * 4000) / 44100);
  const lo = [0, 0],
    hi = [0, 0],
    bands = [0, 0, 0];
  for (let i = 0; i < left.length; i++) {
    let l = left[i],
      r = right[i],
      sum = (l + r) * 0.5;
    for (let c = 0; c < 2; c++) {
      const v = c ? r : l;
      lo[c] += bass * (v - lo[c]);
      hi[c] += treble * (v - hi[c]);
      bands[0] += lo[c] ** 2;
      bands[1] += (hi[c] - lo[c]) ** 2;
      bands[2] += (v - hi[c]) ** 2;
    }
    mid += sum * sum;
    side += (l - r) ** 2 * 0.25;
    peak = Math.max(peak, Math.abs(l), Math.abs(r));
    if (i && l >= 0 !== left[i - 1] >= 0) changes++;
    let k = Math.floor((i * 700) / left.length);
    envelope[k] = Math.max(envelope[k], Math.abs(l), Math.abs(r));
    energy[Math.floor(i / hop)] += transient
      ? (sum - previous) ** 2
      : sum * sum;
    previous = sum;
  }
  for (let j = 1; j < blocks; j++) if (energy[j] > energy[maxBlock]) maxBlock = j;
  const loud = energy.map((v, j) => j ? Math.max(0, Math.sqrt(v) - Math.sqrt(energy[j - 1])) : 0);
  const flux = onsets(left, right, hop, blocks);
  let bpm = null,
    beatLag = blocks >= 400 ? beatPeriod(flux) : 0;
  if (beatLag) {
    bpm = beatTempo(flux, beatLag);
    beatLag = 6000 / bpm;
  }
  let start = Math.max(0, Math.min(left.length - 4096, maxBlock * hop));
  let root = null,
    confidence = 0;
  for (let lag = 18; lag < 1000; lag++) {
    let sum = 0,
      e = 0;
    for (let i = start; i < start + 3000 && i + lag < left.length; i += 2) {
      let a = left[i],
        b = left[i + lag];
      sum += a * b;
      e += a * a + b * b;
    }
    let r = (2 * sum) / (e + 1e-9);
    if (r > confidence + 0.002 && r > 0.68) {
      confidence = r;
      root = Math.round(69 + 12 * Math.log2(44100 / lag / 440));
    }
  }
  let offset = 0;
  if (bpm) {
    const weights = new Float64Array(Math.ceil(beatLag));
    // 細かい刻みの出だしに、音量の大きい出だし(キックやベース)を重ねて、裏拍を拍と取り違えないようにする。
    const total = (values) => values.reduce((s, v) => s + v, 0) + 1e-9;
    const fine = total(flux), heavy = total(loud);
    for (let i = 0; i < blocks; i++) weights[Math.floor(i % beatLag)] += flux[i] / fine + (2 * loud[i]) / heavy;
    offset = weights.indexOf(Math.max(...weights)) / 100;
  }

  let meter = null,
    downbeat = 0,
    meterScore = 0;
  if (bpm) {
    const accents = [];
    for (
      let at = offset * 100;
      at + beatLag < blocks;
      at += beatLag
    ) {
      const beat = Math.round(at);
      let sum = 0;
      for (let i = Math.max(0, beat - 4); i <= beat + 4; i++) sum += loud[i];
      accents.push(sum);
    }
    const moves = harmonyMoves(left, right, offset * 44100, beatLag * hop, accents.length);
    // 何拍ごとに同じ強さと和音の動きが戻るか。
    const again = (values, count) => {
      const mean = values.reduce((s, v) => s + v, 0) / values.length;
      let product = 0, norm = 0;
      for (let i = count; i < values.length; i++) {
        const x = values[i] - mean, y = values[i - count] - mean;
        product += 2 * x * y;
        norm += x * x + y * y;
      }
      return product / (norm + 1e-8);
    };
    for (const count of [2, 3, 4, 5, 6, 7]) {
      if (accents.length < count * 4) continue;
      const score = Math.max(again(accents, count), (again(accents, count) + again(moves, count)) / 2) -
        (count % 2 || count === 6 ? 0.15 : 0); // 3音の分散和音などを3拍子と取り違えない
      if (score > 0.2 && score > meterScore + 0.035) {
        meterScore = score;
        meter = count;
      }
    }
    if (meter) {
      // 2拍ごとに戻る曲は、キックとスネアが交互の4拍子とみなす。
      if (meter === 2) meter = 4;
      const share = (values, k) => {
        const own = values.filter((_, i) => i % meter === k);
        return (own.reduce((a, b) => a + b, 0) / own.length) * values.length /
          (values.reduce((a, b) => a + b, 0) + 1e-9);
      };
      const score = Array.from({ length: meter }, (_, k) => share(accents, k) + 2 * share(moves, k));
      downbeat = score.indexOf(Math.max(...score));
    }
  }
  const power = bands.reduce((a, b) => a + b, 0);
  const profile =
    power > 1e-10
      ? [...bands.map((x) => x / power), Math.sqrt(side / (mid + side))]
      : null;
  self.postMessage({
    profile,
    meter,
    downbeat,
    meterScore,
    offset,
    algorithm: transient ? "differenced-flux/2" : "flux-autocorrelation/2",
    bpm,
    root,
    confidence,
    width: Math.sqrt(side / (mid + side + 1e-12)),
    rms: Math.sqrt((mid + side) / left.length),
    peak,
    crossings: (changes * 44100) / left.length,
    envelope: Array.from(envelope),
  });
};

// 音の出だしの強さ。全体の音量だけで測ると、伸びている和音やベースに拍が埋もれるので、
// 高さの帯ごとに、音量の対数が増えた分を足す。
function onsets(left, right, hop, blocks) {
  const size = 1024, half = size / 2, levels = Math.log2(size);
  const window = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  const turn = Float64Array.from({ length: half }, (_, i) => (-2 * Math.PI * i) / size);
  const cos = turn.map(Math.cos), sin = turn.map(Math.sin);
  const order = Uint16Array.from({ length: size }, (_, i) => {
    let r = 0;
    for (let b = 0; b < levels; b++) if (i & (1 << b)) r |= 1 << (levels - 1 - b);
    return r;
  });
  // 低い所は1本ずつ、上は4分の1オクターブほどずつ。
  const edges = [1];
  while (edges.at(-1) < 350) edges.push(Math.max(edges.at(-1) + 1, Math.round(edges.at(-1) * 1.19)));
  const count = edges.length - 1, re = new Float64Array(size), im = new Float64Array(size);
  let before = new Float64Array(count), now = new Float64Array(count);
  const rise = new Float32Array(blocks);
  for (let j = 0; j < blocks; j++) {
    const from = j * hop - half;
    for (let i = 0; i < size; i++) {
      const at = from + i;
      re[order[i]] = at >= 0 && at < left.length ? (left[at] + right[at]) * window[i] : 0;
    }
    im.fill(0);
    for (let n = 2; n <= size; n *= 2) {
      const h = n / 2, skip = size / n;
      for (let i = 0; i < size; i += n)
        for (let k = 0; k < h; k++) {
          const p = i + k, q = p + h, c = cos[k * skip], s = sin[k * skip];
          const x = re[q] * c - im[q] * s, y = re[q] * s + im[q] * c;
          re[q] = re[p] - x;
          im[q] = im[p] - y;
          re[p] += x;
          im[p] += y;
        }
    }
    let sum = 0;
    for (let b = 0; b < count; b++) {
      let power = 0;
      for (let k = edges[b]; k < edges[b + 1]; k++) power += re[k] ** 2 + im[k] ** 2;
      now[b] = Math.log1p(10 * Math.sqrt(power));
      sum += Math.max(0, now[b] - before[b]);
    }
    if (j) rise[j] = sum / count;
    [before, now] = [now, before];
  }
  // 前後0.4秒の平均より強い所だけを残す。
  const out = new Float32Array(blocks), reach = 40;
  let total = 0;
  for (let i = 0; i < Math.min(blocks, reach); i++) total += rise[i];
  for (let j = 0; j < blocks; j++) {
    if (j + reach < blocks) total += rise[j + reach];
    if (j - reach - 1 >= 0) total -= rise[j - reach - 1];
    const width = Math.min(blocks - 1, j + reach) - Math.max(0, j - reach) + 1;
    out[j] = Math.max(0, rise[j] - total / width);
  }
  return out;
}

// 1拍から4小節たっても重なる長さを拍とみなす。同じくらい重なる時は、人が足で拍を取りやすい速さに寄せる。
function beatPeriod(flux) {
  const blocks = flux.length, top = Math.min(1700, blocks - 200);
  const pulse = flux.map((v, i) => ((flux[i - 1] ?? 0) + 2 * v + (flux[i + 1] ?? 0)) / 4);
  const mean = pulse.reduce((s, v) => s + v, 0) / blocks;
  let norm = 0;
  for (let i = 0; i < blocks; i++) norm += (pulse[i] -= mean) ** 2;
  if (norm < 1e-6) return 0;
  const same = new Float64Array(top + 2);
  for (let lag = 8; lag <= top; lag++) {
    let sum = 0;
    for (let i = lag; i < blocks; i++) sum += pulse[i] * pulse[i - lag];
    same[lag] = ((sum / norm) * blocks) / (blocks - lag);
  }
  // 長い倍数ほど、わずかな速さの違いで山を外すので、その分だけ前後も見る。
  const near = (lag, spread = 0) => {
    const from = Math.floor(lag - spread), to = Math.ceil(lag + spread);
    return to > top ? null : Math.max(...same.subarray(from, to + 1));
  };
  let best = 0, found = 0;
  for (let lag = 27; lag <= 105; lag += 0.25) {
    // 拍の間は、半分か3分の1で刻まれる。付点の長さを拍と取り違えないために見る。
    let sum = Math.max(near(lag / 2), 0.7 * near(lag / 3)), weight = 1;
    for (const [times, w] of [[1, 1], [2, 1], [3, 0.5], [4, 1], [8, 1], [16, 1]]) {
      const v = near(lag * times, times / 8);
      if (v === null) continue;
      sum += w * v;
      weight += w;
    }
    const score = (sum / weight) * Math.exp(-0.5 * (Math.log2(6000 / lag / 115) / 1.1) ** 2);
    if (score > best) {
      best = score;
      found = lag;
    }
  }
  return best > 0.04 ? found : 0;
}

// A 10 ms lag alone is up to 1.7% off, which drifts by bars over a whole song.
// Search between neighbouring lags for the pulse that stays in phase to the end.
function beatTempo(flux, lag) {
  const lo = 1 / (lag + 0.7), hi = 1 / (lag - 0.7);
  const steps = Math.ceil((hi - lo) * flux.length * 12);
  let best = -1, found = 1 / lag;
  for (let k = 0; k <= steps; k++) {
    const freq = lo + ((hi - lo) * k) / steps;
    let score = 0;
    for (const harmonic of [1, 2]) {
      const turn = 2 * Math.PI * freq * harmonic;
      const c = Math.cos(turn), s = Math.sin(turn);
      let x = 1, y = 0, re = 0, im = 0;
      for (let i = 0; i < flux.length; i++) {
        re += flux[i] * x;
        im += flux[i] * y;
        const next = x * c - y * s;
        y = x * s + y * c;
        x = next;
      }
      score += Math.hypot(re, im);
    }
    if (score > best) {
      best = score;
      found = freq;
    }
  }
  const bpm = 6000 * found, whole = Math.round(bpm);
  // Most recordings keep a whole number; allow for the length of the excerpt.
  return Math.abs(bpm - whole) < Math.max(0.1, 800 / flux.length) ? whole : Math.round(bpm * 100) / 100;
}

// How far the pitch classes of each beat are from those of the beat before.
function harmonyMoves(left, right, offset, beat, count) {
  const n = Math.min(2048, Math.floor(beat / 4)), window = new Float64Array(n);
  let previous;
  return Array.from({ length: count }, (_, i) => {
    const start = Math.floor(offset + (i + 0.55) * beat - n * 2);
    for (let j = 0; j < n; j++) {
      const k = start + 4 * j;
      window[j] = k < 0 || k + 3 >= left.length ? 0 :
        (left[k] + left[k + 1] + left[k + 2] + left[k + 3] +
         right[k] + right[k + 1] + right[k + 2] + right[k + 3]) *
        (1 - Math.cos((2 * Math.PI * j) / n));
    }
    const chroma = new Float64Array(12);
    for (let bin = 0; bin < 36; bin++) {
      const coeff = 2 * Math.cos((2 * Math.PI * 440 * 2 ** ((bin + 48 - 69) / 12)) / 11025);
      let a = 0, b = 0;
      for (let j = 0; j < n; j++) [a, b] = [window[j] + coeff * a - b, a];
      chroma[bin % 12] += Math.sqrt(Math.max(0, a * a + b * b - coeff * a * b));
    }
    const sum = chroma.reduce((x, y) => x + y, 0) + 1e-9;
    const current = chroma.map((x) => x / sum);
    const move = previous ? current.reduce((t, x, k) => t + Math.abs(x - previous[k]), 0) : 0;
    previous = current;
    return move;
  });
}

// Downsampled, windowed Goertzel measurements aggregated into pitch classes.
function estimateHarmony(left, right, { bar, offset }) {
  const names = "C C# D D# E F F# G G# A A# B".split(" ");
  const bins = Array.from(
    { length: 48 },
    (_, i) =>
      2 * Math.cos((2 * Math.PI * 440 * 2 ** ((i + 36 - 69) / 12)) / 11025),
  );
  const groups = [], levels = [];
  for (let pos = offset; pos < left.length && groups.length < 256; pos += bar) {
    const width = Math.min(left.length - pos, bar),
      n = Math.min(4096, Math.floor(width / 4)),
      power = new Float64Array(12),
      spectrum = new Float64Array(bins.length);
    if (n < 512) break;
    const data = new Float64Array(n);
    // Listen late in each beat, after the drums have decayed.
    for (const center of [0.17, 0.42, 0.67, 0.92]) {
      let start = Math.floor(pos + center * (width - n * 4));
      for (let j = 0; j < n; j++) {
        const k = start + 4 * j;
        data[j] =
          ((left[k] +
            left[k + 1] +
            left[k + 2] +
            left[k + 3] +
            right[k] +
            right[k + 1] +
            right[k + 2] +
            right[k + 3]) *
            (1 - Math.cos((2 * Math.PI * j) / n))) /
          16;
      }
      for (let i = 0; i < bins.length; i++) {
        let a = 0,
          b = 0;
        const coeff = bins[i];
        for (let j = 0; j < n; j++) {
          let v = data[j] + coeff * a - b;
          b = a;
          a = v;
        }
        const strength = Math.sqrt(Math.max(0, a * a + b * b - coeff * a * b));
        power[i % 12] += strength;
        spectrum[i] += strength;
      }
    }
    let best = 0,
      second = 0,
      symbol = "N.C.";
    const sum = power.reduce((a, b) => a + b, 0);
    for (let k = 0; k < 12; k++)
      for (const third of [3, 4]) {
        const score =
          (power[k] + power[(k + third) % 12] + power[(k + 7) % 12]) /
          (sum + 1e-9);
        if (score > best) {
          second = best;
          best = score;
          symbol = names[k] + (third === 3 ? "m" : "");
        } else second = Math.max(second, score);
      }
    levels.push(sum);
    groups.push({
      start: Math.floor(pos),
      coverage: width / bar,
      symbol: sum < 0.01 || best < 0.36 ? "N.C." : symbol,
      margin: best - second,
      peaks: Array.from({ length: 12 }, (_, pc) => {
        let peak = pc;
        for (let j = pc + 12; j < spectrum.length; j += 12)
          if (spectrum[j] > spectrum[peak]) peak = j;
        return { pitch: peak + 36, level: spectrum[peak] };
      }),
    });
  }
  // 終わりの残響だけの小節は、和音として数えない。
  const usual = levels.slice().sort((a, b) => a - b)[levels.length >> 1];
  while (groups.length > 1 && levels[groups.length - 1] < usual * 0.25) groups.pop();
  return groups;
}

// Hann-windowed overlap-add. Each bin is partitioned into complementary masks.
function inspectParts(left, right, persistent, melody = false) {
  const N = 2048,
    H = 512;
  const win = Float64Array.from(
    { length: N },
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N),
  );
  const cos = Float64Array.from(win, (_, i) => Math.cos((2 * Math.PI * i) / N));
  const sin = Float64Array.from(win, (_, i) => Math.sin((2 * Math.PI * i) / N));
  function fft(re, im, inverse) {
    for (let i = 1, j = 0; i < N; i++) {
      let bit = N >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        [re[i], re[j]] = [re[j], re[i]];
        [im[i], im[j]] = [im[j], im[i]];
      }
    }
    for (let len = 2; len <= N; len *= 2) {
      const half = len / 2,
        stride = N / len;
      for (let start = 0; start < N; start += len)
        for (let k = 0; k < half; k++) {
          const i = start + k,
            j = i + half,
            c = cos[k * stride],
            s = sin[k * stride] * (inverse ? 1 : -1);
          const x = c * re[j] - s * im[j],
            y = s * re[j] + c * im[j];
          re[j] = re[i] - x;
          im[j] = im[i] - y;
          re[i] += x;
          im[i] += y;
        }
    }
  }
  const percussion = new Float32Array(N / 2 + 1),
    windowBins = new Float64Array(9);
  const parts = Array.from({ length: melody ? 0 : 4 }, () => [
    new Float32Array(left.length),
    new Float32Array(left.length),
  ]);
  const spectra = Array.from({ length: 4 }, () => new Float64Array(N));
  const prev = new Float64Array(N),
    frame = new Float64Array(N),
    x = new Float64Array(N),
    y = new Float64Array(N);
  const events = [],
    sections = [];
  let voiced = 0, competing = 0;
  let last,
    previous = 0;
  for (let at = H - N; at < left.length; at += H) {
    for (let ch = 0; ch < 2; ch++) {
      const input = ch ? right : left,
        re = spectra[ch * 2],
        im = spectra[ch * 2 + 1];
      for (let i = 0; i < N; i++) re[i] = (input[at + i] ?? 0) * win[i];
      im.fill(0);
      fft(re, im, false);
    }
    const [lr, li, rr, ri] = spectra;
    let best = 0,
      power = 0,
      centroid = 0;
    for (let k = 0; k <= N / 2; k++) {
      const mag = lr[k] ** 2 + li[k] ** 2 + rr[k] ** 2 + ri[k] ** 2;
      frame[k] = mag;
      power += mag;
      centroid += k * mag;
      if (k >= 3 && k <= 80 && (!best || mag > frame[best])) best = k;
    }
    const time = at + N / 2;
    if (time >= 0 && time < left.length) {
      const confidence = frame[best] / (power + 1e-12);
      const off =
        (0.5 * (frame[best - 1] - frame[best + 1])) /
        (frame[best - 1] - 2 * frame[best] + frame[best + 1] || 1);
      const pitch = Math.round(
        69 + 12 * Math.log2(((best + off) * 44100) / N / 440),
      );
      if (power > 0.1 && confidence > 0.08 && pitch >= 0 && pitch <= 127) {
        // A strong simultaneous peak outside the main lobe and its harmonics.
        voiced++;
        for (let k = 3; k <= 80; k++) {
          if (Math.abs(k-best) <= 1 || frame[k] < frame[best]*0.35 ||
              frame[k] < frame[k-1] || frame[k] < frame[k+1]) continue;
          const ratio = k/(best+off);
          if (Math.abs(k-Math.round(ratio)*(best+off)) > 1) {
            competing++;
            break;
          }
        }
        if (last && last.pitch === pitch && time - last.end <= H) {
          last.end = Math.min(time + H, left.length);
          last.power = Math.max(last.power, power);
        } else {
          last = {
            start: time,
            end: Math.min(time + H, left.length),
            pitch,
            confidence,
            power,
            vel: Math.min(
              127,
              Math.max(1, Math.round(127 * Math.pow(power / N / N, 0.2))),
            ),
          };
          events.push(last);
        }
      }
      if (time % (H * 86) === 0) {
        const db = 10 * Math.log10(power / N / N + 1e-12);
        sections.push({
          time,
          db,
          hz: (centroid * 44100) / N / (power + 1e-12),
          change: !!time && Math.abs(db - previous) > 8,
        });
        previous = db;
      }
    }
    if (melody) continue;
    // Compare broadband energy across neighbouring bins to sustained energy over time.
    if (persistent)
      for (let k = 0; k <= N / 2; k++) {
        for (let j = -4; j <= 4; j++)
          windowBins[j + 4] = frame[Math.max(0, Math.min(N / 2, k + j))];
        const broadband = windowBins.sort()[4];
        percussion[k] = broadband / (broadband + prev[k] ** 2 + 1e-12);
      }
    for (let part = 0; part < 3; part++)
      for (let ch = 0; ch < 2; ch++) {
        const re = spectra[2 * ch],
          im = spectra[2 * ch + 1];
        for (let i = 0; i < N; i++) {
          const k = Math.min(i, N - i),
            energy = frame[k] + 1e-12;
          const low = Math.max(0, Math.min(1, (250 - (k * 44100) / N) / 110));
          const hit =
            (1 - low) *
            (persistent
              ? percussion[k]
              : Math.max(0, 1 - prev[k] / Math.sqrt(energy)));
          const center = Math.min(
            1,
            ((lr[k] + rr[k]) ** 2 + (li[k] + ri[k]) ** 2) / (2 * energy),
          );
          const weight =
            part === 0 ? low : part === 1 ? hit : (1 - low - hit) * center ** 3;
          x[i] = re[i] * weight;
          y[i] = im[i] * weight;
        }
        fft(x, y, true);
        const output = parts[part][ch];
        for (let i = Math.max(0, -at); i < Math.min(N, left.length - at); i++)
          output[i + at] += (x[i] * win[i]) / (1.5 * N);
      }
    for (let k = 0; k <= N / 2; k++)
      prev[k] = 0.7 * prev[k] + 0.3 * Math.sqrt(frame[k]);
  }
  const polyphonic = voiced > 0 && competing > voiced / 2;
  const notes = events.filter((n) => n.end - n.start >= 2048);
  // A quiet take must still be heard in the song. Compare each note's loudest
  // moment with the take's, and give the strongest the weight of a typed note.
  const loudest = Math.max(...notes.map((n) => n.power), 1e-12);
  for (const n of notes) {
    if (melody) n.vel = Math.max(1, Math.round(96 * Math.pow(n.power / loudest, 0.2)));
    delete n.power;
  }
  if (melody) return { parts, notes, polyphonic };
  for (let ch = 0; ch < 2; ch++)
    for (let i = 0; i < left.length; i++)
      parts[3][ch][i] =
        (ch ? right : left)[i] -
        parts[0][ch][i] -
        parts[1][ch][i] -
        parts[2][ch][i];
  const keys = [];
  for (let t = 0; t < left.length; t += 44100 * 8) {
    const histogram = Array(12).fill(0);
    for (const n of notes)
      if (n.start >= t && n.start < t + 44100 * 8)
        histogram[n.pitch % 12] += n.end - n.start;
    let best = 0,
      key = "-";
    for (let tonic = 0; tonic < 12; tonic++)
      for (const minor of [false, true]) {
        const degrees = minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
        const score = degrees.reduce(
          (v, k) => v + histogram[(tonic + k) % 12],
          histogram[tonic] * 0.25,
        );
        if (score > best) {
          key =
            "C C# D D# E F F# G G# A A# B".split(" ")[tonic] +
            (minor ? "m" : "");
          best = score;
        }
      }
    keys.push({ time: t, key });
  }
  return { parts, notes, sections, keys, polyphonic };
}
