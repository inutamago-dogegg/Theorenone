"""Isolated output. No input stream is opened."""
import os,sys,json,wave,io,time,threading,re,queue
from pathlib import Path
os.environ["SD_ENABLE_ASIO"]="1"


def report(status,**values):
    print(json.dumps(dict(status=status,**values)),flush=True)


def devices(sd):
    hosts=sd.query_hostapis()
    result=[]
    for i,d in enumerate(sd.query_devices()):
        api=hosts[d["hostapi"]]["name"]
        if api not in ("ASIO","Windows WASAPI") or d["max_output_channels"]<2:
            continue
        result.append(dict(index=i,name=d["name"],api=api,rate=int(d["default_samplerate"])))
    return result


def available_plugins(pb):
    found = {Path(p).name: p for p in pb.VST3Plugin.installed_plugins}
    local = os.environ.get("LOCALAPPDATA")
    if local:
        folder = Path(local) / "Programs" / "Common" / "VST3"
        for path in sorted(folder.glob("*.vst3")):
            module = path / "Contents" / "x86_64-win" / path.name
            found.setdefault(path.name, str(module if module.is_file() else path))
    return found

def instrument(config):
    import pedalboard as pb
    state=config["state"]
    if not re.fullmatch("[0-9a-f]{32}",state):
        raise ValueError("保存した楽器の設定を読めません。設定を選び直してください")
    path=Path(sys.argv[1])/state
    files=available_plugins(pb)
    inst=pb.load_plugin(files[config["plugin"]])
    if not inst.is_instrument or json.loads(path.with_suffix(".json").read_text(encoding="utf8"))["name"]!=inst.name:
        raise ValueError("保存時と楽器が違います。元の楽器を選んでください")
    inst.raw_state=path.with_suffix(".state").read_bytes()
    return inst


def perform(config,sd,source):
    mode=config["mode"]
    if mode=="devices":
        report("devices",devices=devices(sd))
        return
    rate=config["rate"]
    block=config["block"]
    if rate not in (44100,48000,88200,96000) or block not in (64,128,256,512,1024,2048):
        raise ValueError("サンプルレートかバッファサイズを確認してください")
    selected=config["device"]
    if selected not in devices(sd):
        raise ValueError("機器の一覧が変わりました。出力先を選び直してください")
    extra=sd.WasapiSettings(exclusive=config.get("exclusive") is True) if selected["api"]=="Windows WASAPI" else None
    midi=queue.Queue(maxsize=1024)
    heartbeat=[time.monotonic()]
    if mode=="wave":
        size=config["bytes"]
        if type(size)!=int or not 44<size<350000000:
            raise ValueError("音声データの長さが合いません。出力を再接続してください")
        pcm=wave.open(io.BytesIO(source.read(size)))
        if (pcm.getnchannels(),pcm.getsampwidth(),pcm.getframerate())!=(2,2,rate):
            raise ValueError("音声の形式が合いません。出力設定を確認してください")
    else:
        synth=instrument(config)
    armed=threading.Event()
    def control():
        try:
            for line in source:
                armed.set()
                heartbeat[0]=time.monotonic()
                for event in json.loads(line):
                    if len(event)==3 and 128<=event[0]<=239 and all(0<=x<128 for x in event[1:]):
                        midi.put_nowait(bytes(event))
        finally:
            os._exit(0)
    stream=sd.RawOutputStream(device=selected["index"],channels=2,samplerate=rate,blocksize=block,
                              dtype="int16" if mode=="wave" else "float32",extra_settings=extra)
    with stream:
        report("ready")
        heartbeat[0]=time.monotonic()
        threading.Thread(target=control,daemon=True).start()
        if not armed.wait(8):
            return
        count=underruns=0
        last=time.monotonic()
        while time.monotonic()-heartbeat[0]<8:
            if mode=="wave":
                chunk=pcm.readframes(block)
                if not chunk:
                    break
                count+=len(chunk)//4
            else:
                events=[]
                while not midi.empty() and len(events)<128:
                    events.append((midi.get_nowait(),0.))
                audio=synth.process(events,duration=(block+0.01)/rate,sample_rate=rate,num_channels=2,
                                    buffer_size=block,reset=False)
                chunk=audio[:,:block].T.clip(-1,1).astype("<f4").tobytes()
                if len(chunk)!=block*8:
                    raise ValueError("楽器から音声が最後まで届きません。音源を読み込み直してください")
                count+=block
            underruns+=int(stream.write(chunk))
            if time.monotonic()-last>0.2:
                report("playing",frames=count,underruns=underruns)
                last=time.monotonic()
    report("finished",frames=count,underruns=underruns)


if __name__=="__main__":
    try:
        import sounddevice as sd
        perform(json.loads(sys.stdin.buffer.readline()),sd,sys.stdin.buffer)
    except Exception as error:
        report("error",error=str(error))
