// 配信の曲と並べて聴いても小さく感じないように、書き出す音の大きさをそろえる。
// 大きさの測り方は ITU-R BS.1770(K特性、400ミリ秒の窓、二段の足切り)。
const streamingLoudness = -14, exportCeiling = 10 ** (-1 / 20);
function measureLoudness(left, right, rate) {
  const filter = (frequency, q, shelf) => {
    const k = Math.tan(Math.PI * frequency / rate), a0 = 1 + k / q + k * k;
    const a1 = 2 * (k * k - 1) / a0, a2 = (1 - k / q + k * k) / a0;
    if (!shelf) return [1, -2, 1, a1, a2];
    const high = 10 ** (shelf / 20), band = high ** 0.4996667741545416;
    return [(high + band * k / q + k * k) / a0, 2 * (k * k - high) / a0, (high - band * k / q + k * k) / a0, a1, a2];
  };
  const stages = [filter(1681.974450955533, 0.7071752369554196, 3.999843853973347), filter(38.13547087602444, 0.5003270373238773)];
  const hop = Math.round(rate / 10), power = new Float64Array(Math.floor(left.length / hop));
  for (const data of [left, right]) {
    const state = [0, 0, 0, 0];
    for (let i = 0; i < power.length * hop; i++) {
      let x = data[i];
      for (let s = 0; s < 2; s++) {
        const [b0, b1, b2, a1, a2] = stages[s], y = b0 * x + state[2 * s];
        state[2 * s] = b1 * x - a1 * y + state[2 * s + 1];
        state[2 * s + 1] = b2 * x - a2 * y;
        x = y;
      }
      power[Math.floor(i / hop)] += x * x / hop;
    }
  }
  const blocks = [];
  for (let i = 0; i + 4 <= power.length; i++) blocks.push((power[i] + power[i + 1] + power[i + 2] + power[i + 3]) / 4);
  const level = list => list.length ? -0.691 + 10 * Math.log10(list.reduce((a, b) => a + b, 0) / list.length) : -Infinity;
  const above = (list, floor) => list.filter(v => level([v]) > floor);
  const heard = above(blocks, -70);
  return level(above(heard, level(heard) - 10));
}
// 天井を超える所だけを、5ミリ秒先を見てなめらかに下げる。
function limitPeaks(left, right, gain, rate) {
  const n = left.length, ahead = Math.round(rate / 200), release = 1 - Math.exp(-1 / (rate * 0.1));
  const need = new Float32Array(n), queue = new Int32Array(n), least = new Float32Array(n + ahead);
  for (let i = 0; i < n; i++) need[i] = Math.min(1, exportCeiling / (gain * Math.max(Math.abs(left[i]), Math.abs(right[i]), 1e-9)));
  // least[j] は need[j-ahead+1 .. j] の最小。長さ ahead の平均を取っても、どの山も天井を超えない。
  let head = 0, tail = 0, held = 1, sum = ahead;
  for (let j = 0; j < n + ahead; j++) {
    if (j < n) {
      while (tail > head && need[queue[tail - 1]] >= need[j]) tail--;
      queue[tail++] = j;
    }
    while (head < tail && queue[head] <= j - ahead) head++;
    const now = head < tail ? need[queue[head]] : 1;
    held = Math.min(now, held + (1 - held) * release);
    least[j] = held;
  }
  const out = [new Float32Array(n), new Float32Array(n)];
  for (let j = 0; j < n + ahead - 1; j++) {
    sum += least[j] - (j >= ahead ? least[j - ahead] : 1);
    const i = j - ahead + 1;
    if (i < 0) continue;
    const level = gain * Math.min(sum / ahead, need[i]);
    out[0][i] = left[i] * level;
    out[1][i] = right[i] * level;
  }
  return out;
}
function matchLoudness(wav, rate, target = streamingLoudness) {
  const data = new Int16Array(wav, 44), n = data.length / 2;
  const left = new Float32Array(n), right = new Float32Array(n);
  for (let i = 0; i < n; i++) { left[i] = data[2 * i] / 32768; right[i] = data[2 * i + 1] / 32768; }
  const from = measureLoudness(left, right, rate);
  if (!Number.isFinite(from)) return wav;
  let gain = 10 ** ((target - from) / 20), out;
  // 山を下げた分だけ小さくなるので、測り直して寄せる。音をつぶし過ぎないよう、上げるのは初めの見積もりの3 dB増しまで。
  const most = gain * 10 ** (3 / 20);
  for (let turn = 0; turn < 3; turn++) {
    out = limitPeaks(left, right, gain, rate);
    const off = target - measureLoudness(out[0], out[1], rate);
    if (Math.abs(off) < 0.2 || gain === most) break;
    gain = Math.min(most, gain * 10 ** (off / 20));
  }
  const result = wav.slice(0), samples = new Int16Array(result, 44);
  for (let i = 0; i < n; i++) for (let c = 0; c < 2; c++) samples[2 * i + c] = Math.round(out[c][i] * 32767);
  return result;
}

// 曲の出口は、大きすぎる音を丸めて割れないようにしている(tanh)。丸め過ぎて濁り始める所を、ここで一つに決める。
// ミキサーの赤い表示と、書き出しで下げるかどうかに使う。
const loudestPeak = 10 ** (3 / 20);
// 大きすぎる曲だけ、丸める前の大きさへ戻し、下げてから丸め直す。そうでない曲は、受け取った物をそのまま返す。
function easePeaks(wav) {
  const data = new Int16Array(wav, 44);
  let top = 0;
  for (const v of data) top = Math.max(top, Math.abs(v));
  const raw = v => Math.atanh(Math.max(-32766, Math.min(32766, v)) / 32767);
  const gain = loudestPeak / raw(top);
  if (!(gain < 0.99)) return {wav, lowered:0};
  const result = wav.slice(0), out = new Int16Array(result, 44);
  for (let i = 0; i < out.length; i++) out[i] = Math.round(Math.tanh(raw(data[i]) * gain) * 32767);
  return {wav:result, lowered:-20 * Math.log10(gain)};
}
