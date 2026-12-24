from collections import Counter
import os
from pathlib import Path
import mido

root=Path(os.environ["LOCALAPPDATA"])/"Theorenone"/"validation"

def inspect(file):
    midi=mido.MidiFile(root/file)
    chans=Counter()
    tempos=[]
    ticks=0
    for msg in mido.merge_tracks(midi.tracks):
        ticks+=msg.time
        if msg.type=='end_of_track':
            continue
        at=(ticks*960+midi.ticks_per_beat//2)//midi.ticks_per_beat
        if msg.type=='set_tempo':
            tempos.append((at,msg.tempo))
        if msg.type=='note_off' or msg.type=='note_on' and msg.velocity==0:
            event=('off',msg.channel,msg.note,msg.velocity)
        else:
            event=tuple(msg.bytes())
        chans[at,event]+=1
    return tempos,chans

tempo_a,a=inspect('Op126-timing.mid')
tempo_b,b=inspect('roundtrip.mid')
print('tempo events',len(tempo_a),'equal',tempo_a==tempo_b)
print('input events',sum(a.values()),'output events',sum(b.values()),'missing',sum((a-b).values()),'extra',sum((b-a).values()))
assert tempo_a==tempo_b and a==b
import wave
with wave.open(str(root/'roundtrip.wav')) as w:
    assert abs(w.getnframes()/w.getframerate()-mido.MidiFile(root/'Op126-timing.mid').length)<1/w.getframerate()

