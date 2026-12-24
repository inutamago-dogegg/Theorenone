let keyboardAccess = null,
  keyboardInput = null;
const liveKeys = new Map();
function releaseKey(key) {
  const pending = liveKeys.get(key);
  if (!pending) return;
  liveKeys.delete(key);
  if (pending.node) {
    const time = ctx.currentTime;
    pending.level.gain.cancelScheduledValues(time);
    pending.level.gain.setTargetAtTime(0, time, 0.01);
    pending.node.stop(time + 0.06);
  }
}
function releaseKeys() {
  for (let k of liveKeys.keys()) releaseKey(k);
}
function midiMessage({ data }) {
  const [status, pitch, velocity] = data,
    command = status & 240,
    channel = status & 15;
  if (command === 176 && (pitch === 120 || pitch === 123)) {
    releaseKeys();
    return;
  }
  if (command !== 128 && command !== 144) return;
  const key = channel * 128 + pitch;
  releaseKey(key);
  if (command !== 144 || !velocity) return;
  const pending = {};
  liveKeys.set(key, pending);
  preview(pitch, velocity, { key, pending }).catch((e) => msg(e.message));
}
async function selectKeyboard(id) {
  releaseKeys();
  if (keyboardInput) {
    keyboardInput.onmidimessage = null;
    await keyboardInput.close();
    keyboardInput = null;
  }
  if (!id) return;
  const input = keyboardAccess.inputs.get(id);
  if (!input || input.state !== "connected")
    throw Error("鍵盤が接続されていません");
  await input.open();
  keyboardInput = input;
  input.onmidimessage = midiMessage;
}
function devicePanel() {
  const select = $("keyboardInput");
  function list() {
    if ($("keyboardInput") !== select) return;
    select.replaceChildren(new Option("入力なし", ""));
    for (const input of keyboardAccess?.inputs.values() ?? []) {
      if (input.state === "connected")
        select.add(new Option(input.name || input.id, input.id));
    }
    select.value = keyboardInput?.id ?? "";
  }
  list();
  click("scanKeyboard", async () => {
    try {
      unlock();
      if (!navigator.requestMIDIAccess)
        throw Error("このブラウザーは MIDI 入力に未対応です");
      keyboardAccess ??= await navigator.requestMIDIAccess({ sysex: false });
      keyboardAccess.onstatechange = () => {
        if (keyboardInput?.state === "disconnected") {
          releaseKeys();
          keyboardInput.onmidimessage = null;
          keyboardInput = null;
          msg("MIDI 鍵盤が切断されました。ログで再選択できます");
        }
        list();
      };
      list();
      notice("接続中の MIDI 入力　" + (select.options.length - 1) + " 台");
    } catch (e) {
      notice(e.message);
    }
  });
  select.onchange = async () => {
    try {
      unlock();
      await selectKeyboard(select.value);
      list();
    } catch (e) {
      notice(e.message);
    }
  };
  click("allOff", releaseKeys);
}
window.addEventListener("blur", releaseKeys);
