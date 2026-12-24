"""Build a timing regression input from the designated CC0 performance only."""
from pathlib import Path
import os
import mido

folder = Path(os.environ["LOCALAPPDATA"]) / "Theorenone" / "validation"
original = mido.MidiFile(folder / "Beethoven-Op126.mid")
assert original.ticks_per_beat == 384
tempo = next(m.tempo for m in original.tracks[0] if m.type == "set_tempo")
assert tempo == 512820
# Twice the source resolution. At half tempo the same elapsed time needs half the ticks.
a, b, end = (n * 384 for n in (244, 368, 556))
def convert(tick):
    return 2 * tick - max(0, min(tick, b) - a)
out = mido.MidiFile(type=1, ticks_per_beat=768)
for i, track in enumerate(original.tracks):
    events = []
    elapsed = 0
    for event in track:
        elapsed += event.time
        if elapsed > end:
            break
        if event.type != 'end_of_track':
            events.append((elapsed, event))
    if i == 0:
        events += [(a, mido.MetaMessage('set_tempo', tempo=tempo*2)), (b, mido.MetaMessage('set_tempo', tempo=tempo))]
    events.append((end, mido.MetaMessage('end_of_track')))
    dest = mido.MidiTrack()
    last = 0
    for t, event in sorted(events, key=lambda p:p[0]):
        dest.append(event.copy(time=convert(t)-last))
        last=convert(t)
    out.tracks.append(dest)
def note_times(source):
    time = 0
    for m in source:
        time += m.time
        if m.type in ('note_on','note_off'):
            yield (round(time,6), m.type,m.channel,m.note,m.velocity)
limit=out.length
expected=[e for e in note_times(original) if e[0]<=limit]
assert list(note_times(out))==expected
out.save(folder / "Op126-timing.mid")
print(len(expected),out.length)

