// Placement transforms have already run. Only the copy can lose a tail.
function repeatNoteWriter(track, end, width, time) {
  const following = new Map();
  const pitch = n => n.pitch * 100 + (n.cents || 0);
  const sounding = (at, ms) => ms
    ? Math.round(time.tick(Math.max(0, time.seconds(at) + ms / 1000)))
    : at;
  for (const n of track.performance ?? []) {
    if (n.start < end) continue;
    const key = pitch(n);
    const at = sounding(n.start + width, n.offsetMs);
    if (!following.has(key)) following.set(key, []);
    following.get(key).push(at);
  }
  for (const starts of following.values()) starts.sort((a, b) => a - b);
  return (n, origin, shift) => {
    const written = { ...n, start: n.start - origin };
    if (!shift || n.start >= end) return noteText(written);
    // At song zero parse clamps both endpoints. Copy the audible interval.
    if (n.offsetMs < 0 && time.seconds(n.start) + n.offsetMs / 1000 < 0) {
      // A later clip cannot store a negative local tick. Use the smallest
      // advance that reaches zero and compensate for rounding in score ticks.
      written.offsetMs = -Math.ceil(time.seconds(origin) * 1000);
      written.start = Math.round(time.tick(-written.offsetMs / 1000)) - origin;
      written.len = Math.max(1, sounding(n.start + n.len, n.offsetMs));
    }
    const start = sounding(origin + shift + written.start, written.offsetMs);
    const starts = following.get(pitch(n));
    if (starts) {
      let lo = 0, hi = starts.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (starts[mid] <= start) lo = mid + 1;
        else hi = mid;
      }
      if (lo < starts.length) written.len = Math.min(written.len, starts[lo] - start);
    }
    return noteText(written);
  };
}
