// Background feature extraction. Input PCM remains on this machine.
self.onmessage = ({ data: { left, right, harmony, method } }) => {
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
  for (let i = 0; i < left.length; i++) {
    let l = left[i],
      r = right[i],
      sum = (l + r) * 0.5;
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
  let flux = new Float32Array(blocks);
  for (let j = 1; j < blocks; j++) {
    if (energy[j] > energy[maxBlock]) maxBlock = j;
    flux[j] = Math.max(0, Math.sqrt(energy[j]) - Math.sqrt(energy[j - 1]));
  }
  let best = 0,
    bpm = null;
  if (blocks >= 400)
    for (let lag = 30; lag <= 100; lag++) {
      let sum = 0,
        div = 0;
      for (let i = lag; i < blocks; i++) {
        sum += flux[i] * flux[i - lag];
        div += flux[i] ** 2;
      }
      if (sum > best && sum / (div + 1e-9) > 0.15) {
        best = sum;
        bpm = Math.round(6000 / lag);
      }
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
    const period = Math.round(6000 / bpm),
      weights = new Float64Array(period);
    for (let i = 0; i < blocks; i++) weights[i % period] += flux[i];
    offset = weights.indexOf(Math.max(...weights)) / 100;
  }
  self.postMessage({
    offset,
    algorithm: transient ? "differenced-flux/1" : "flux-autocorrelation/1",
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

// Downsampled, windowed Goertzel measurements aggregated into pitch classes.
function estimateHarmony(left, right, { bar, offset }) {
  const names = "C C# D D# E F F# G G# A A# B".split(" ");
  const bins = Array.from(
    { length: 48 },
    (_, i) =>
      2 * Math.cos((2 * Math.PI * 440 * 2 ** ((i + 36 - 69) / 12)) / 11025),
  );
  const groups = [];
  for (let pos = offset; pos < left.length && groups.length < 256; pos += bar) {
    const width = Math.min(left.length - pos, bar),
      n = Math.min(4096, Math.floor(width / 4)),
      power = new Float64Array(12);
    if (n < 512) break;
    const data = new Float64Array(n);
    for (const center of [0.2, 0.5, 0.8]) {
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
        power[i % 12] += Math.sqrt(Math.max(0, a * a + b * b - coeff * a * b));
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
    groups.push({
      start: Math.floor(pos),
      symbol: sum < 0.01 || best < 0.36 ? "N.C." : symbol,
      margin: best - second,
    });
  }
  return groups;
}
