"""One-shot VST3 worker. The parent never loads third-party DLLs."""
import os, subprocess, struct, tempfile
import base64
import json
import sys
import re
import wave
import time
from pathlib import Path
import numpy as np
import pedalboard as pb

root = Path(sys.argv[1])
key = sys.argv[2]
params = json.load(sys.stdin)
def available_plugins(pb):
    found = {Path(p).name: p for p in pb.VST3Plugin.installed_plugins}
    local = os.environ.get("LOCALAPPDATA")
    if local:
        folder = Path(local) / "Programs" / "Common" / "VST3"
        for path in sorted(folder.glob("*.vst3")):
            module = path / "Contents" / "x86_64-win" / path.name
            found.setdefault(path.name, str(module if module.is_file() else path))
    return found

files = available_plugins(pb)


def catalog_info(path):
    path = Path(path)
    bundle = next((p for p in path.parents if p.suffix.lower() == ".vst3"), path)
    try:
        info = bundle / "Contents" / "Resources" / "moduleinfo.json"
        classes = [c for c in json.loads(info.read_text(encoding="utf-8-sig"))["Classes"]
                   if c["Category"] == "Audio Module Class"]
        if len(classes) == 1:
            c = classes[0]
            tags = c.get("Sub Categories", [])
            if isinstance(tags, list) and "Fx" in tags and "Instrument" not in tags:
                return {"effect": True}
            if re.fullmatch("[a-fA-F0-9]{32}", c["CID"]):
                return {"cid": c["CID"].upper()}
    except (OSError, ValueError, TypeError, KeyError):
        pass
    return {}


def preset_files():
    for var, folder in (("USERPROFILE", "Documents"), ("PUBLIC", "Documents"),
                        ("PROGRAMDATA", ""), ("APPDATA", "")):
        if not os.environ.get(var):
            continue
        base = Path(os.environ[var]) / folder / "VST3 Presets"
        for directory, dirs, names in os.walk(base):
            if hasattr(Path, "is_junction"):
                dirs[:] = [d for d in dirs if not (Path(directory) / d).is_junction()]
            for name in names:
                if not name.lower().endswith(".vstpreset"):
                    continue
                path = Path(directory) / name
                try:
                    if path.is_symlink() or path.stat().st_size > 11000000:
                        continue
                    with path.open("rb") as stream:
                        header = stream.read(48)
                    if len(header) == 48 and header[:4] == b"VST3" and re.fullmatch(
                            b"[a-fA-F0-9]{32}", header[8:40]):
                        yield path, header[8:40].decode("ascii").upper()
                except OSError:
                    continue


def catalog():
    items = {name: catalog_info(path) for name, path in files.items()}
    owners = {}
    for name, info in items.items():
        if "cid" in info:
            owners.setdefault(info["cid"], []).append(name)
    if owners:
        for path, cid in preset_files():
            matches = owners.get(cid, [])
            if len(matches) == 1:
                items[matches[0]].setdefault("sounds", []).append(
                    {"name": path.stem, "file": str(path)})
    return items


def apply_effect(plugin, settings):
    source = params["source"]
    if not re.fullmatch("[a-f0-9]{32}", source):
        raise ValueError("Invalid asset ID")
    with wave.open(str(root / (source + ".wav")), "rb") as audio:
        if audio.getnchannels() != 2 or audio.getsampwidth() != 2 or audio.getframerate() != 44100:
            raise ValueError("Expected stereo 16-bit 44.1 kHz PCM")
        samples = np.frombuffer(audio.readframes(audio.getnframes()), dtype="<i2").reshape(-1,2).T.astype("float32") / 32768
    # Pedalboard removes the reported latency when processing a complete buffer.
    # Flush the delay line with silence, then trim once to the project clock.
    frames = samples.shape[1]
    latency = max(0, int(getattr(plugin, 'reported_latency_samples', 0)))
    if latency > 441000:
        raise ValueError("Plugin latency exceeds 10 seconds")
    data = plugin.process(np.pad(samples, ((0, 0), (0, latency + 512))), 44100, buffer_size=512)
    if data.shape[1] < frames:
        raise ValueError("Effect did not return enough samples")
    data = data[:, :frames]
    settings["latency"] = int(getattr(plugin, 'reported_latency_samples', 0))
    settings["frames"] = frames
    with wave.open(str(root / (key + ".wav")), "wb") as out:
        out.setparams((2, 2, 44100, 0, "NONE", ""))
        out.writeframes((np.clip(data.T, -1, 1) * 32767).astype("<i2").tobytes())



def run_buses(plugin, settings, events=None):
    preset = plugin.preset_data
    if preset[:4] != b'VST3':
        raise ValueError('VST3 preset required')
    table = struct.unpack_from('<Q', preset, 40)[0]
    tag, count = struct.unpack_from('<4sI', preset, table)
    if tag != b'List' or count > 256:
        raise ValueError('Invalid VST3 preset')
    module = Path(files[params["plugin"]])
    if module.is_dir():
        module = module / "Contents" / "x86_64-win" / module.name
    def asset(name):
        value = params.get(name)
        if not value:
            return ""
        if not re.fullmatch("[a-f0-9]{32}", value):
            raise ValueError("Invalid bus audio")
        return str(root / (value + ".wav"))
    for i in range(count):
        name, offset, size = struct.unpack_from('<4sQQ', preset, table+8+20*i)
        if name != b'Comp':
            continue
        with tempfile.TemporaryDirectory() as folder:
            state = Path(folder) / 'component.bin'
            state.write_bytes(preset[offset:offset+size])
            job = dict(module=str(module), cid=preset[8:40].decode('ascii').upper(), state=str(state),
                       source=asset('source'), key=asset('keyAudio'), out=str(root / (key+'.wav')),
                       input=params.get('input',0), output=params.get('output',0), level=params.get('level',1))
            returns = {}
            for index in params.get("returns", []):
                if not isinstance(index,int) or index<0 or index>=64 or index in returns:
                    raise ValueError("Invalid return bus")
                returns[index]=os.urandom(16).hex()
            job["returns"]=[(bus,str(root/(asset_id+".wav"))) for bus,asset_id in returns.items()]
            settings["returns"]=returns
            if events is not None:
                changes=params.get("automation",[])
                controls=plugin.parameters if changes else {}
                if len(changes)>4096 or any(k not in controls or not 0<=val<=1 or not 0<=t<=36000 for t,k,val in changes):
                    raise ValueError("Invalid parameter automation")
                job.update(changes=sorted((round(t*44100),controls[k].name,val) for t,k,val in changes), events=[(round(t*44100), m[0]&15, m[1], m[2], tuning) for m,t,tuning in events],
                           frames=round(params["duration"]*44100), event_bus=params.get("eventBus", 0))
            proc = subprocess.run([os.environ['THEORENONE_HOST'], '--vst-bus'], input=json.dumps(job).encode(),
                                  stdout=subprocess.PIPE, timeout=145, creationflags=subprocess.CREATE_NO_WINDOW)
            if proc.returncode:
                sys.exit(1)
            result = json.loads(proc.stdout.splitlines()[-1])
            settings.update(result)
            return settings
    raise ValueError("No VST3 component state")


def execute():
    if params["action"] == "processor":
        db = int(params["value"])
        if params["kind"] == "limiter" and -48 <= db <= 0:
            effect = pb.BrickwallLimiter(ceiling_db=db, release_ms=100, lookahead_ms=5)
        elif params["kind"] == "gain" and -48 <= db <= 18:
            effect = pb.Gain(gain_db=db)
        else:
            raise ValueError("Unknown processor setting")
        settings = {}
        apply_effect(effect, settings)
        return settings
    if params["action"] == "list":
        return sorted(files)
    if params["action"] == "catalog":
        return catalog()
    plugin = pb.load_plugin(files[params["plugin"]])
    settings = {
        "name": plugin.name,
        "version": plugin.version,
        "manufacturer": plugin.manufacturer_name,
        "instrument": plugin.is_instrument,
        "latency": plugin.reported_latency_samples,
        "parameters": len(plugin.parameters),
    }
    try:
        header = plugin.preset_data[:40]
        if header.startswith(b"VST3") and re.fullmatch(b"[0-9A-Fa-f]{32}",header[8:]):
            settings["classId"] = header[8:].decode("ascii").upper()
    except (RuntimeError, ValueError, NotImplementedError):
        pass
    if params["action"] == "candidate":
        if not plugin.is_instrument:
            return settings
        if params.get("file"):
            cid = settings.get("classId")
            if not cid or catalog_info(files[params["plugin"]]).get("cid") != cid:
                raise ValueError("VST3 class ID mismatch")
            path = next(p for p, owner in preset_files()
                        if owner == cid and str(p) == params["file"])
            with path.open("rb") as stream:
                data = stream.read(11000001)
            if len(data) > 11000000 or data[:4] != b"VST3" or data[8:40].upper() != cid.encode():
                raise ValueError("Invalid sound")
            plugin.preset_data = data
    if params["action"]=="version":
        return settings
    old = params.get("state", "")
    if old:
        if not re.fullmatch("[a-f0-9]{32}", old):
            raise ValueError("Invalid state ID")
        previous = json.loads((root / (old + ".json")).read_text(encoding="utf8"))
        if previous["name"] != plugin.name:
            raise ValueError("Plugin mismatch")
        if previous.get("classId") and previous["classId"] != settings.get("classId"):
            raise ValueError("VST3 class ID mismatch")
        if not previous.get("classId") and previous.get("manufacturer") and previous["manufacturer"] != settings["manufacturer"]:
            raise ValueError("VST3 manufacturer mismatch")
        plugin.raw_state = (root / (old + ".state")).read_bytes()
    if params["action"] == "buses" or (params["action"] == "insert" and ("input" in params or "output" in params)):
        return run_buses(plugin, settings)
    if params["action"] == "parameters":
        settings["controls"] = [{"key": name, "value": float(control.raw_value)} for name, control in plugin.parameters.items()]
        return settings
    if params["action"] == "load_preset":
        plugin.preset_data = base64.b64decode(params["preset"], validate=True)
    if params["action"] == "save_preset":
        settings["preset"] = base64.b64encode(plugin.preset_data).decode("ascii")
        return settings
    if params["action"] in ("insert","insert_editor") and plugin.is_instrument:
        raise ValueError("Select an effect plug-in")
    if params["action"] in ("editor", "effect","insert_editor"):
        if params["action"] == "effect" and plugin.is_instrument:
            raise ValueError("Select an effect plug-in")

        plugin.show_editor()
    (root / (key + ".state")).write_bytes(plugin.raw_state)
    if params["action"] in ("effect","insert"):
        apply_effect(plugin, settings)
    if params["action"] == "render":
        if not plugin.is_instrument:
            raise ValueError("Select a VST3 instrument")
        duration = float(params["duration"])
        if not 0 < duration <= 900 or len(params["notes"]) > 100000:
            raise ValueError("Invalid duration or note count")
        channel = params.get("channel", 0)
        if type(channel) is not int or not 0 <= channel <= 15:
            raise ValueError("Invalid MIDI channel")
        settings["channel"] = channel
        events = []
        tuned = False
        for note in params["notes"]:
            start, end, pitch, vel, *extra = note
            ch = extra[1] if len(extra)>1 else channel
            if not isinstance(ch,int) or not 0<=ch<16:
                raise ValueError("Invalid note channel")
            tuning = extra[0] if extra else 0
            if len(extra)>2 or not -2400 <= tuning <= 2400:
                raise ValueError("Invalid VST3 note tuning")
            tuned |= tuning != 0
            if not (0 <= start < end <= duration and 0 <= pitch <= 127 and 1 <= vel <= 127):
                raise ValueError("Invalid note")
            events.extend([(bytes([144 | ch, pitch, vel]), start, tuning), (bytes([128 | ch, pitch, 0]), end, tuning)])
        events.sort(key=lambda pair: (pair[1], pair[0][0]))
        changes = params.get("automation", [])
        if "eventBus" in params or tuned or params.get("returns"):
            return run_buses(plugin, settings, events)
        events = [(msg, at) for msg, at, _ in events]
        if len(changes) > 4096:
            raise ValueError("Too many automation points")
        if not changes:
            data = plugin.process(events, duration=duration, sample_rate=44100, num_channels=2, buffer_size=512)
        else:
            frames = round(duration * 44100)
            boundaries = {0: [], frames: []}
            controls = plugin.parameters
            for at, name, level in changes:
                if name not in controls or not 0 <= level <= 1 or not 0 <= at <= 36000:
                    raise ValueError("Invalid parameter or value: " + str(name))
                frame = round(at * 44100)
                if frame < frames:
                    boundaries.setdefault(frame, []).append((name, level))
            data = np.zeros((2, frames), dtype=np.float32)
            index = 0
            points = sorted(boundaries)
            for start, end in zip(points, points[1:]):
                for name, level in boundaries[start]:
                    controls[name].raw_value = level
                messages = []
                while index < len(events) and events[index][1] * 44100 < end:
                    msg, at = events[index]
                    messages.append((msg, max(0, at - start / 44100)))
                    index += 1
                chunk = plugin.process(messages, duration=(end-start+0.01)/44100, sample_rate=44100, num_channels=2, buffer_size=512, reset=False)
                size = min(end-start, chunk.shape[1])
                data[:,start:start+size] = chunk[:,:size]
        with wave.open(str(root / (key + ".wav")), "wb") as out:
            out.setparams((2, 2, 44100, 0, "NONE", ""))
            out.writeframes((np.clip(data.T, -1, 1) * 32767).astype("<i2").tobytes())
    return settings


try:
    started = time.process_time()
    result = execute()
    if isinstance(result, dict) and params["action"] in ("insert", "processor", "render"):
        result["cpu_seconds"] = time.process_time() - started
except Exception as error:
    result = {"error": str(error)}
(root / (key + ".json")).write_text(json.dumps(result), encoding="utf8")

