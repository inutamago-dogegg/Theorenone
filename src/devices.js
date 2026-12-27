let keyboardAccess = null,
  keyboardInput = null;
const liveKeys = new Map();
function releaseKey(key) {
  const pending = liveKeys.get(key);
  if (!pending) return;
  liveKeys.delete(key);
  pending.release?.();
  if (pending.node) {
    const time = ctx.currentTime;
    pending.level.gain.cancelScheduledValues(time);
    pending.level.gain.setTargetAtTime(0, time, 0.01);
    pending.node.stop(time + 0.06);
  }
}
function releaseKeys() {
  if (hardware?.mode === "keys") stopHardware();
  for (let k of liveKeys.keys()) releaseKey(k);
}
function midiMessage(event) {
  const { data } = event;
  const [status, pitch, velocity] = data,
    command = status & 240,
    channel = status & 15;
  if (command === 176 && (pitch === 120 || pitch === 123)) {
    releaseKeys();
    return;
  }
  if (
    command !== 128 &&
    command !== 144 &&
    !(hardware?.mode === "keys" && [176, 224].includes(command))
  )
    return;
  if (hardware?.mode === "keys") {
    if (hardware.id) {
      hardware.events.push([
        command | (hardware.channel ?? channel),
        pitch,
        velocity,
      ]);
      if (hardware.events.length > 512) stopHardware();
      else pulseHardware(hardware);
    }
    return;
  }
  const key = channel * 128 + pitch;
  releaseKey(key);
  if (command !== 144 || !velocity) return;
  if (soundPicker.blocked()) return;
  const eventMs = FeelModel.eventTime(event);
  const pending = {};
  liveKeys.set(key, pending);
  if (!$("listening").tap) preview(pitch, velocity, { key, pending }, 0, chosenVoice()).catch((e) => msg(e.message));
  pending.release = $("listening").playIn?.(pitch, velocity, true, false, eventMs);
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
  const entry = $("keyboardPlayIn");
  entry.onchange = () => {
    $("playIn").checked = entry.checked;
    $("playIn").onchange();
  };
  $("listening").paintInput();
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
          msg("MIDI 鍵盤が切断されました。設定の「音声・MIDI機器」で再選択できます");
        }
        list();
      };
      list();
      notice(select.options.length > 1 ? "接続中の MIDI 入力　" + (select.options.length - 1) + " 台" : "MIDI鍵盤を接続して、もう一度探してください。");
    } catch (e) {
      notice(navigator.requestMIDIAccess ? "MIDI鍵盤の接続と使用の許可を確認してください。" : e.message);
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

async function checkSpeakers() {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const id = localStorage.outputId;
    if (
      id &&
      !devices.some((d) => d.kind === "audiooutput" && d.deviceId === id)
    ) {
      stop();
      releaseKeys();
      if (ctx) await ctx.suspend();
      msg(
        "選択した出力が見つからないため停止しました。設定の「音声・MIDI機器」から再接続してください",
      );
    } else msg("接続機器が変わりました。設定の「音声・MIDI機器」から出力先を変更できます");
    if ($("speaker")) speakerPanel();
  } catch (e) {
    msg(e.message);
  }
}
function speakerPanel() {
  const select = $("speaker"),
    button = $("chooseSpeaker"),
    devices = navigator.mediaDevices;
  select.replaceChildren(new Option("システム既定", ""));
  function add(d) {
    if (
      d.deviceId &&
      !Array.from(select.options).some((o) => o.value === d.deviceId)
    )
      select.add(
        new Option(d.label || "出力 " + select.options.length, d.deviceId),
      );
  }
  if (localStorage.outputId) {
    add({ deviceId: localStorage.outputId, label: "前回の出力" });
    select.value = localStorage.outputId;
  }
  select.onchange = () => {
    $("playRate").value =
      localStorage.getItem("outputRate:" + select.value) || "48000";
  };
  button.disabled = !devices?.selectAudioOutput;
  button.onclick = async () => {
    try {
      const d = await devices.selectAudioOutput();
      add(d);
      select.value = d.deviceId;
      select.onchange();
    } catch (e) {
      if (e.name !== "AbortError") notice("スピーカーかヘッドホンを接続し、サウンド設定で出力先を選んでください。");
    }
  };
  if (devices?.enumerateDevices && AudioContext.prototype.setSinkId)
    devices
      .enumerateDevices()
      .then((list) => {
        for (let d of list) if (d.kind === "audiooutput") add(d);
      })
      .catch((e) => msg(e.message));
}

let hardware = null;
async function hardwareRequest(path, value, wave) {
  const res = await fetch("/native/" + path, {
    method: "POST",
    body:
      path === "open"
        ? new Blob([JSON.stringify(value) + "\n", wave ?? new Uint8Array()])
        : JSON.stringify(value),
  });
  if (!res.ok) throw Error(await res.text());
  const result = await res.json();
  if (result.status === "error") throw Error(/[ぁ-ヿ]/.test(result.error) ? result.error : "直接出力を開始できません。機器の接続とドライバーを確認してください。初めて使うときは、配布フォルダーの Setup-VST.ps1 を実行してください。通常の再生も試せます。");
  return result;
}
function stopHardware() {
  const h = hardware;
  hardware = null;
  if (h?.id) hardwareRequest("stop", { id: h.id }).catch((e) => msg(e.message));
  if (h) msg("直接出力を停止しました");
}
async function pulseHardware(h) {
  if (h !== hardware || !h.id || h.waiting) return;
  h.waiting = true;
  try {
    const res = await hardwareRequest("pulse", {
      id: h.id,
      events: h.events.splice(0, 128),
    });
    if (h !== hardware) return;
    if (res.status === "finished") {
      hardware = null;
      notice("直接出力が終了しました　" + res.frames + " フレーム");
      return;
    }
    if ($("nativeStatus"))
      $("nativeStatus").textContent =
        (h.mode === "keys" ? "VST3 試奏" : "直接出力") +
        "　" +
        ((res.frames || 0) / h.rate).toFixed(1) +
        " 秒 ／ バッファ不足 " +
        (res.underruns || 0) +
        " 回";
    h.waiting = false;
    if (h.events.length) pulseHardware(h);
    else setTimeout(() => pulseHardware(h), 300);
  } catch (e) {
    if (hardware === h) {
      stopHardware();
      notice(e.message);
    }
  }
}
function hardwarePanel() {
  const holder = $("nativeOut");
  holder.innerHTML =
    '<summary>Windows 直接出力・VST3 試奏</summary><p>Setup-VST.ps1 で追加します。直接再生は現在位置から曲末までの固定版です。編集内容は再開時に反映されます。排他モードは他アプリの音声を止める場合があります。</p><button id="scanOutputs">機器を検索</button><select id="nativeDevice"></select> <label><input id="exclusive" type="checkbox">WASAPI 排他</label><p>Hz <select id="nativeRate"><option>44100</option><option>48000</option><option>88200</option><option>96000</option></select> バッファ <select id="nativeBlock"><option value="64">64 演奏優先</option><option value="128">128 作曲優先</option><option selected value="256">256 標準</option><option value="512">512 安定性優先</option><option value="1024">1024 高負荷ミックス</option><option>2048</option></select> <output id="bufferTime"></output></p><button id="nativePlay">直接再生</button> <button id="nativeKeys">選択トラックの VST3 を鍵盤で試奏</button> <button id="nativeStop">直接出力を停止</button><p id="nativeStatus"></p>';
  let list = [];
  const device = $("nativeDevice"),
    exclusive = $("exclusive"),
    rate = $("nativeRate"),
    block = $("nativeBlock");
  const key = (d) => "hardware:" + JSON.stringify([d.api, d.name, d.index]);
  const estimate = () => {
    const ms = (1000 * Number(block.value)) / Number(rate.value);
    $("bufferTime").textContent =
      "1バッファ " +
      ms.toFixed(2) +
      " ms（入力から出音までの総遅延は機器等にも依存）";
  };
  rate.onchange = block.onchange = estimate;
  rate.value = "48000";
  estimate();
  device.onchange = () => {
    const d = list[device.selectedIndex];
    if (!d) return;
    const saved = JSON.parse(localStorage.getItem(key(d)) || "{}");
    rate.value = String(saved.rate || d.rate);
    if (!rate.value) rate.value = "48000";
    block.value = String(saved.block || 256);
    estimate();
    exclusive.disabled = d.api === "ASIO";
    exclusive.checked = !exclusive.disabled && !!saved.exclusive;
  };
  click("scanOutputs", async () => {
    try {
      list = (await hardwareRequest("list", {})).devices;
      device.replaceChildren(
        ...list.map((d) => new Option(d.api + " ／ " + d.name)),
      );
      device.onchange();
      notice(list.length ? list.length + " 台を検出しました" : "音の出力先が見つかりません。スピーカーかヘッドホンを接続し、サウンド設定で出力先を選んでください。");
    } catch (e) {
      notice(e.message);
    }
  });
  click("nativeStop", stopHardware);
  for (let mode of ["keys", "wave"])
    click(mode === "wave" ? "nativePlay" : "nativeKeys", async () => {
      const d = list[device.selectedIndex];
      if (!d || hardware)
        return notice("機器を選択し、前の直接出力を停止してください");
      const settings = {
        rate: +rate.value,
        block: +block.value,
        exclusive: exclusive.checked,
      };
      const h = { events: [], mode, rate: settings.rate };
      try {
        stop();
        releaseKeys();
        hardware = h;
        const config = { ...settings, mode, device: d };
        let wave;
        notice("直接出力を準備中…");
        if (mode === "keys") {
          const v = tr.vst;
          if (
            !keyboardInput ||
            !v ||
            v.plugin.startsWith("sf2:") ||
            !enabledStates.has(stateKey(v)) ||
            safeMode !== "normal"
          )
            throw Error(
              "MIDI 入力を選択し、音源画面で VST3 を有効にしてください",
            );
          config.state = v.state;
          config.plugin = v.plugin;
          h.channel = tr.midiChannel;
        } else {
          const plan = model.plan,
            tm = timeline(plan),
            from = Math.floor(tm.seconds(tick) * h.rate),
            to = Math.floor(tm.seconds(plan.end) * h.rate);
          if (to <= from || 4 * (to - from) > 349000000)
            throw Error("再生範囲を確認してください");
          wave = await outputRange(
            await request("wav", plan),
            from,
            to,
            h.rate,
          );
          config.bytes = wave.byteLength;
        }
        if (h !== hardware) return;
        const result = await hardwareRequest("open", config, wave);
        if (hardware !== h) {
          await hardwareRequest("stop", { id: result.id });
          return;
        }
        h.id = result.id;
        localStorage.setItem(key(d), JSON.stringify(settings));
        notice("直接出力を開始しました。停止ボタンで終了できます");
        pulseHardware(h);
      } catch (e) {
        if (hardware === h) {
          stopHardware();
          notice(e.message);
        }
      }
    });
}
window.addEventListener("pagehide", stopHardware);
