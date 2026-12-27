"""Local stereo waveform separation. No external weight files or custom operators."""
import sys
import json
import struct
import hashlib

def run():
    import numpy as np
    import onnxruntime as ort
    inp = sys.stdin.buffer
    size, frames, gpu = struct.unpack("<III", inp.read(12))
    if not 0 < size <= 256_000_000 or not 0 < frames <= 60*44100:
        raise ValueError("分離モデルと音声の長さを確認してください")
    model = inp.read(size)
    samples = np.frombuffer(inp.read(), dtype="<f4").reshape(2, frames)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.enable_mem_pattern = False
    options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    providers = ["CPUExecutionProvider"]
    if gpu and "DmlExecutionProvider" in ort.get_available_providers():
        providers.insert(0, "DmlExecutionProvider")
    session = ort.InferenceSession(model, sess_options=options, providers=providers)
    source, = session.get_inputs()
    if len(source.shape)!=3 or source.type!="tensor(float)" or source.shape[1]!=2:
        raise ValueError("44.1 kHzのステレオ入力（float32 [1,2,T]）に対応するモデルを選んでください")
    length = source.shape[-1]
    if not isinstance(length, int):
        length = 44100*5
    if not 1024 <= length <= 44100*60:
        raise ValueError("この処理単位の長さには対応していません。別のモデルを選んでください")
    hop = length//2
    window = np.maximum(0.001,np.hanning(length)).astype(np.float32)
    gain = np.zeros(frames, dtype=np.float32)
    stems = None
    for at in range(-hop,frames,hop):
        lo, hi = max(0,at),min(at+length,frames)
        part = slice(lo-at,hi-at)
        block = np.zeros((1,2,length),np.float32)
        block[0,:,part] = samples[:,lo:hi]
        result = session.run(None,{source.name:block})
        data = result[0][0] if len(result)==1 and result[0].ndim==4 else np.stack([v[0] for v in result])
        if data.ndim!=3 or not 1<=len(data)<=8 or data.shape[1:]!=(2,length) or not np.isfinite(data).all():
            raise ValueError("ステレオで1〜8本のステムを出力するモデルを選んでください")
        if stems is None:
            stems = np.zeros((len(data),2,frames),np.float32)
        stems[:,:,lo:hi] += data[:,:,part]*window[part]
        gain[lo:hi] += window[part]
    stems /= gain
    meta = session.get_modelmeta()
    labels = meta.custom_metadata_map.get("stems","").split(",")
    if len(labels)!=len(stems) or not all(labels):
        labels = [v.name for v in session.get_outputs()] if len(session.get_outputs())==len(stems) else [f"Stem {i+1}" for i in range(len(stems))]
    header = json.dumps(dict(labels=[s[:80] for s in labels],version=meta.version,sha=hashlib.sha256(model).hexdigest(),provider=session.get_providers()[0])).encode()
    with open(sys.argv[1],"wb") as out:
        out.write(struct.pack("<I",len(header)))
        out.write(header)
        stems.tofile(out)

try:
    run()
except Exception as exc:
    print(str(exc)[:500],file=sys.stderr)
    sys.exit(1)
