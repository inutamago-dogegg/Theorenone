"""One-shot VST3 worker. The parent never loads third-party DLLs."""
import base64
import json
import sys
import re
import wave
from pathlib import Path
import numpy as np
import pedalboard as pb

root = Path(sys.argv[1])
key = sys.argv[2]
params = json.load(sys.stdin)
files = {str(Path(p).name): p for p in pb.VST3Plugin.installed_plugins}


def execute():
    if params["action"] == "list":
        return sorted(files)
    plugin = pb.load_plugin(files[params["plugin"]])
    settings = {
        "name": plugin.name,
        "version": plugin.version,
        "instrument": plugin.is_instrument,
        "latency": plugin.reported_latency_samples,
        "parameters": len(plugin.parameters),
    }
    old = params.get("state", "")
    if old:
        if not re.fullmatch("[a-f0-9]{32}", old):
            raise ValueError("Invalid state ID")
        previous = json.loads((root / (old + ".json")).read_text(encoding="utf8"))
        if previous["name"] != plugin.name:
            raise ValueError("Plugin mismatch")
        plugin.raw_state = (root / (old + ".state")).read_bytes()
    if params["action"] == "load_preset":
        plugin.preset_data = base64.b64decode(params["preset"], validate=True)
    if params["action"] == "save_preset":
        settings["preset"] = base64.b64encode(plugin.preset_data).decode("ascii")
        return settings
    if params["action"] in ("editor", "effect"):
        if params["action"] == "effect" and plugin.is_instrument:
            raise ValueError("Select an effect plug-in")

        plugin.show_editor()
    (root / (key + ".state")).write_bytes(plugin.raw_state)
    if params["action"] == "effect":
        source = params["source"]
        if not re.fullmatch("[a-f0-9]{32}", source):
            raise ValueError("Invalid asset ID")
        with wave.open(str(root / (source + ".wav")), "rb") as audio:
            if audio.getnchannels() != 2 or audio.getsampwidth() != 2 or audio.getframerate() != 44100:
                raise ValueError("Expected stereo 16-bit 44.1 kHz PCM")
            samples = np.frombuffer(audio.readframes(audio.getnframes()), dtype="<i2").reshape(-1,2).T.astype("float32") / 32768
        data = plugin.process(samples, 44100, buffer_size=512)
        with wave.open(str(root / (key + ".wav")), "wb") as out:
            out.setparams((2, 2, 44100, 0, "NONE", ""))
            out.writeframes((np.clip(data.T, -1, 1) * 32767).astype("<i2").tobytes())
    if params["action"] == "render":
        if not plugin.is_instrument:
            raise ValueError("Select a VST3 instrument")
        duration = float(params["duration"])
        if not 0 < duration <= 900 or len(params["notes"]) > 100000:
            raise ValueError("Invalid duration or note count")
        events = []
        for start, end, pitch, vel in params["notes"]:
            if not (0 <= start < end <= duration and 0 <= pitch <= 127 and 1 <= vel <= 127):
                raise ValueError("Invalid note")
            events.extend([(bytes([144, pitch, vel]), start), (bytes([128, pitch, 0]), end)])
        events.sort(key=lambda pair: (pair[1], pair[0][0]))
        data = plugin.process(events, duration=duration, sample_rate=44100, num_channels=2, buffer_size=512)
        with wave.open(str(root / (key + ".wav")), "wb") as out:
            out.setparams((2, 2, 44100, 0, "NONE", ""))
            out.writeframes((np.clip(data.T, -1, 1) * 32767).astype("<i2").tobytes())
    return settings


try:
    result = execute()
except Exception as error:
    result = {"error": str(error)}
(root / (key + ".json")).write_text(json.dumps(result), encoding="utf8")

