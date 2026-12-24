"""Check bus isolation, gain, and a final partial block using a PCM test impulse."""
import json, wave, subprocess, struct
from pathlib import Path
folder = Path('target/bus-test').resolve()
for name, peak in [('source', 0), ('key', 12000)]:
    with wave.open(str(folder / name), 'wb') as w:
        w.setparams((2, 2, 44100, 0, 'NONE', ''))
        w.writeframes(bytes(512 * 4) + struct.pack('<hh', peak, -peak))
job = dict(module=str(folder/'loopback.vst3'), cid='6E33225254224A00AA69301AF318797D',
           source=str(folder/'source'), state=str(folder/'source'), key=str(folder/'key'),
           out=str(folder/'out.wav'), input=1, output=1, level=0.5)
def invoke():
    return json.loads(subprocess.check_output(['target/release/theorenone.exe','--vst-bus'],input=json.dumps(job).encode(),timeout=10))
r=invoke()
assert r.get('frames')==513, r
assert len(r['inputs'])==len(r['outputs'])==2
with wave.open(job['out']) as w:
    assert w.getnframes()==513
    assert w.readframes(512)==bytes(512*4)
    assert struct.unpack('<hh', w.readframes(1))==(5999,-5999)
job['returns']=[[0,str(folder/'main.wav')]]
assert invoke().get("frames")==513
with wave.open(str(folder/'main.wav')) as main, wave.open(job["out"]) as extra:
    assert main.readframes(513)==bytes(513*4)
    extra.setpos(512)
    assert struct.unpack("<hh",extra.readframes(1))==(5999,-5999)
job['input']=2
assert 'error' in invoke()
print('VST3 secondary input and output OK')
