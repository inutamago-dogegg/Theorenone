"""Exercise output routing against a memory sink. Never opens system audio."""
import io, subprocess, sys, threading, wave, time
from pathlib import Path
from unittest.mock import patch
import numpy as np

sys.path.insert(0,str(Path(__file__).resolve().parent.parent / "src"))
import native


class Memory:
    def __init__(self):
        self.blocks=[]
    def __enter__(self):
        return self
    def __exit__(self,*e):
        pass
    def query_hostapis(self):
        return [{"name":"Windows WASAPI"},{"name":"ASIO"}]
    def query_devices(self):
        return [dict(hostapi=h,name="memory",max_output_channels=2,default_samplerate=44100) for h in (0,1)]
    def WasapiSettings(self,exclusive):
        return exclusive
    def RawOutputStream(self,**kwargs):
        self.setup=kwargs
        return self
    def write(self,chunk):
        self.blocks.append(chunk)
        if len(self.blocks)==100 and self.setup["dtype"]=="float32":
            raise StopIteration
        return False


class Source(io.BytesIO):
    def __iter__(self):
        yield b"[]"
        done.wait(30)


fixture=subprocess.check_output(["node",str(Path(__file__).with_name("own-songs.cjs")),"--native"])
done=threading.Event()
driver=Memory()
config=dict(rate=44100,block=512,exclusive=True,device=native.devices(driver)[0],mode="wave")
with patch.object(native.os,"_exit",lambda _:None):
    try:
        with wave.open(io.BytesIO(fixture[3:]),"rb") as f:
            pcm=f.readframes(44100)
        blob=io.BytesIO()
        with wave.open(blob,"wb") as f:
            f.setparams((2,2,44100,0,"NONE",""))
            f.writeframes(pcm)
        config.update(bytes=len(blob.getvalue()))
        for i in (0,1):
            driver=Memory()
            config.update(device=native.devices(driver)[i])
            native.perform(config,driver,Source(blob.getvalue()))
            assert b"".join(driver.blocks)==pcm
            assert driver.setup["extra_settings"] is (True if i==0 else None)
        if "--vital" in sys.argv:
            try:
                import pedalboard as pb
            except ModuleNotFoundError:
                print("流していない: Pedalboard がありません")
                sys.exit(0)
            path=next((p for p in pb.VST3Plugin.installed_plugins if Path(p).name=="Vital.vst3"),None)
            if not path:
                print("流していない: Vital.vst3 がありません")
                sys.exit(0)
            plugin=pb.load_plugin(path)
            note=list(fixture[:3])
            class Keys(Source):
                def __iter__(self):
                    import json
                    yield json.dumps([note])
                    done.wait(30)
            driver=Memory()
            config.update(mode="keys")
            with patch.object(native,"instrument",lambda _:plugin):
                try:
                    native.perform(config,driver,Keys())
                except StopIteration:
                    pass
            levels=np.frombuffer(b"".join(driver.blocks),dtype="<f4")
            assert len(levels)==100*512*2 and np.max(np.abs(levels))>0
            print("Vital blocks",len(driver.blocks))
    finally:
        done.set()
        time.sleep(0.2)
print("memory outputs OK")
