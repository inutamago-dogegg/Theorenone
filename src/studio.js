// ブラウザの英語の「Choose Files」を出さず、ほかと同じボタンで選ばせる。
function nameFilePickers(root) {
  for (const input of root.querySelectorAll("input[type=file]:not([hidden])")) {
    if (input.closest(".refOpen")) continue;
    const button = document.createElement("button"), name = document.createElement("span"), folder = input.webkitdirectory;
    button.type = "button";
    button.textContent = folder ? "フォルダーを選ぶ…" : "ファイルを選ぶ…";
    button.title = input.title;
    button.onclick = e => { e.preventDefault(); input.click(); };
    input.addEventListener("change",()=>name.textContent = folder ? (input.files[0]?.webkitRelativePath.split("/")[0] ?? "") : (input.files[0]?.name ?? ""));
    input.hidden = true;
    input.after(button," ",name);
  }
}
function panel(title, body) {
  stopPalette();
  const d = $("studio");


  const caption = title
    .replace("配置の変換", "移調・変換")
    .replace("AI 操作・外部連携", "AI編集")
    .replace("区間・ステム書き出し", "書き出し")
    .replace(/^ライブラリ　\/　参考区間と試聴/, "参考曲・素材")
    .replace("プロジェクト・復旧", "素材をまとめて保存・復旧")
    .replace(/^和声/, "コード進行・役割");
  const grid = d.querySelector(".boardGrid");
  if (grid && d.open) {
    const name = ["ログ", "音声・MIDI機器"].includes(title) ? "コンソール" : title.split(/　[／/]/)[0];
    let tile = [...grid.children].find((t) => t.dataset.name === name);
    if (!tile) {
      tile = document.createElement("details");
      tile.dataset.name = name;
      tile.open = !JSON.parse(localStorage.boardHidden || "[]").includes(name);
      tile.ontoggle = () => {
        if (tile.isConnected) {
          if (!tile.open && tile.classList.contains("maxTile")) {
            tile.classList.remove("maxTile");
            syncMaxTile(grid);
            tile.querySelector(".zoomTile").textContent = "拡大";
          }
          localStorage.boardHidden = JSON.stringify(
            [...grid.children]
              .filter((x) => !x.open)
              .map((x) => x.dataset.name),
          );
          saveLayout();
        }
      };
      grid.append(tile);
    }
    const label = document.createElement("summary"),
      contents = document.createElement("div");
    label.textContent = caption;
    contents.innerHTML = body;
    nameFilePickers(contents);
    panelSections(contents);
    contents.choice = p;
    boardTools(grid, tile, label, contents);
    tile.replaceChildren(label, contents);
    return;
  }
  if (!review || !d.open) d.classList.remove("reviewWide");
  let handle = d.querySelector(".dockHandle");
  d.innerHTML =
    '<button style="float:right" onclick="this.closest(\'dialog\').close()">閉じる</button><h2>' +
    caption +
    "</h2>" +
    body +
    '<p id="notice"></p>';
  nameFilePickers(d);
  d.classList.toggle("withPrompt", !!d.querySelector("#prompt"));
  d.classList.toggle("fitBody", !!d.querySelector("#exportPane, #transforms"));
  d.classList.toggle("withReference", !!d.querySelector("#referenceDesk"));
  panelSections(d);
  if (handle) d.prepend(handle);
  showPanel(d);
}
let soundPage = "0";
function panelSections(root) {
  const desk = root.querySelector(".soundDesk");
  if (desk) {
    const tabs = desk.querySelectorAll("[data-sound]");
    const choose = (id) => {
      soundPage = id;
      for (const tab of tabs)
        tab.setAttribute("aria-pressed", tab.dataset.sound === id);
      for (const part of desk.querySelectorAll("[data-page]"))
        part.hidden = !part.dataset.page.split(" ").includes(id);
    };
    for (const tab of tabs) tab.onclick = () => choose(tab.dataset.sound);
    choose(soundPage);
    return;
  }
  const headings = [...root.querySelectorAll(":scope > h3")];
  if (headings.length < 2) return;
  const links = document.createElement("div");
  links.className = "sectionLinks";
  for (const h of headings) {
    const b = document.createElement("button");
    b.textContent = h.textContent;
    b.onclick = () => {
      const scroller = root.closest(".tileBody") || root;
      scroller.scrollTop +=
        h.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top -
        (root.querySelector(".dockHandle")?.offsetHeight || 0) -
        10;
    };
    links.append(b);
  }
  const title = root.querySelector(":scope>h2");
  if (title) title.after(links);
  else root.prepend(links);
}
function notice(s) {
  if ($("notice")) $("notice").textContent = s;
  msg(s);
}
async function plugin(data) {
  if (
    !["list", "diagnose", "unblock"].includes(data.action) &&
    safeMode !== "normal" &&
    (safeMode === "all" || safeMode === "source" || String(ti) === safeMode)
  )
    throw Error("復旧モード中です。「素材をまとめて保存・復旧」で通常に戻してください");
  let res = await fetch("/plugin", {
    method: "POST",
    body: JSON.stringify(data),
  });
  if (!res.ok) throw Error(await res.text());
  const payload = await res.json();
  if (data.action === "render")
    rememberLoad({ ...data, state: payload.id }, payload.result, data.duration);
  const latency = payload.result?.latency;
  if (Number.isFinite(latency)) {
    logStatus(
      data.plugin +
        "　音源報告遅延 " +
        latency +
        " サンプル（44.1 kHz 換算 " +
        (latency / 44.1).toFixed(2) +
        " ms）" +
        (latency > 441
          ? "。鍵盤試奏に遅れを感じる場合は内蔵音源で確認できます"
          : ""),
      latency > 441 ? "Warning" : "Info",
    );
  }
  return payload;
}
function wavBytes(frames, rate = 44100) {
  let bytes = new ArrayBuffer(44 + frames * 4),
    v = new DataView(bytes);
  function text(i, s) {
    for (let c of s) v.setUint8(i++, c.charCodeAt(0));
  }
  text(0, "RIFF");
  v.setUint32(4, 36 + frames * 4, true);
  text(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 4, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 16, true);
  text(36, "data");
  v.setUint32(40, 4 * frames, true);
  return bytes;
}
function encode(buffer) {
  let bytes = wavBytes(buffer.length),
    out = new Int16Array(bytes, 44);
  let left = buffer.getChannelData(0),
    right = buffer.getChannelData(buffer.numberOfChannels > 1 ? 1 : 0);
  for (let i = 0; i < left.length; i++) {
    out[2 * i] = clamp(left[i] * 32768, -32768, 32767);
    out[2 * i + 1] = clamp(right[i] * 32768, -32768, 32767);
  }
  return bytes;
}
async function storeAudio(buffer) {
  let res = await fetch("/asset", { method: "POST", body: encode(buffer) });
  if (!res.ok) throw Error(await res.text());
  return res.text();
}
function regionText(r) {
  return [
    "region",
    r.id,
    r.start,
    r.offset,
    r.length,
    r.fade_in,
    r.fade_out,
    +r.reverse,
    r.clip_gain ?? 100,
    r.stretch ?? 100,
    r.shift ?? 0,
  ].join(" ");
}
async function decodeNewAudio(bytes) {
  try {
    return await new OfflineAudioContext(2, 1, 44100).decodeAudioData(bytes);
  } catch {
    throw Error("この音声は読めませんでした。WAVかMP3で保存し直すと開けます。");
  }
}
async function insertAudioFiles(files,drop) {
  const song=model, target=drop?model.tracks[drop.i]:tr;
  const at=drop?.at??Math.floor(tick), rows=[];
  let n=song.tracks.length;
  for (const f of files) {
    const buf=await decodeNewAudio(await f.arrayBuffer());
    if (buf.duration>900) throw Error("素材は15分以内にしてください");
    const key=await storeAudio(buf);
    AudioLanes.remember(key,buf);
    const lines=[await mediaHint(key,buf,f.name),"  region "+key+" "+at+" 0 "+buf.length];
    if (target) rows.push(...lines);
    else {
      do n++; while (song.tracks.some(t=>t.name==="Track_"+n));
      const meta="  // @track-meta "+JSON.stringify({display_name:f.name});
      rows.push(trackText("Track_"+n).replace("  mix",()=>[meta,...lines,"  mix"].join("\n")));
    }
  }
  if (song!==model || (!drop && target!==tr))
    throw Error("変換中に曲やパートが変わりました。もう一度配置してください");
  if (!edit(l=>l.splice(target?.end??l.length,0,...rows))) throw Error($("status").textContent);
  if (drop) {
    const part=model.tracks[target?drop.i:song.tracks.length];
    select(model.tracks.indexOf(part),0,true);
    if (files.length===1) AudioLanes.placed(part,part.regions.at(-1));
    else msg(files.length+" 件の録音を置きました");
  }
}
async function soundBanks() {
  const response = await request("sf2", { catalog: true });
  return JSON.parse(new TextDecoder().decode(response))
    .filter((b) => b.presets.length)
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
}
function soundPanel() {
  if (typeof soundPicker !== "undefined") soundPicker.close();
  panel(
    "音源・素材　/　" + trackLabel(tr),
    `
 <div class="soundDesk">
<div class="soundTabs"><button data-sound="0">楽器</button><button data-sound="1">エフェクト</button><button data-sound="2">素材</button><button data-sound="3">保存した音色</button><button data-sound="4">MIDI・入出力</button></div>
<div data-page="0 1"><div class="pluginPick"><input aria-label="VST3 を検索" id="findPlugin" type="search" placeholder="VST3 を検索"><select id="plugins" aria-label="VST3"></select> <button id="retryPlugin" hidden>選択した音源を再び使う</button></div></div>
<div data-page="0"><button id="probe">楽器を読み込む</button> <button id="editorVst">音色を編集</button> <button id="freeze">フリーズ</button> <button id="resumeInstrument">フリーズを解除</button> <button id="unfreeze">内蔵音源に戻す</button>
 
<p id="vstStatus"></p><button id="loadControls">音源のつまみ</button><div id="vstPoints"></div>
 <details><summary>VST3 プリセット</summary><p><input type="file" id="preset" accept=".vstpreset"> <button id="loadPreset">プリセットを読み込む</button> <button id="savePreset">プリセットを保存</button></p></details>
<div id="fontDesk"><h3>SoundFont</h3><p><input type="file" id="fontFile" accept=".sf2" hidden><button id="pickFont">SF2 ファイルを読み込む…</button></p>
<p id="fontRow"><select id="bankLibrary" aria-label="読み込んだ SoundFont"><option value="">読み込んだファイル</option></select> <select id="program" aria-label="音色"></select> <button id="renderSF" title="パートの音符を、この音色で鳴らす">この音色にする</button></p></div></div>
<div data-page="1"><p><label>かける所 <select id="fxTarget"></select></label></p><div id="insertList" title="上から順にかかる。鍵盤で弾く時はかからない"></div><p id="fxAdd"><button id="addInsert">選んだ VST3 を足す</button> <button id="enableInserts">足した VST3 を有効にする</button></p><p id="chainLoad"><select id="chainPick" aria-label="保存した並び"></select><button id="applyChain">並びを足す</button><button id="chainRemove">消す</button></p><p id="chainRow"><input id="chainName" maxlength="80" placeholder="この並びの名前"><button id="saveChain">並びを保存</button></p><details><summary>素材に適用</summary><p><select id="fxSource"></select> <button id="fxRegion">素材にエフェクトをかける</button></p></details></div>
<div data-page="3"><div id="voicePalette"><p><input type="search" id="soundSearch" placeholder="音色を探す"> <select id="soundChoice" aria-label="音色"></select> <button id="enableChoice">この VST3 を使えるようにする</button></p>
<p>比べる <select id="testFactor" aria-label="比べる点"><option value="voice">音色だけ</option><option value="gain">音量だけ dB</option><option value="pitch">音域だけ 半音</option></select> <input id="testAmount" aria-label="変える量" type="number" min="-24" max="12" value="-6" style="width:64px"> <button id="soundOriginal">A 今の音</button> <button id="soundCandidate">B 選んだ音</button> <button id="stopSound">停止</button></p>
<p><button id="chooseSound">この音色にする</button> <button id="deleteSound">登録から消す</button></p>
<h3>今の音色を保存</h3><p><input id="soundName" placeholder="名前" maxlength="80"> <button id="saveSound">保存</button></p></div>
 <details id="sharedVoice"><summary>パートどうしで同じ音色を使う</summary>
<p><input id="definitionName" placeholder="共有する音色の名前" maxlength="64"> <button id="storeDefinition">今の音色を共有する</button></p>
<p><select id="voiceDefinition" aria-label="共有中の音色"></select> <button id="useDefinition" title="個別に編集すると共有が解除されます">この共有音色を使う</button></p></details></div>
<div data-page="4"><p>奏法 <select id="artChoice"></select></p><p title="鳴らす時も、MIDI に書き出す時も使う">MIDI チャンネル <select id="sendChannel"></select></p><details id="vstPorts"><summary>楽器の入出力端子</summary><label><input type="checkbox" id="enablePorts">個別指定</label> MIDI 入力 <select id="midiPort"></select> 音声出力 <select id="audioPort"></select> <button id="readPorts">端子を調べる</button><button id="savePorts">楽器の配線を反映</button><small id="instrumentId"></small>
<p>追加配線 <select id="routeTrack"></select> MIDIチャンネル <input id="routeChannel" type="number" min="1" max="16" value="2" style="width:60px"><button id="receiveNotes" title="受信元の演奏も残ります。送信だけにするには元トラックの音量を0に">このトラックからも受信</button>
音声出力番号（0始まり）<input id="returnBus" type="number" min="0" max="63" value="1" style="width:60px"><button id="routeAudio">このトラックへ返す</button></p>
<div id="instrumentRoutes"></div></details><p><label>A4 の高さ <input id="pitchHz" type="number" min="300" max="600" step="any" title="曲全体"> Hz</label></p><details id="midiEvents"><summary title="同じチャンネルの全トラックに効く">ペダルやピッチベンドなど</summary>
<select id="controlPick"></select> <button id="controlPrev">前へ</button> <button id="controlNext">次へ</button>
<p><label>位置 <input id="ctlTime" title="小節.拍.細かい位置" pattern="\\d+(\\.\\d+){0,2}" required style="width:7em"></label> <label>チャンネル <input type="number" id="ctlChannel" min="1" max="16"></label>
<select id="ctlType"><option>CC</option><option>ピッチベンド</option><option>キー圧</option><option>チャンネル圧</option><option>プログラム変更</option></select>
<label style="white-space:nowrap">番号 <input type="number" id="ctlParam" min="0" max="127"></label> <label style="white-space:nowrap">値 <input type="number" id="ctlValue" min="0"></label></p>
<p><label><input id="followProgram" type="checkbox">プログラム変更に合わせて、このパートの音色を替える</label></p>
<button id="ctlSave">入れる</button> <button id="ctlDelete">消す</button></details>
</div>
<div data-page="2"><input id="audioFile" type="file" accept="audio/*" hidden><button id="insertAudio">音声ファイルを再生位置に置く…</button>
<div id="soundIndex"><h3>素材のフォルダー</h3><p><input id="indexFiles" type="file" webkitdirectory multiple hidden><button id="pickFolder" title="先頭15秒の低域・中域・高域を調べる">フォルダーを選ぶ…</button> <output id="indexReport"></output> <button id="indexAnalyze">続きを調べる</button><button id="indexStop">止める</button></p>
<div id="indexBody"><p><input type="search" id="indexSearch" placeholder="ファイル名・タグ・BPM"> <label>近い順 <select id="indexReference"><option value="">なし</option></select></label></p>
<select size="6" id="indexMatches" aria-label="素材" style="width:100%"></select><p id="indexInfo"></p>
<p><button id="indexListen">聴く</button> <button id="indexUse">再生位置に置く</button></p>
<p><input id="indexTags" maxlength="240" placeholder="タグ・評価"> <button id="indexSave">タグを保存</button> <button id="indexClear">フォルダーを一覧から外す</button></p></div></div>
 <div id="regions"></div></div></div>`,
  );
  const target = tr,
    base = src,
    index = ti;
  const current = () => {
    if (target !== tr || src !== base || showA)
      throw Error("編集対象が変わりました。音源画面を開き直してください");
  };
  $("vstStatus").textContent = tr.vst
    ? tr.vst.plugin +
      (tr.vst.freeze === "-"
        ? enabledStates.has(stateKey(tr.vst))
          ? "　自動更新"
          : "　有効化待ち"
        : "　保存音声を使用中")
    : "内蔵音源";

  $("pitchHz").value = model.tuning;
  $("pitchHz").onchange = () => {
    const f = $("pitchHz");
    if (!f.value || !f.checkValidity())
      return notice("300〜600Hzで指定してください");
    const line = "tuning " + f.value + "Hz";
    if (model.tuningRow == null) edit((l) => l.unshift(line));
    else replace(model.tuningRow, line);
    soundPanel();
  };
  midiControlEditor();
  const midiPort = $("midiPort"),
    audioPort = $("audioPort");
  $("enablePorts").checked = !!target.ports;
  for (let i = 0; i < 64; i++) {
    midiPort.add(new Option(i, i));
    audioPort.add(new Option(i, i));
  }
  midiPort.value = target.ports?.eventBus ?? 0;
  audioPort.value = target.ports?.output ?? 0;
  click("readPorts", async () => {
    try {
      current();
      const name = $("plugins").value;
      if (!name) throw Error("VST3を選択してください");
      const { result } = await plugin({
        action: "buses",
        plugin: name,
        state:
          target.vst?.plugin === name && enabledStates.has(stateKey(target.vst))
            ? target.vst.state
            : "",
      });
      current();
      midiPort.replaceChildren();
      audioPort.replaceChildren();
      for (let i = 0; i < result.eventInputs; i++)
        midiPort.add(new Option(i, i));
      result.outputs.forEach((o, i) =>
        audioPort.add(
          new Option(i + " · " + o.name + " (" + o.channels + "ch)", i),
        ),
      );
      if (target.ports) {
        midiPort.value = target.ports.eventBus;
        audioPort.value = target.ports.output;
      }
      $("instrumentId").textContent =
        result.name + " " + result.version + " · " + result.classId;
    } catch (e) {
      notice(e.message);
    }
  });
  click("savePorts", () => {
    try {
      current();
      const active = $("enablePorts").checked;
      if (active && (!midiPort.value || !audioPort.value))
        throw Error("入出力端子を確認してください");
      const line = active
        ? "vst_ports " + midiPort.value + " " + audioPort.value
        : "";
      if (target.portRow != null) replace(target.portRow, line);
      else if (line) edit((lines) => lines.splice(target.end, 0, "  " + line));
      soundPanel();
    } catch (e) {
      notice(e.message);
    }
  });
  const routeMenu = $("routeTrack"),
    locked = target.vst && target.vst.freeze !== "-";
  for (const track of model.tracks)
    if (track !== target) routeMenu.add(new Option(trackLabel(track), track.name));
  for (const [id, receive] of [
    ["receiveNotes", true],
    ["routeAudio", false],
  ]) {
    $(id).disabled = locked || !routeMenu.options.length;
    click(id, () => {
      try {
        current();
        const value = receive
          ? "vst_receive " + routeMenu.value + " " + $("routeChannel").value
          : "vst_return " + $("returnBus").value + " " + routeMenu.value;
        if (edit((lines) => lines.splice(target.end, 0, "  " + value)))
          soundPanel();
        else notice($("status").textContent);
      } catch (e) {
        notice(e.message);
      }
    });
  }
  for (const r of [...(target.receives ?? []), ...(target.returns ?? [])]) {
    const button = document.createElement("button");
    button.disabled = !!locked;
    button.textContent =
      (r.bus == null
        ? r.name + " → CH " + (r.channel + 1)
        : "OUT " + r.bus + " → " + r.name) + " を解除";
    button.onclick = () => {
      if (target === tr && replace(r.row, "")) soundPanel();
    };
    $("instrumentRoutes").append(button);
  }
  const ch = $("sendChannel");
  ch.add(new Option("自動（VST3は1）", ""));
  for (let i = 1; i <= 16; i++) ch.add(new Option(i, i));
  ch.value = target.midiChannel == null ? "" : String(target.midiChannel + 1);
  ch.onchange = () => {
    try {
      current();
      const text = ch.value ? "midi_channel " + ch.value : "";
      if (target.channelRow != null) replace(target.channelRow, text);
      else if (text) edit((lines) => lines.splice(target.end, 0, "  " + text));
      soundPanel();
    } catch (e) {
      notice(e.message);
    }
  };
  $("findPlugin").oninput = (e) => {
    const search = e.target.value.trim().toLowerCase();
    const opts = Array.from($("plugins").options);
    for (const o of opts) o.hidden = !o.value.toLowerCase().includes(search);
    const match = opts.find((o) => !o.hidden);
    $("plugins").selectedIndex = match?.index ?? -1;
    $("plugins").onchange?.();
  };
  $("unfreeze").hidden = !tr.vst;
  function detach(lines) {
    if (target.vst) {
      patch(lines, target.vst.row, "");
      for (const r of target.returns ?? [])
        if (r.frozen) {
          patch(lines, r.row, "vst_return " + r.bus + " " + r.name);
          for (const region of model.tracks[r.track].regions ?? [])
            if (region.id === r.frozen) patch(lines, region.row, "");
        }
      for (let r of target.regions ?? [])
        if (r.id === target.vst.freeze) patch(lines, r.row, "");
    }
  }
  const defs = $("voiceDefinition");
  bindVoiceSample(defs, () => ({ voice: target.voice, vst: model.soundDefs.get(defs.value) }));
  for (const [name, d] of model.soundDefs)
    defs.add(
      new Option(
        name + " / " + d.plugin,
        name,
        false,
        name === target.voiceRef,
      ),
    );
  $("useDefinition").disabled = !defs.options.length;
  $("storeDefinition").disabled =
    !target.vst || !!target.voiceRef || target.vst.plugin.startsWith("sf2:");
  function bindDefinition(create) {
    try {
      current();
      const name = create ? $("definitionName").value.trim() : defs.value;
      if (!/^[\wぁ-龥ー-]+$/.test(name))
        throw Error("定義名に空白や記号は使えません");
      if (create && model.soundDefs.has(name))
        throw Error("定義名が重複しています");
      const intro = [];
      if (create) {
        const sound = target.vst;
        let id = [...model.pluginDefs.values()].find(
          (d) => d.file === sound.plugin,
        )?.name;
        if (!id) {
          id = "host_" + name;
          while (model.pluginDefs.has(id)) id += "_";
          intro.push(
            "plugin " + id + " {",
            "  format vst3",
            '  name "' + sound.plugin + '"',
            "}",
          );
        }
        intro.push(
          "instrument " + name + " {",
          "  plugin " + id,
          '  state "' + sound.state + '"',
          "}",
        );
      }
      if (
        edit((lines) => {
          detach(lines);
          lines.splice(target.end, 0, "  instrument " + name);
          if (intro.length) lines.splice(target.row, 0, ...intro);
        })
      )
        soundPanel();
      else notice($("status").textContent);
    } catch (e) {
      notice(e.message);
    }
  }
  click("storeDefinition", () => bindDefinition(true));
  click("useDefinition", () => bindDefinition(false));
  instrumentActions(target, detach, current);
  click("unfreeze", () => {
    edit(detach);
    soundPanel();
  });
  let fontId;
  const presetSelect = $("program");
  bindVoiceSample(presetSelect, () => fontId && ({
    voice: target.voice, vst: { plugin: "sf2:" + presetSelect.value, state: fontId },
  }));
  const oldFont = target.vst?.plugin.match(/^sf2:(\d+):(\d+)$/);
  if (oldFont) {
    fontId = target.vst.state;
    presetSelect.add(new Option(oldFont[0], oldFont.slice(1).join(":")));
  }
  const library = $("bankLibrary");
  function chooseBank(bank) {
    fontId = bank.id;
    presetSelect.replaceChildren();
    for (const item of bank.presets)
      presetSelect.add(new Option(item.name, item.bank + ":" + item.program));
    if (oldFont && target.vst.state === bank.id)
      presetSelect.value = oldFont.slice(1).join(":");
    library.value = fontId;
  }
  $("fontRow").hidden = !fontId;
  function addBank(bank) {
    $("fontRow").hidden = false;
    library.add(new Option(bank.name || bank.id, bank.id));
    library.lastElementChild.bank = bank;
  }
  library.onchange = () => {
    const bank = library.selectedOptions[0]?.bank;
    if (bank) chooseBank(bank);
  };
  soundBanks()
    .then((banks) => {
      if (library !== $("bankLibrary")) return;
      for (const bank of banks) {
        addBank(bank);
        if (bank.id === fontId) chooseBank(bank);
      }
    })
    .catch((e) => notice(e.message));
  $("pickFont").onclick = () => $("fontFile").click();
  $("fontFile").onchange = async (e) => {
    try {
      const file = e.target.files[0];
      if (!file) return;
      if (file.size > 350000000)
        throw Error("350 MB 以下のSF2を選択してください");
      notice("SoundFont 読込中…");
      let r = await fetch("/sf2", { method: "POST", body: file });
      if (!r.ok) throw Error(await r.text());
      const bank = await r.json();
      if (library !== $("bankLibrary")) return;
      addBank(bank);
      chooseBank(bank);
      notice(bank.presets.length + " 音色");
    } catch (e) {
      notice(e.message);
    }
  };
  click("renderSF", async () => {
    try {
      current();
      if (!fontId || !presetSelect.value)
        throw Error("SoundFont とプリセットを選択してください");
      let [bank, program] = presetSelect.value.split(":").map(Number),
        tm = timeline(model.plan);
      let notes = pedalPlayback(model.plan)
        .notes.filter((n) => n.track === index)
        .map((n) => [
          tm.seconds(n.start),
          tm.seconds(n.start + n.len),
          n.pitch,
          n.vel,
          ...(n.detune ? [n.detune] : []),
        ]);
      if (!notes.length) throw Error("音符とミュート・ソロを確認してください");
      let duration = notes.reduce((d, n) => Math.max(d, n[1]), 0) + 1;
      let { id } = JSON.parse(
        new TextDecoder().decode(
          await request("sf2", { id: fontId, bank, program, notes, duration }),
        ),
      );
      current();
      edit((l) => {
        detach(l);
        l.splice(
          target.end,
          0,
          "  vst sf2:" + bank + ":" + program + " " + fontId + " " + id,
          "  region " + id + " 0 0 " + Math.round(duration * 44100),
        );
      });
      soundPanel();
    } catch (e) {
      notice(e.message);
    }
  });
  let select = $("plugins");
  instrumentPanel(target, current, select);
  voicePalette(target, current, index);
  soundIndex(current);
  const choices = [null],
    art = $("artChoice");
  art.add(new Option("指定なし", "0"));
  for (const [name, map] of model.articulationMaps) {
    for (const [term, key] of map) {
      choices.push([name, term]);
      art.add(
        new Option(
          name + " / " + term + " (MIDI " + key + ")",
          choices.length - 1,
        ),
      );
      if (name === target.articulation_map && term === target.articulation)
        art.selectedIndex = choices.length - 1;
    }
  }
  art.onchange = () => {
    if (target !== tr) return notice("トラックを選び直してください");
    const choice = choices[art.selectedIndex];
    if (
      edit((lines) => {
        const added = [];
        for (const [i, key] of ["articulation_map", "articulation"].entries()) {
          const row = target[key + "Row"],
            value = choice ? key + " " + choice[i] : "";
          if (row != null) patch(lines, row, value);
          else if (value) added.push("  " + value);
        }
        lines.splice(target.end, 0, ...added);
      })
    )
      soundPanel();
  };
  insertPanel(target, current, select);
  let available = (tr.regions ?? []).filter((r) => r.id !== tr.vst?.freeze);
  for (let r of available)
    $("fxSource").add(new Option(AudioLanes.name(r), r.id));
  $("fxRegion").disabled = !available.length;
  click("fxRegion", async () => {
    try {
      current();
      let r = available[$("fxSource").selectedIndex];
      let name = select.value;
      if (!r || !name) throw Error("処理対象とエフェクトを選択してください");
      notice("プラグイン画面を閉じると元素材を残して処理します");
      let response = await plugin({
        action: "effect",
        plugin: name,
        source: r.id,
      });
      current();
      edit((lines) => {
        patch(lines, r.row, regionText({ ...r, id: response.id }));
        lines.splice(
          r.row + 1,
          0,
          "  // VST3 " +
            encodeURIComponent(name) +
            " state=" +
            response.id +
            " source=" +
            r.id,
        );
      });
      soundPanel();
    } catch (e) {
      notice(e.message);
    }
  });
  if (typeof soundPicker !== "undefined" && !soundPicker.windows()) {
    // A song made on Windows keeps its controls, so its frozen sound can still be looked after here.
    if (!model.tracks.some(t => t.vst || t.inserts?.some(v => !v.native))) soundPicker.hidePlugins();
  } else plugin({ action: "list" })
    .then(({ result, blocked = [] }) => {
      for (let name of result)
        select.add(
          new Option(
            (blocked.includes(name) ? "使用停止中　" : "") + name,
            name,
            false,
            name === target.vst?.plugin,
          ),
        );
      if (!result.length) select.add(new Option("VST3 が見つかりません", ""));
      const reset = select.parentNode?.querySelector("#retryPlugin");
      if (!reset) return;
      select.onchange = () => (reset.hidden = !blocked.includes(select.value));
      select.onchange();
      if (select === $("plugins") && $("findPlugin").value)
        $("findPlugin").dispatchEvent(new Event("input"));
      reset.onclick = async () => {
        try {
          current();
          await plugin({ action: "unblock", plugin: select.value });
          current();
          soundPanel();
        } catch (e) {
          notice(e.message);
        }
      };
      if (target.vst && !oldFont && !result.includes(target.vst.plugin)) {
        select.selectedIndex = -1;
        $("vstStatus").textContent +=
          "　音源が見つかりません。代替音源を選択できます";
      }
    })
    .catch((e) => {
      // VST3を使わない人には出さない。選ぼうとした時に、使えるようにする手順を出す。
      if (!select.isConnected) return;
      if (!select.options.length) select.hidden=true;
      const help=document.createElement("button");
      help.textContent="VST3を使う準備…";
      help.onclick=() => notice(e.message);
      select.after(help);
      $("findPlugin")?.addEventListener("focus",() => notice(e.message));
    });
  for (let [id, action] of Object.entries({
    loadPreset: "load_preset",
    savePreset: "save_preset",
    probe: "probe",
    editorVst: "editor",
    freeze: "render",
  }))
    click(id, async () => {
      try {
        current();
        let name = select.value;
        if (!name) throw Error("音源を選んでください");
        let tm = timeline(model.plan);
        let notes = pedalPlayback(model.plan)
          .notes.filter((n) => n.track === index)
          .map((n) => [
            tm.seconds(n.start),
            tm.seconds(n.start + n.len),
            n.pitch,
            n.vel,
            ...(n.detune ? [n.detune] : []),
          ]);
        if (action === "render") {
          for (const route of target.receives ?? []) {
            for (const n of pedalPlayback(model.plan).notes)
              if (n.track === route.track)
                notes.push([
                  tm.seconds(n.start),
                  tm.seconds(n.start + n.len),
                  n.pitch,
                  n.vel,
                  n.detune ?? 0,
                  route.channel,
                ]);
          }
        }
        if (action === "render" && !notes.length)
          throw Error("音符とミュート・ソロを確認してください");
        sendArticulation(notes, target);
        let duration = target.places.reduce(
          (end, p) => Math.max(end, tm.seconds(p.stop)),
          0,
        );
        duration = notes.reduce((d, n) => Math.max(d, n[1]), duration) + 1;
        notice("VST3 を処理中…");
        let preset;
        if (action === "load_preset") {
          let file = $("preset").files[0];
          if (!file || file.size > 11000000)
            throw Error("11 MB 以下のプリセットを指定してください");
          let bytes = new Uint8Array(await file.arrayBuffer()),
            parts = [];
          for (let i = 0; i < bytes.length; i += 24576)
            parts.push(
              btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))),
            );
          preset = parts.join("");
        }
        let { id: key, result } = await plugin({
          preset,
          ...target.ports,
          returns:
            action === "render" ? target.returns?.map((r) => r.bus) : undefined,
          channel: target.midiChannel ?? 0,
          automation: pluginPoints(
            [...(target.vst?.defaults ?? []), ...(target.parameters ?? [])],
            name,
            tm,
          ),
          plugin: name,
          action,
          state: name === target.vst?.plugin ? target.vst.state : "",
          duration,
          notes,
        });
        current();
        if (action === "save_preset") {
          download(
            Uint8Array.from(atob(result.preset), (c) => c.charCodeAt(0)),
            ".vstpreset",
          );
          notice("プリセットを保存しました");
          return;
        }
        if (!result.instrument) throw Error("楽器プラグインを選んでください");
        let frozen = action === "render";
        enableInstrument({ plugin: name, state: key });
        edit((lines) => {
          detach(lines);
          let text = [
            "  vst " +
              encodeURIComponent(name) +
              " " +
              key +
              " " +
              (frozen ? key : "-"),
          ];
          if (frozen)
            text.push(
              "  region " + key + " 0 0 " + Math.round(duration * 44100),
            );
          const insertions = [[target.end, text]];
          if (frozen)
            for (const r of target.returns ?? []) {
              const id = result.returns?.[r.bus];
              if (!id) throw Error("追加出力がありません");
              patch(
                lines,
                r.row,
                "vst_return " + r.bus + " " + r.name + " " + id,
              );
              insertions.push([
                model.tracks[r.track].end,
                ["  region " + id + " 0 0 " + Math.round(duration * 44100)],
              ]);
            }
          for (const [row, items] of insertions.sort((a, b) => b[0] - a[0]))
            lines.splice(row, 0, ...items);
        });
        soundPanel();
        notice(
          result.name +
            " " +
            result.version +
            " ・ " +
            result.parameters +
            " parameters ・ " +
            result.latency +
            " samples",
        );
      } catch (e) {
        notice(e.message);
      }
    });
  click("insertAudio", () => $("audioFile").click());
  $("audioFile").onchange = async () => {
    try {
      current();
      let f = $("audioFile").files[0];
      if (!f) return;
      notice("素材を変換中…");
      await insertAudioFiles([f]);
      soundPanel();
      notice(f.name + " を配置しました");
    } catch (e) {
      notice(e.message);
    }
  };
  const regions=tr.regions??[];
  if (!regions.length) return;
  const pick=document.createElement("select"), div=document.createElement("div");
  pick.setAttribute("aria-label","音声を選ぶ");
  for (const r of regions) {
    const pos=model.grid.position(r.start);
    pick.add(new Option(AudioLanes.name(r)+"　"+pos.bar+"."+pos.beat));
  }
  pick.selectedIndex=Math.max(0,AudioLanes.selectedIndex());
  $("regions").append(pick,div);
  pick.onchange=()=>{
    div.replaceChildren();
    const r=regions[pick.selectedIndex];
    if (tr.vst?.freeze===r.id || tr.returns?.some(x=>x.frozen===r.id)) {
      div.textContent="トラックのフリーズを解除してください";
      return;
    }
    const details=document.createElement("details");
    details.innerHTML="<summary>細かく指定</summary>";
    const draft={...r}, fields={};
    function field(parent,label,key,value,convert=Number) {
      const wrap=document.createElement("label"), input=document.createElement("input");
      input.type=key==="position"?"text":"number";
      input.step="any";
      input.style.width="100px";
      input.value=value;
      wrap.textContent=label;
      wrap.append(input);
      parent.append(wrap);
      fields[key]=input;
      input.oninput=()=>{
        draft[key]=input.value===""?NaN:convert(input.value);
        sync(key);
      };
    }
    function position() {
      const pos=model.grid.position(draft.start);
      return pos.bar+"."+pos.beat;
    }
    function sync(key) {
      if (key==="position") {
        const [bar,beat]=String(draft.position).split(".").map(Number);
        const begin=model.grid.at(bar);
        const unit=3840/(model.plan.meters.findLast(m=>m[0]<=begin)?.[2]??model.plan.denominator);
        const at=begin+(beat-1)*unit;
        draft.start=/^[1-9]\d*\.[1-9]\d*$/.test(draft.position) && at<model.grid.at(bar+1)?at:NaN;
        fields.start.value=draft.start;
      } else if (key==="start" && draft.start>=0) fields.position.value=position();
      if (key==="speed") draft.stretch=Math.round(10000/draft.speed);
      for (const k of ["length","fade_in","fade_out"]) {
        const rate=k==="length"?4410000/draft.stretch:44100;
        if (key===k+"Seconds") {
          draft[k]=Math.round(draft[key]*rate);
          fields[k].value=draft[k];
        } else if (key===k || key==="speed") fields[k+"Seconds"].value=draft[k]/rate;
      }
    }
    field(div,"始まり（小節.拍）","position",position(),String);
    field(div,"長さ（秒）","lengthSeconds",AudioClips.frames(r)/44100);
    field(div,"フェード（秒） 入り","fade_inSeconds",r.fade_in/44100);
    field(div,"フェード（秒） 終わり","fade_outSeconds",r.fade_out/44100);
    field(div,"音量（%）","clip_gain",r.clip_gain);
    field(div,"速さ（%）","speed",+(10000/r.stretch).toFixed(3));
    field(div,"高さ（半音）","shift",r.shift);
    div.append("速さと高さを変えるには FFmpeg が必要です。",details);
    for (const [key,label] of Object.entries({start:"始まり（四分音符＝960目盛）",offset:"原音の開始（サンプル）",
      length:"原音の長さ（サンプル）",fade_in:"入り（サンプル）",fade_out:"終わり（サンプル）",reverse:"逆再生（0/1）"}))
      field(details,label,key,+r[key]);
    for (const title of ["反映","削除"]) {
      const button=document.createElement("button");
      button.textContent=title;
      button.onclick=()=>{
        try {
          current();
          if (replace(r.row,title==="削除"?"":regionText(draft))) {
            soundPanel();
            const next=$("regions").querySelector("select");
            if (next) {
              next.selectedIndex=Math.min(pick.selectedIndex,next.length-1);
              next.onchange();
            }
          }
        } catch(e) { notice(e.message); }
      };
      div.append(button);
    }
    regionTools(div,r,current);
  };
  pick.onchange();
}
function renderPanel(stem = -1) {
  const song = model;
  const plan = song.plan;
  let rate = 44100, clock = FinishTools.exportClock(song, rate);
  const frame = t => clock.frame(t);
  panel(
    "区間・ステム書き出し",
    `<section class="taskPane" id="exportPane">
 <div class="exportRows">
 <label for="exportWhere">範囲</label>
 <div><span id="exportAll" data-for="score daw">曲全体</span><select id="exportWhere"></select>
  <div id="barRow"><input type="number" min="1" id="fromBar" aria-label="開始小節"> 〜 <input type="number" min="1" id="toBar" aria-label="終了小節"> 小節
  <details id="frameOptions"><summary>フレームで指定<small></small></summary>
  <label>開始 <input type="number" id="fromFrame"></label><label>終了（含まず） <input type="number" id="toFrame"></label></details></div></div>
 <label for="format">形式</label>
 <div><select id="format" title="${/^Win/i.test(navigator.platform) ? "MP3はFFmpegがなくても書き出せます。WAVとMP3以外の音声にはFFmpegが必要です" : "WAV以外の音声にはFFmpegが必要です"}">
  <optgroup label="音声"><option value="wav">WAV</option><option value="mp3">MP3</option><option value="flac">FLAC</option><option value="ogg">OGG</option><option value="aiff">AIFF</option><option value="aac">AAC</option><option value="m4a">M4A</option><option value="all">上の全部を一つの ZIP</option></optgroup>
  <optgroup label="ゲーム"><option value="game">ゲーム用 ZIP</option></optgroup>
  <optgroup label="ほかの作曲ソフト・楽譜"><option value="midi">MIDI</option><option value="midi0">MIDI 形式0</option><option value="mpe" title="全トラックを1ゾーンに統合。ペダルは音長へ変換。その他の制御値とSysExを除外">MPE（微調律・同時15音まで）</option><option value="musicxml">MusicXML</option><option value="daw" title="曲全体の演奏ノートとミックス値。ミュートとソロも反映">DAWproject 1.0</option></optgroup></select>
  <label data-for="daw" title="音色とエフェクトを通した音も残す"><input type="checkbox" id="includeAudio">パートごとの音も入れる</label></div>
 <span data-for="game">入る物</span>
 <div data-for="game">範囲のWAV、パートごとのWAV、ループの位置、曲全体のMIDI
  <label><input type="checkbox" id="gameIntro">範囲より前をイントロとして入れる</label>
  <label><input type="checkbox" id="gameMaster">曲全体のWAVとMP3も入れる</label></div>
 <label for="stem" data-for="audio">パート</label>
 <div data-for="audio"><select id="stem"><option value="-1">全部を混ぜて一つに</option><option value="-2">各トラックを個別に</option></select></div>
 <label for="exportRate" data-for="audio game">音質</label>
 <div data-for="audio game"><select id="exportRate"><option value="44100">44.1 kHz</option><option value="48000">48 kHz</option><option value="88200">88.2 kHz</option><option value="96000">96 kHz</option></select> 16 bit ステレオ
  <label><input type="checkbox" id="tail">終わりの響きを残す（最長10秒）</label></div>
 <label for="exportLoud" data-for="audio">大きさ</label>
 <div data-for="audio"><select id="exportLoud"><option value="">大きすぎる時は下げる</option><option value="asIs">曲のまま</option><option value="1" title="−14 LUFS、山は−1 dBまで。各トラックを個別に出す時は変わらない">配信の曲に合わせる</option></select></div>
 </div>
 <details id="outputOptions" data-for="audio game"><summary>細かい設定<small></small></summary>
 <label data-for="audio"><input type="checkbox" id="monitorBounce">聴きながら書き出す</label>
 <label data-for="audio"><input type="checkbox" id="dry">ミキサーを通す前の音</label>
 <button id="saveOutput">書き出し設定を保存</button> <button id="loadOutput">書き出し設定を読み込む</button> <button id="markers" title="マーカーをJSON形式で保存">マーカーを保存 ↓</button></details>
 <div class="exportActions"><div id="exportMessage" role="status"></div><button id="stopOutput" ${lastBounce?.state === "running" ? "" : "hidden"}>中止</button><button id="bounce" class="hot">書き出し</button></div>
 </section>`,
  );
  const message = $("exportMessage");
  if ($("notice")) message.append($("notice"));
  else message.id = "notice";
  function summaries() {
    const format = $("format").value;
    const kind = ["game","daw"].includes(format) ? format : ["midi","midi0","mpe","musicxml"].includes(format) ? "score" : "audio";
    for (const row of $("exportPane").querySelectorAll("[data-for]")) row.hidden = !row.dataset.for.split(" ").includes(kind);
    $("exportWhere").hidden = ["score","daw"].includes(kind);
    $("barRow").hidden = $("exportWhere").hidden || $("exportWhere").selectedIndex !== $("exportWhere").length-1;
    const names = {monitorBounce:"実時間", dry:"処理前"};
    // パートごとの音は、互いの大きさの差を残す。
    $("exportLoud").disabled = $("stem").value !== "-1";
    $("outputOptions").querySelector("summary small").textContent = kind !== "audio" ? "" :
      Object.keys(names).filter(id => $(id).checked).map(id => names[id]).join("・");
  }
  $("exportPane").addEventListener("change", summaries);
  model.tracks.forEach((t, i) => $("stem").add(new Option(trackLabel(t), i)));
  for (let id of new Set(
    model.tracks
      .flatMap((t) => [t.route?.bus, ...(t.aux ?? []).map((x) => x.bus)])
      .filter(Boolean),
  ))
    $("stem").add(new Option("バス " + id, -2 - id));
  $("stem").value = stem;
  const sides = ["from", "to"];
  const ticks = {};
  function syncFields(preserve = false) {
    const exact = [];
    for (const side of sides) {
      const input = $(side + "Frame"), bar = $(side + "Bar");
      const n = clock.frameBar(input.valueAsNumber, side === "to");
      bar.value = n ?? "";
      bar.max = clock.last;
      if (n == null) exact.push((side === "to" ? "終了 " : "開始 ") + (input.value || "未指定"));
    }
    $("frameOptions").querySelector("small").textContent = exact.length ? exact.join(" / ") + " フレーム" : "";
    syncExportTail(frame(plan.end), preserve);
  }
  function range(a, b) {
    ticks.from = a;
    ticks.to = b;
    $("fromFrame").value = frame(a);
    $("toFrame").value = frame(b);
    syncFields();
  }
  for (const side of sides) {
    const input = $(side + "Frame"), bar = $(side + "Bar"), end = side === "to";
    input.oninput = () => {
      const n = clock.frameBar(input.valueAsNumber, end);
      ticks[side] = n == null ? null : song.grid.at(n + Number(end));
      syncFields(!end);
    };
    bar.oninput = () => {
      const n = bar.valueAsNumber;
      const value = clock.barFrame(n, end);
      input.value = value ?? "";
      ticks[side] = value == null ? null : Math.min(plan.end, song.grid.at(n + Number(end)));
      if (value != null) syncFields(!end);
      else $("frameOptions").querySelector("small").textContent = "1〜" + clock.last + "小節目を指定してください";
    };
  }
  const where = $("exportWhere");
  const places = [{name:"曲全体",start:0,stop:plan.end}, {name:"選んだクリップ",start:p.start,stop:p.stop},
    ...model.arrangement.sections.map(s => ({name:s.name,start:s.begin,stop:s.stop})),
    ...(model.arrangement.barNames ?? []).map(n => ({name:n.name,start:song.grid.at(n.first),stop:song.grid.at(n.last)})),
    ...model.arrangement.regions];
  for (const place of places) where.add(new Option(place.name));
  where.add(new Option("小節で指定"));
  where.onchange = () => {
    const place = places[where.selectedIndex];
    $("barRow").hidden = !!place;
    if (place) range(place.start,place.stop);
  };
  // 小節を選んでいなければ、曲を全部渡すつもりで開いたとみなす。直した後に残っている色は、書き出したい小節ではない。
  const picked = FinishTools.bounds(song, {start:0,stop:plan.end}, repeatSelection.range()?.made || repeatSelection.range()?.compared ? null : $("barRange"), trackWidth, barWidth);
  range(...picked);
  if (picked[0] !== 0 || picked[1] !== plan.end) where.selectedIndex = places.length;
  $("barRow").hidden = where.selectedIndex !== places.length;
  $("exportRate").onchange = () => {
    const next = +$("exportRate").value;
    clock = FinishTools.exportClock(song, next);
    for (const side of sides) {
      const input = $(side + "Frame");
      if (input.value) input.value = ticks[side] == null
        ? Math.min(frame(plan.end), Math.round(input.valueAsNumber * next / rate)) : frame(ticks[side]);
    }
    rate = next;
    syncFields(true);
  };
  const bounds = () => {
    const a = $("fromFrame").valueAsNumber, b = $("toFrame").valueAsNumber;
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b <= a || b > frame(plan.end))
      throw Error("開始と終了を曲の範囲内で指定してください");
    return [a, b];
  };
  click("markers", () => {
    let start, end;
    try { [start, end] = bounds(); }
    catch (e) { return notice(e.message); }
    download(
      JSON.stringify(
        {
          sampleRate: rate,
          bpm: plan.bpm,
          beat: "1/4",
          meter: plan.beats + "/" + plan.denominator,
          ppq: 960,
          endExclusive: true,
          markers: model.arrangement.markers.map((m) => ({
            name: m.name,
            frame: frame(m.tick),
          })),
          start,
          end,
          tempos: plan.tempos,
          meters: plan.meters,
          clips: model.tracks.flatMap((t) =>
            t.places.map((q) => ({
              track: t.name,
              name: q.name,
              start: frame(q.start),
              end: frame(q.stop),
            })),
          ),
        },
        null,
        2,
      ),
      ".markers.json",
    );
  });
  const files = {
    midi: async () => download(await request("midi", midiPlan(song)), ".mid"),
    midi0: async () => download(await request("midi0", midiPlan(song)), "-smf0.mid"),
    mpe: async () => download(await request("mpe", pedalPlayback(midiPlan(song))), "-mpe.mid"),
    musicxml: async () => download(writeMusicXML(song), ".musicxml"),
    daw: async () => {
      notice("DAWproject を作成中…");
      download(await exportDAW(model, $("includeAudio").checked), ".dawproject");
      notice("書き出しました");
    },
  };
  const settings = () => ({
    rate,
    format: $("format").value,
    dry: $("dry").checked,
    tail: $("tail").checked,
    loud: $("exportLoud").value === "1",
        asIs: $("exportLoud").value === "asIs",
  });
  click("saveOutput", () => {
    localStorage.exportPreset = JSON.stringify(settings());
    notice("書き出し設定を保存しました");
  });
  click("loadOutput", () => {
    if (!localStorage.exportPreset) return notice("保存した設定がありません");
    const preset = JSON.parse(localStorage.exportPreset);
    $("format").value = preset.batch ? "all" : preset.format;
    $("exportRate").value = preset.rate ?? 44100;
    $("exportRate").onchange();
    for (const k of ["dry", "tail"]) $(k).checked = !!preset[k];
    $("exportLoud").value = preset.loud ? "1" : preset.asIs ? "asIs" : "";
    $("tail").dataset.chosen = "1";
    summaries();
    syncExportTail(frame(plan.end), true);
  });
  click("stopOutput", () => {
    if (lastBounce?.state === "running") lastBounce.cancelled = true;
  });
  click("bounce", async () => {
    try {
      const format = $("format").value;
      if (song !== model)
        throw Error("曲が変更されました。書き出し画面を開き直してください");
      if (files[format]) return await files[format]();
      const [from, to] = bounds(), tail = $("tail").checked;
      if (format === "game")
        return exportAudio(song, {
          rate,
          from,
          to,
          tail,
          game: true,
          master: $("gameMaster").checked,
          intro: $("gameIntro").checked,
        });
      const monitor = $("monitorBounce").checked;
      if (monitor) {
        stop();
        unlock();
      }
      exportAudio(song, {
        rate,
        from,
        to,
        tail,
        dry: $("dry").checked,
        ...(monitor && { monitor }),
        loud: $("exportLoud").value === "1",
        asIs: $("exportLoud").value === "asIs",
        stem: +$("stem").value,
        formats: format === "all" ? outputFormats : [format],
      }, "range");
      notice("書き出し中…");
    } catch (e) {
      notice(e.message);
    }
  });
  summaries();
}
function updateProgression(lines, g, text) {
  const tokens = (value) => value.match(/[^\s|]+|\|/g) ?? [];
  const old = tokens(g.text),
    next = tokens(text);
  const raw = lines.slice(g.row, g.end + 1).join("\n");
  const mask = raw.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (s) =>
    " ".repeat(s.length),
  );
  const start = mask.indexOf("{") + 1,
    end = mask.lastIndexOf("}");
  const found = [...mask.slice(start, end).matchAll(/[^\s|]+|\|/g)];
  if (found.length !== old.length || found.some((x, i) => x[0] !== old[i]))
    throw Error("コードの位置が分かりません。「曲をテキストで編集」を開いて直してください");
  let result = raw;
  for (let i = found.length - 1; i >= 0; i--) {
    const pos = start + found[i].index;
    const replacement =
      i === found.length - 1 ? next.slice(i).join(" ") : (next[i] ?? "");
    result =
      result.slice(0, pos) + replacement + result.slice(pos + old[i].length);
  }
  return [g.row, g.end - g.row + 1, ...result.split("\n")];
}
function designPanel() {
  const first = $("designFirst"), last = $("designLast");
  first.value = Math.floor(model.grid.number(p.start));
  last.value = Math.max(+first.value, Math.ceil(model.grid.number(p.stop)) - 1);
  const inputs = [
    ["役割", "主旋律|対旋律|ベース|ドラム|伴奏|パッド"],
    ["使用スケール", "主音・モード・一時的な変更"],
    ["フレーズ・音の動き", "上行、跳躍、反復、低音の推移"],
    ["奏法・音順", "アルペジオ（上行）|アルペジオ（往復）|単音|コード|オクターブ"],
    ["リズム・アクセント", "裏拍、ハネ方、フィルの位置"],
    ["他パートとの関係", "キックとの同期、主旋律に応答"],
  ].map(([name, hint], i) => {
    const field = document.createElement("label");
    field.textContent = name;
    const input = document.createElement("input");
    input.placeholder = hint.split("|")[0];
    field.append(input);
    if (hint.includes("|")) {
      const list = document.createElement("datalist");
      list.id = "designOptions" + i;
      for (const item of hint.split("|")) list.append(new Option(item, item));
      input.setAttribute("list", list.id);
      field.append(list);
    }
    $("designFields").append(field);
    return input;
  });
  const drums = new Map(Object.entries(drumKeys).map(([k,v]) => [v,k]));
  const current = () => tr.designs?.find(d => d.from === +first.value && d.to === +last.value);
  function show() {
    const from = +first.value, to = +last.value;
    const valid = first.checkValidity() && last.checkValidity() && from <= to;
    const match = current();
    const conflict = tr.designs?.some(d => d !== match && d.from <= to && from <= d.to);
    $("designSave").disabled = !valid || conflict;
    $("designDelete").hidden = !match;
    $("designMessage").textContent = !valid ? "小節範囲を確認してください" :
      conflict ? "ほかのメモの範囲と重なっています。一覧から選んでください" : "";
    const rows = $("designRows");
    rows.replaceChildren();
    // 誰も書いていないメモの欄は、音の欄に場所を譲る。
    const noted = model.tracks.some(track => track.designs?.length);
    rows.closest("table").querySelector(".designNote").hidden = !noted;
    if (!valid) return;
    inputs.forEach((input,i) => input.value = match?.values[i] ?? "");
    const begin = model.grid.at(from), end = model.grid.at(to+1);
    model.tracks.forEach((track, index) => {
      const row = rows.insertRow();
      function choose(a,b) {
        if (track !== tr) {
          select(index, 0);
          if ($("designFirst") === first) harmonyPanel();
        }
        $("designFirst").value = a;
        $("designLast").value = b;
        $("designFirst").onchange();
      }
      const cell = row.insertCell();
      const btn = document.createElement("button");
      btn.textContent = trackLabel(track);
      btn.disabled = track === tr;
      btn.onclick = () => choose(from,to);
      cell.append(btn);
      const meta = document.createElement("small");
      meta.textContent = [voiceLabel(track.voice) === btn.textContent ? "" : voiceLabel(track.voice), track.follow, track.apply].filter(Boolean).join(" / ");
      cell.append(meta);
      const intent = row.insertCell();
      intent.hidden = !noted;
      for (const d of track.designs ?? []) {
        const b = document.createElement("button");
        b.textContent = d.from + "〜" + d.to + "　" + (d.values[0] || "役割なし");
        b.onclick = () => choose(d.from,d.to);
        intent.append(b);
        if (d.from <= to && d.to >= from) {
          const desc = document.createElement("div");
          desc.textContent = d.values.slice(1).filter(Boolean).join(" ・ ");
          intent.append(desc);
        }
      }
      const notes = (track.performance ?? []).filter(n => n.start < end && n.start+n.len > begin)
        .sort((a,b) => a.start-b.start);
      const drum = drumVoice(track.voice) || model.patterns.some(x => x.name === track.apply && x.steps);
      const lanes = new Map();
      for (const n of notes) {
        const pos = model.grid.position(n.start);
        const key = drum ? drums.get(n.pitch) ?? label(n.pitch) : pos.bar + "小節";
        if (!lanes.has(key)) lanes.set(key, []);
        // 同じ時に鳴る音は一つにまとめる。拍の途中は小数で書く。
        const beats = [...model.grid.beatsBetween(n.start-pos.tick,n.start-pos.tick+3841)];
        const at = (drum ? pos.bar + "." : "") + +(pos.beat + pos.tick/(beats[1][0]-beats[0][0])).toFixed(2);
        const hits = lanes.get(key), same = hits.at(-1);
        if (drum) hits.push(at);
        else if (same?.at === at) same.names.push(label(n.pitch));
        else hits.push({at,names:[label(n.pitch)],toString() { return this.at + " " + this.names.join("・"); }});
      }
      const box = document.createElement("div");
      box.className = "designEvents";
      box.textContent = [...lanes].map(([k,v]) => k + "　" + v.join("　")).join("\n") || "ノートなし";
      row.insertCell().append(box);
    });
  }
  first.onchange = last.onchange = show;
  $("designRows").refreshDesign = show;
  function save(remove) {
    const match = current();
    const values = inputs.map(i => i.value.trim());
    if (remove && !match) return show();
    if (!remove && !values.some(Boolean)) return notice("役割を一つは書いてください");
    const line = "design " + JSON.stringify([+first.value,+last.value,...values]);
    if (!edit(lines => {
      if (remove) lines.splice(match.row, 1);
      else if (match) {
        const old = lines[match.row];
        lines[match.row] = old.slice(0, old.indexOf("design")) + line +
          old.slice(old.lastIndexOf("]") + 1);
      }
      else lines.splice(tr.end, 0, "  " + line);
    })) return notice($("status").textContent);
    show();
    $("designMessage").textContent = remove ? "消しました" : "残しました";
  }
  click("designSave", () => save(false));
  click("designDelete", () => save(true));
  if(hasSteps()) click("designSteps", stepPanel);
  show();
}

function harmonyPanel() {
  panel(
    "和声　/　" + trackLabel(tr),
    `
 <section class="designDesk">
 <div>曲頭　${model.displayBpm} BPM　${model.plan.beats}/${model.plan.denominator}　キー ${model.key}
 <p>範囲　<input id="designFirst" type="number" required min="1" max="100000" aria-label="開始小節"> 〜
 <input id="designLast" type="number" required min="1" max="100000" aria-label="終了小節"> 小節</p></div>
 <div style="overflow:auto;max-height:32vh"><table><thead><tr><th>パート</th><th class="designNote">役割のメモ</th><th title="数字は拍。ドラムは小節.拍">入っている音</th></tr></thead><tbody id="designRows"></tbody></table></div>
 <h4>このパートの役割</h4>
 <div id="designFields"></div>
 <p><button class="hot" id="designSave">残す</button> <button id="designDelete">消す</button> <span id="designMessage"></span></p>
 ${hasSteps() ? '<button id="designSteps">ドラムのステップ入力</button> <small>トラックのパターンを編集</small>' : ''}
 </section>
 <details><summary>コード進行・ボイシング</summary>
 <div class="chordFields"><label>曲の調<select id="tonic"></select></label><label>共有進行<select id="groups"><option value="">新規</option></select></label><label>進行名<input id="gName"></label><label>ボイシング<select id="voicing"></select></label></div>
 <textarea id="chords" placeholder="コード名・ローマ数字（小節の区切りは | ）"></textarea>
 <p><select id="chordIndex"></select><input id="singleChord" size="10"><button id="swapChord">置換</button></p><p>表示 <select id="chordView"><option value="symbol">コード名</option><option value="roman">ローマ数字</option><option value="number">度数</option><option value="tones">構成音</option></select>
 音域 <input id="chordRange" placeholder="C3..C6" size="10"></p><div id="chordPreview"></div><small id="chordUsers"></small>
 <button id="follow" class="hot" title="共有先も変わります。手で入れた音符はそのまま">進行を適用</button> <button id="duplicate">複製して適用</button> <button id="detach">リンク解除</button></details>`,
  );
  designPanel();
  for (let name of [...names, "Db", "Eb", "Gb", "Ab", "Bb"])
    $("tonic").add(new Option(name, name, false, name === model.key));
  const voicings = {close:"狭く重ねる", open:"広げる", root:"根音を一番下", inversion:"転回", drop2:"ドロップ2", drop3:"ドロップ3"};
  for (let name in voicings)
    $("voicing").add(new Option(voicings[name], name, false, name === tr.voicing));
  for (let g of model.progressions)
    $("groups").add(new Option(g.name, g.name, false, g.name === tr.follow));
  $("chordRange").value = tr.range?.map(label).join("..") ?? "";
  const chordTokens = () => [...$("chords").value.matchAll(/[^\s|]+/g)];
  const selectChord = () => {
    $("singleChord").value =
      chordTokens()[$("chordIndex").selectedIndex]?.[0] ?? "";
  };
  $("chordIndex").onchange = selectChord;
  click("swapChord", () => {
    const token = chordTokens()[$("chordIndex").selectedIndex],
      value = $("singleChord").value.trim();
    if (!token || !value || /[\s|]/.test(value))
      return notice("コードを1つ指定してください");
    const len = token[0].split(":")[1];
    $("chords").setRangeText(
      value + (len && !value.includes(":") ? ":" + len : ""),
      token.index,
      token.index + token[0].length,
    );
    previewChords();
  });
  function previewChords() {
    const menu = $("chordIndex"),
      prev = menu.selectedIndex;
    menu.replaceChildren();
    chordTokens().forEach(([text], i) =>
      menu.add(new Option(i + 1 + "　" + text, i)),
    );
    if (menu.length) menu.selectedIndex = clamp(prev, 0, menu.length - 1);
    selectChord();
    $("chordPreview").textContent = "";
    if (!$("chords").value.trim()) return;
    try {
      const list = progression(
        $("chords").value,
        $("tonic").value,
        $("voicing").value,
        model.bar,
      );
      $("chordPreview").textContent = list
        .map((x) => chordDisplay(x, $("tonic").value, $("chordView").value))
        .join("　");
    } catch (e) {
      $("chordPreview").textContent = e.message;
    }
  }
  function change() {
    let g = model.progressions.find((x) => x.name === $("groups").value);
    $("gName").value =
      g?.name ?? "progression" + (model.progressions.length + 1);
    $("chords").value = g?.text.trim() ?? "";
    $("chordUsers").textContent = g
      ? "追従先　" +
        model.tracks
          .filter((t) => t.follow === g.name)
          .map((t) => t.name)
          .join("、")
      : "";
    previewChords();
  }
  $("groups").onchange = change;
  change();
  for (let id of ["tonic", "voicing", "chords", "chordView"])
    $(id).oninput = previewChords;
  function write(copy) {
    let text = $("chords").value.trim().replace(/\s+/g, " "),
      name = $("gName").value;
    let g = model.progressions.find((x) => x.name === $("groups").value);
    if (!/^\w+$/.test(name) || !text)
      return notice("名称は英数字か _ を使用し、コードを入力してください");
    if (copy && model.progressions.some((x) => x.name === name))
      return notice("別の名称を入力してください");
    if (!copy && g && name !== g.name)
      return notice("名称を変更する場合は複製を選んでください");
    let changes = [];
    const range = $("chordRange").value.trim();
    if (range !== (tr.range?.map(label).join("..") ?? ""))
      changes.push([
        tr.rangeRow ?? tr.end,
        tr.rangeRow == null ? 0 : 1,
        ...(range ? ["  range " + range] : []),
      ]);
    if ($("tonic").value !== model.key) {
      if (model.keyRow !== null)
        changes.push([model.keyRow, 1, "key " + $("tonic").value]);
      else changes.push([0, 0, "key " + $("tonic").value]);
    }
    if (g && !copy) {
      try {
        changes.push(updateProgression(model.lines, g, text));
      } catch (e) {
        return notice(e.message);
      }
    } else
      changes.push([
        model.lines.length,
        0,
        "chords " + name + " {",
        "  " + text,
        "}",
      ]);
    for (let [key, v] of [
      ["follow", name],
      ["voicing", $("voicing").value],
    ]) {
      if ((tr[key] ?? (key === "voicing" ? "close" : null)) === v) continue;
      let row = tr[key + "Row"];
      changes.push([row ?? tr.end, row == null ? 0 : 1, "  " + key + " " + v]);
    }
    if (
      edit((lines) => {
        for (const op of changes.sort((a, b) => b[0] - a[0])) {
          if (
            op[1] === 1 &&
            op.length === 3 &&
            !op[2].trim().startsWith("chords ")
          )
            patch(lines, op[0], op[2].trim());
          else lines.splice(...op);
        }
      })
    )
      finishPanelEdit();
    else notice($("status").textContent);
  }
  click("follow", () => write(false));
  click("duplicate", () => write(true));
  $("detach").disabled = !tr.follow;
  click("detach", () => {
    replace(tr.followRow, "");
    finishPanelEdit();
  });
}

function fxPanel(lane = 0, relative = false) {
  if (!Number.isInteger(lane)) lane = 0;
  let fx = tr.fx ?? { lowpass: 22000, drive: 0, send: 0, delay: 0 };
  liveEffects.mount(
    "ミキサー　/　" + trackLabel(tr),
    `

 <div id="effectHead"><button id="effectPower" aria-label="エフェクト" title="エフェクトの入り切り"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3V12M6.5 6.5A8 8 0 1 0 17.5 6.5"/></svg></button><button id="partInserts">インサート</button></div>
 <div id="effectColors" role="group" aria-label="響きの下地"></div>
 <details id="effectRoute"><summary>出力経路・サイドチェイン</summary>
<select id="busOut"><option value="0">マスター直結</option></select>
音量 % <input id="busGain" type="number" min="0" max="200"><label><input id="busMute" type="checkbox">バスをミュート</label>
<p>サイドチェイン <select id="sideKey"><option value="-">なし</option></select>
減衰 % <input id="duckDepth" type="number" min="0" max="100"></p>
<p id="routeInfo"></p><details><summary>追加センド ／ リターン</summary><p title="出力先バスの手前で分岐。送信先のFXは「音源・素材」で設定"><select id="auxBus"></select>センド量 % <input type="number" id="auxAmount" min="0" max="100" value="25"><button id="setAux">センドを追加・更新</button></p><div id="auxRows"></div></details><button id="routeApply">経路を反映</button></details>
<div id="knobs"></div>
 <div id="effectSwitches"><label><input type="checkbox" id="mono">モノラル</label> <label><input type="checkbox" id="invert">極性反転</label><button id="removeFx" title="響き、EQ、コンプレッサーを外します。出力経路、オートメーション、変調、挿入プラグインは残ります">響き・EQ・コンプレッサーを外す</button></div>
 <details id="modTools"><summary>マクロ・周期変調</summary>
<p>トラックのマクロ <select id="macroName"></select> <input id="macroAmount" type="range" min="0" max="100"><output id="macroReadout"></output><button id="writeMacro">マクロ反映</button><button id="dropMacro">解除</button></p>
<p>選択レーンに適用</p>
<select id="modWave"><option value="sine">正弦</option><option value="triangle">三角</option><option value="square">矩形</option><option value="saw">ノコギリ</option><option value="random">ランダムホールド</option><option value="steps">ステップ</option><option value="draw">値の間をなめらかにつなぐ</option></select>
周期 <input id="modPeriod" size="7" value="1/4"> 深さ <input type="number" id="modDepth" min="0" max="100" value="40">% シード <input type="number" id="modSeed" min="0" max="4294967295" value="0">
<p>各ステップの値（%） <input id="modSteps" placeholder="空白区切り 0〜100"></p><button id="writeMod">周期変調を反映</button><button id="dropMod">変調解除</button></details>
 <details id="automation"><summary>オートメーション</summary><select id="autoAnchor"><option value="time">曲の時刻に固定</option><option value="clip">共有クリップに追従</option></select><small id="anchorHelp"></small><select id="lane"><option>音量 %</option><option>残響 %</option><option>ディレイ %</option><option>ドライブ %</option><option>ローパス Hz</option></select>
 <p>時刻 <input type="number" style="width:120px" id="autoTime" min="0" value="${Math.floor(tick)}"> 目盛（四分音符＝960）　
 値 <input type="number" id="autoValue"> <input type="range" id="autoKnob"><label><input id="writeKnob" type="checkbox">再生中にスライダー操作を記録</label>　
 <select id="curve"><option>直線</option><option>瞬間</option><option>曲線</option><option>加速</option><option>減速</option><option>指数</option><option>ベジェ</option><option>対数尺度</option></select>
 <button id="point">追加・更新</button></p><div id="autoList"></div><details id="batchPoints"><summary>複数レーンの制御点をまとめて編集</summary><div id="pointRows"></div>移動量（目盛） <input type="number" id="movePoints" value="0"> 値の倍率 % <input type="number" id="scalePoints" min="0" max="1000" value="100"><button id="applyPoints">選択に反映</button></details></details>`,
  );
  click("partInserts", () => {
    fxDestination = -1;
    soundPage = "1";
    soundPanel();
  });
  for (let i = 1; i <= 32; i++) $("busOut").add(new Option("バス " + i, i));
  model.tracks.forEach((t) => {
    if (t !== tr) $("sideKey").add(new Option(trackLabel(t), t.name));
  });
  $("sideKey").value = tr.route?.source ?? "-";
  $("duckDepth").value = tr.route?.depth ?? 50;
  $("busOut").value = tr.route?.bus ?? 0;
  function routeInfo() {
    let id = +$("busOut").value,
      b = model.buses.get(id);
    $("busGain").disabled = $("busMute").disabled = !id;
    $("busGain").value = b?.gain ?? 100;
    $("busMute").checked = !!b?.mute;
    let inputs = model.tracks
      .filter((t) => (t.route?.bus ?? 0) === id)
      .map((t) => t.name);
    $("routeInfo").textContent =
      (inputs.join(" + ") || "未接続") +
      " → " +
      (id ? "バス " + id + " → " : "") +
      "マスター" +
      (b?.mute || b?.gain === 0 ? "　バスが無音です" : "");
  }
  for (let id = 1; id <= 32; id++) $("auxBus").add(new Option("Bus " + id, id));
  for (const send of tr.aux ?? []) {
    const button = document.createElement("button");
    button.textContent =
      "→ Bus " +
      send.bus +
      " " +
      send.amount +
      "%" +
      (send.gain ? "" : " 無音") +
      " ×";
    button.onclick = () => {
      replace(send.row, "");
      fxPanel(lane, relative);
    };
    $("auxRows").append(button);
  }
  click("setAux", () => {
    const bus = +$("auxBus").value,
      amount = $("auxAmount").value,
      old = tr.aux?.find((s) => s.bus === bus);
    if (!amount || !$("auxAmount").checkValidity())
      return notice("センド量は0〜100%です");
    const text = "aux " + bus + " " + amount;
    if (
      edit((lines) =>
        old
          ? patch(lines, old.row, text)
          : lines.splice(tr.end, 0, "  " + text),
      )
    )
      fxPanel(lane, relative);
    else notice($("status").textContent);
  });
  $("busOut").onchange = routeInfo;
  routeInfo();
  click("routeApply", () => {
    let id = +$("busOut").value,
      b = model.buses.get(id);
    let value = ["route", id, $("sideKey").value, $("duckDepth").value].join(
      " ",
    );
    if (
      edit((lines) => {
        if (id) {
          let text = [
            "bus",
            id,
            $("busGain").value,
            +$("busMute").checked,
          ].join(" ");
          if (b) patch(lines, b.row, text);
          else lines.push(text);
        }
        if (tr.route) patch(lines, tr.route.row, value);
        else lines.splice(tr.end, 0, "  " + value);
      })
    )
      fxPanel();
  });
  liveEffects.bind();
  modulationPanel(lane);
  $("lane").add(new Option("パン"));
  $("writeMod").disabled = lane === 5;
  $("lane").selectedIndex = lane;
  $("lane").onchange = () =>
    fxPanel($("lane").selectedIndex, $("autoAnchor").value === "clip");
  const owner = relative ? c : tr;
  let points = (owner.automation ?? []).filter((x) => x.lane === lane);
  $("autoAnchor").selectedIndex = +relative;
  $("autoAnchor").options[1].disabled = !!c.generated;
  $("autoAnchor").onchange = () =>
    fxPanel(lane, $("autoAnchor").value === "clip");
  $("anchorHelp").textContent = relative
    ? "クリップ先頭からの目盛。共有する全配置に反映します。"
    : "";
  const localTime = (t) => {
    if (!relative) return Math.floor(t);
    const span = c.span ?? c.bars * model.bar;
    let at = Math.floor((t - p.start) / p.factor);
    if (at < 0 || t >= p.stop) return -1;
    at %= span;
    return p.reverse ? span - 1 - at : at;
  };
  if (relative) $("autoTime").value = Math.max(0, localTime(tick));
  let scale = lane === 4 ? 1 : 100;
  let low = lane === 4 ? 20 : lane === 5 ? -100 : 0,
    high = lane === 4 ? 22000 : lane === 0 ? 200 : 100;
  for (let id of ["autoValue", "autoKnob"]) {
    $(id).min = low;
    $(id).max = high;
    $(id).value = [100, fx.send, fx.delay, fx.drive, fx.lowpass, tr.pan][lane];
  }
  paintFader($("autoKnob"));
  const target = tr;
  function write(changes) {
    if (!EffectLines.writable()) return;
    if (tr !== target)
      return notice("編集対象が変わりました。ミキサーを開き直してください");
    const rows = new Map();
    for (let [at, val] of changes) {
      if (
        !Number.isInteger(at) ||
        at < 0 ||
        at > 20000000 ||
        !Number.isInteger(val) ||
        val < low ||
        val > high
      )
        return notice("制御点の時刻と値を確認してください");
      let next = points.find((x) => x.tick >= at);
      let text = [lanes[lane], at, val, $("curve").selectedIndex].join(" ");
      let row = next?.row ?? owner.end;
      if (!rows.has(row)) rows.set(row, { insert: [] });
      if (next?.tick === at) rows.get(row).replace = text;
      else rows.get(row).insert.push("  " + text);
    }
    if (
      edit((lines) => {
        if (lane === 1) startReverb(lines, target);
        for (let [row, op] of [...rows].sort((a, b) => b[0] - a[0])) {
          if (op.replace) patch(lines, row, op.replace);
          if (op.insert.length) lines.splice(row, 0, ...op.insert);
        }
      })
    )
      fxPanel(lane, relative);
  }

  const marked = new Set();
  for (const pt of owner.automation ?? []) {
    const label = document.createElement("label"),
      box = document.createElement("input");
    box.type = "checkbox";
    box.onchange = () => (box.checked ? marked.add(pt) : marked.delete(pt));
    label.append(
      box,
      $("lane").options[pt.lane].text +
        " @" +
        pt.tick +
        "　" +
        EffectLines.format(pt.lane, pt.value),
    );
    $("pointRows").append(label, document.createElement("br"));
  }
  click("applyPoints", () => {
    if (!EffectLines.writable()) return;
    if (tr !== target || !marked.size)
      return notice("編集対象の制御点を選択してください");
    const shift = +$("movePoints").value,
      scale = +$("scalePoints").value / 100;
    if (
      !$("movePoints").value ||
      !$("scalePoints").value ||
      !Number.isInteger(shift) ||
      !$("scalePoints").checkValidity()
    )
      return notice("移動量と倍率を確認してください");
    if (
      edit((lines) => {
        for (const pt of marked)
          patch(
            lines,
            pt.row,
            [
              lanes[pt.lane],
              pt.tick + shift,
              Math.round(pt.value * (pt.lane === 4 ? 1 : 100) * scale),
              pt.curve,
            ].join(" "),
          );
      })
    )
      fxPanel(lane, relative);
  });
  let capture = new Map();
  $("autoValue").oninput = () => {
    $("autoKnob").value = $("autoValue").value;
    paintFader($("autoKnob"));
  };
  $("autoKnob").oninput = (e) => {
    $("autoValue").value = e.target.value;
    if (playing && $("writeKnob").checked) {
      let at = localTime(tick);
      if (at < 0) return;
      capture.set(at, +e.target.value);
      $("autoTime").value = at;
    }
  };
  $("autoKnob").onchange = () => {
    if (capture.size) {
      write([...capture].sort((a, b) => a[0] - b[0]));
      if ($("writeKnob")) $("writeKnob").checked = true;
    }
  };
  click("point", () =>
    write([[Number($("autoTime").value), Number($("autoValue").value)]]),
  );
  for (let point of points) {
    let btn = document.createElement("button");
    btn.textContent =
      point.tick +
      " 目盛　" +
      EffectLines.format(lane, point.value) + "　" +
      $("curve").options[point.curve].text +
      " ×";
    btn.onclick = () => {
      if (!EffectLines.writable() || tr !== target) return;
      replace(point.row, "");
      fxPanel(lane, relative);
    };
    $("autoList").append(btn);
  }
}
let meters = [];
function outputNode() {
  wakeClock();
  if (!meters.length) {
    let splitter = ctx.createChannelSplitter(2),
      output = ctx.createGain();
    output.connect(ctx.destination);
    output.connect(splitter);
    for (let k = 0; k < 2; k++) {
      let analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      splitter.connect(analyser, k);
      meters.push({
        analyser,
        buffer: new Float32Array(2048),
        meter: $("peak" + k),
      });
    }
    outputNode.bus = output;
  }
  return outputNode.bus;
}
function setLevel(meter, db, title = true) {
  const value = Math.min(meter.max, Math.max(meter.min, db));
  if (meter.value !== value) meter.value = value;
  if (title) {
    const label = db.toFixed(1) + " dBFS";
    if (meter.title !== label) meter.title = label;
  }
}

function drawLevels() {
  let moving = false;
  for (let { analyser, buffer, meter } of meters) {
    analyser.getFloatTimeDomainData(buffer);
    let peak = 0;
    for (let i = 0; i < buffer.length; i++)
      peak = Math.max(peak, Math.abs(buffer[i]));
    let db = 20 * Math.log10(Math.max(0.001, peak));
    if (db > -60) moving = true;
    setLevel(meter, db);
  }
  return moving;
}
function arrangementLane(song) {
  const { arrangement: a, bar } = song;
  if (!a.sections.length && !song.progressions.length) return "";
  const paint = (text, start, len) =>
    '<span style="position:absolute;overflow:hidden;white-space:nowrap;padding:3px 5px;left:' +
    (trackWidth + start * barWidth) +
    "px;width:" +
    len * barWidth +
    'px;height:23px;border-left:2px solid #ad3a27">' +
    text +
    "</span>";
  let sections = (a.barNames ? [] : a.sections)
    .map((s) => paint(s.name, s.begin / bar, (s.stop - s.begin) / bar))
    .join("");
  let rows = song.progressions
    .map(
      (g) =>
        '<div style="position:relative;height:23px;background:#e9ddc4"><b style="padding:5px">' +
        g.name +
        "</b>" +
        g.events
          .map((e) => paint(e.symbol, e.start / bar, e.len / bar))
          .join("") +
        "</div>",
    )
    .join("");
  return (
    a.barNames ? rows : '<div style="position:relative;height:23px;background:#bcb7ac"><b style="padding:5px">セクション</b>' +
    sections +
    "</div>" +
    rows
  );
}
function structurePanel() {
  const a = model.arrangement;
  panel(
    "構成と配置　/　" + trackLabel(tr),
    `

 <div id="sectionList"></div>
 <div class="panel"><input id="newName" placeholder="セクション名" size="14"><input type="number" id="newLength" min="1" value="4"> 小節<button id="createSection">末尾に追加</button></div>
 <div class="panel">配置先 <select id="anchor"></select> <select id="fit"><option value="none">長さを維持</option><option value="loop">反復</option><option value="stretch">伸縮</option><option value="trim">切り詰め</option></select> <button id="attach">配置</button></div>
 <div class="panel">マーカー <input id="markerName" size="12"><select id="markerEdge"><option value="">区間の先頭</option><option value=".end">区間末尾</option></select> <button id="mark">追加</button></div>
 <p id="marks"></p>`,
  );
  let apply = (fn) => {
    if (edit(fn)) structurePanel();
    else notice($("status").textContent);
  };
  a.sections.forEach((s, i) => {
    $("anchor").add(new Option(s.name, s.name, false, p.section === s.name));
    let row = document.createElement("div");
    row.className = "panel";
    row.append(s.at + 1 + " 小節目　" + s.name + "　");
    let length = document.createElement("input");
    length.type = "number";
    length.min = 1;
    length.value = s.bars;
    row.append(length);
    for (let op of ["長さを変更", "↑", "↓", "削除"]) {
      let btn = document.createElement("button");
      btn.textContent = op;
      let dest = a.sections[i + (op === "↑" ? -1 : 1)];
      btn.disabled = (op === "↑" || op === "↓") && !dest;
      btn.onclick = () =>
        apply((lines) => {
          if (op === "削除") lines.splice(s.row, 1);
          else if (op === "長さを変更")
            patch(
              lines,
              s.row,
              "section " + s.name + " " + length.value + "bars",
            );
          else
            [lines[s.row], lines[dest.row]] = [lines[dest.row], lines[s.row]];
        });
      row.append(btn);
    }
    $("sectionList").append(row);
  });
  $("fit").value = p.fill ?? "none";
  // 区間がまだ無い間は、選べる物の無い欄を出さない。
  for (const id of ["attach","mark"]) if (!a.sections.length) $(id).closest("div").style.display = "none";
  click("attach", () =>
    apply((l) =>
      patch(
        l,
        p.row,
        "at " +
          $("anchor").value +
          " use " +
          c.name +
          " fill=" +
          $("fit").value,
      ),
    ),
  );
  click("createSection", () => {
    let name = $("newName").value;
    if (!/^\w+$/.test(name))
      return notice("名前は英数字と _ を使用してください");
    let line = "  section " + name + " " + $("newLength").value + "bars";
    apply((l) => {
      if (a.end == null) l.push("arrangement {", line, "}");
      else l.splice(a.end, 0, line);
    });
  });
  click("mark", () => {
    let name = $("markerName").value;
    if (!/^\w+$/.test(name))
      return notice("名前は英数字と _ を使用してください");
    apply((l) =>
      l.splice(
        a.end,
        0,
        "  marker " + name + " at " + $("anchor").value + $("markerEdge").value,
      ),
    );
  });
  for (let m of a.markers) {
    let b = document.createElement("button");
    b.textContent = m.name + "　" + model.grid.number(m.tick) + " 小節目";
    b.onclick = () => {
      seek(m.tick);
      finishPanelEdit();
    };
    $("marks").append(b);
  }
}

function regionTools(div, r, current) {
  function action(title, fn) {
    let b = document.createElement("button");
    b.textContent = title;
    b.onclick = async () => {
      try {
        current();
        await fn();
      } catch (e) {
        notice(e.message);
      }
    };
    div.append(b);
  }
  const tm = timeline(model.plan);
  const sample = (t) => Math.floor(tm.seconds(t) * 44100);
  const start = sample(r.start),
    end = start + Math.round((r.length * r.stretch) / 100);
  action("波形で範囲選択", async () => {
    if (div.querySelector("canvas")) return;
    const pcm = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(
      await request("asset/" + r.id, {}),
    );
    current();
    if (r.offset + r.length > pcm.length)
      throw Error("素材の長さが不足しています");
    const box = document.createElement("section");
    box.innerHTML =
      '<canvas width="1000" height="108" style="display:block;width:100%;touch-action:none;cursor:crosshair"></canvas><output></output><button>選択部分を残す</button><button>原音を鍵盤へ</button><button>全範囲</button>';
    div.append(box);
    const canvas = box.querySelector("canvas"),
      g = canvas.getContext("2d"),
      out = box.querySelector("output");
    const data = pcm.getChannelData(0),
      right = pcm.getChannelData(pcm.numberOfChannels - 1),
      peaks = new Float32Array(canvas.width);
    for (let i = 0; i < r.length; i++) {
      const x = Math.floor((i / r.length) * canvas.width),
        at = r.offset + (r.reverse ? r.length - 1 - i : i);
      peaks[x] = Math.max(peaks[x], Math.abs(data[at]), Math.abs(right[at]));
    }
    let a = 0,
      b = r.length,
      anchor = null;
    const offset = () => r.offset + (r.reverse ? r.length - b : a);
    const atTick = (i) =>
      Math.round(tm.tick((start + (i * r.stretch) / 100) / 44100));
    function paint() {
      g.fillStyle = "#e5e1db";
      g.fillRect(0, 0, 1000, 108);
      g.fillStyle = "#facaba";
      g.fillRect((1000 * a) / r.length, 0, (1000 * (b - a)) / r.length, 108);
      g.fillStyle = "#713225";
      peaks.forEach((v, x) => g.fillRect(x, 54 - v * 52, 1, 1 + v * 104));
      out.textContent =
        "原音 " +
        offset() +
        " 〜 " +
        (offset() + b - a) +
        " 未満 ／ " +
        (b - a) +
        " サンプル　";
    }
    const index = (e) =>
      Math.round(
        clamp(
          (e.clientX - canvas.getBoundingClientRect().left) /
            canvas.clientWidth,
          0,
          1,
        ) * r.length,
      );
    canvas.onpointerdown = (e) => {
      anchor = index(e);
      canvas.setPointerCapture(e.pointerId);
    };
    canvas.onpointermove = (e) => {
      if (anchor === null) return;
      const pos = index(e);
      if (pos !== anchor) {
        a = Math.min(pos, anchor);
        b = Math.max(pos, anchor);
        paint();
      }
    };
    canvas.onpointercancel = () => (anchor = null);
    canvas.onpointerup = (e) => {
      if (anchor !== null) {
        canvas.onpointermove(e);
        if (anchor === index(e)) seek(atTick(anchor));
        anchor = null;
      }
    };
    const [trim, assign, reset] = box.querySelectorAll("button");
    reset.onclick = () => {
      a = 0;
      b = r.length;
      paint();
    };
    trim.onclick = () => {
      try {
        current();
        if (
          replace(
            r.row,
            regionText({
              ...r,
              start: atTick(a),
              offset: offset(),
              length: b - a,
              fade_in: Math.max(
                0,
                r.fade_in - Math.round((a * r.stretch) / 100),
              ),
              fade_out: Math.max(
                0,
                r.fade_out - Math.round(((r.length - b) * r.stretch) / 100),
              ),
            }),
          )
        )
          soundPanel();
      } catch (e) {
        notice(e.message);
      }
    };
    assign.onclick = async () => {
      try {
        current();
        const length = b - a,
          first = offset();
        if (length > 5292000) throw Error("サンプルは120秒以内にしてください");
        const analysis = await analyzeClip(pcm, first, first + length);
        current();
        const z = {
          id: r.id,
          root: analysis.root ?? 60,
          low: 0,
          high: 127,
          min: 1,
          max: 127,
          offset: first,
          length,
          attack: 2,
          release: 15,
          repeat: false,
        };
        if (edit((l) => l.splice(tr.end, 0, "  " + zoneText(z)))) {
          samplerPanel();
          notice(
            analysis.root == null
              ? "基準音を推定できないため C4 を仮設定しました"
              : "推定基準音 " + label(z.root),
          );
        }
      } catch (e) {
        notice(e.message);
      }
    };
    paint();
  });
  action("ピーク正規化", async () => {
    const pcm = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(
      await request("asset/" + r.id, {}),
    );
    current();
    let peak = 0;
    for (let ch = 0; ch < pcm.numberOfChannels; ch++) {
      const data = pcm.getChannelData(ch);
      for (
        let i = r.offset;
        i < Math.min(data.length, r.offset + r.length);
        i++
      )
        peak = Math.max(peak, Math.abs(data[i]));
    }
    if (!peak) throw Error("無音の範囲です");
    if (
      replace(
        r.row,
        regionText({
          ...r,
          clip_gain: Math.min(10000, Math.floor(89.125 / peak)),
        }),
      )
    )
      soundPanel();
  });
  action("再生位置で分割", () => {
    const parts=AudioClips.change(tm,r,"split",Math.floor(tick));
    if (edit(lines=>lines.splice(r.row,1,...parts.map(x=>"  "+regionText(x))))) soundPanel();
  });
  action("次とクロスフェード", () => {
    const next = tr.regions
      .filter((x) => x.start > r.start && x.id !== tr.vst?.freeze)
      .sort((a, b) => a.start - b.start)[0];
    const overlap = next ? end - sample(next.start) : 0;
    if (
      overlap <= 0 ||
      overlap > Math.round((next.length * next.stretch) / 100)
    )
      throw Error("次の素材の先頭をこの素材の末尾に重ねてください");
    if (
      edit((lines) => {
        patch(lines, r.row, regionText({ ...r, fade_out: overlap }));
        patch(lines, next.row, regionText({ ...next, fade_in: overlap }));
      })
    )
      soundPanel();
  });
}

const placeDefaults = {
  transpose: 0,
  scale: 100,
  velocity: 100,
  quantize: 0,
  blend: 70,
  swing: 50,
  timing: 0,
  strength: 0,
  duration: 0,
  seed: 42,
  invert: null,
  reverse: 0,
};
function clipDrop(places, moving, edge, destination, model = globalClipModel()) {
  const length = moving.stop - moving.start;
  const changes = new Map();
  for (const item of places) {
    let start = item.start;
    if (edge == null) {
      if (item === moving) start = destination;
    } else if (item === moving) {
      start = edge > moving.start ? edge - length : edge;
    } else if (start >= edge && start < moving.start) start += length;
    else if (start > moving.start && start < edge) start -= length;
    if (start === item.start) continue;

    const bar = model.grid.number(start);
    const section = item.section && model.arrangement.sections.find(
      s => s.begin <= start && start < s.stop,
    );
    if (section && (item.fill === "none" || section.stop - start === item.stop - item.start ||
        (item.fill === "trim" && section.stop - start >= (item.clip.span ?? item.clip.bars * model.bar)))) {
      const offset = start === section.begin ? "" : " + " + (start - section.begin) + "/3840";
      changes.set(item, "at " + section.name + offset + " use " + item.name + " fill=" + item.fill);
    } else if (start < 0 ||
        (item.section && item.stop - item.start !== (item.clip.span ?? item.clip.bars * model.bar))) {
      return { error: "この位置ではクリップの長さを保てません" };
    } else {
      changes.set(item, item.section || item.implicit || item.offset || !Number.isInteger(bar) ? placeText(item, bar, model) :
        model.lines[item.row].trim().replace(/^((?:at )?bar )\d+/, "$1" + bar));
    }
  }
  return { changes };
}

function globalClipModel() { return model; }
function placeText(place, bar, model = globalClipModel()) {
  const fields = ["at bar", Math.floor(bar), "use", place.name];
  if (bar % 1) fields.push("offset=" + Math.round(model.grid.at(bar) - model.grid.at(Math.floor(bar))));
  for (const [k, v] of Object.entries(placeDefaults)) {
    if (place[k] != null && place[k] !== v) fields.push(k + "=" + place[k]);
  }
  if (place.groove) fields.push("groove=" + place.groove.join(","));
  if (typeof FeelModel !== "undefined") fields.push(...FeelModel.fields(place));
  for (let change of place.overrides ?? []) fields.push("override=" + change);
  return fields.join(" ");
}
function transformPanel() {
  const base=p, song=model, text=src;
  const board=$("studio").open && $("studio").querySelector(".boardGrid");
  panel(board ? "配置の変換" : "移調・変換",
    '<div id="transforms"></div><button id="hearTransform" aria-pressed="false">聴く</button> ' +
    '<button id="commitTransform" class="hot">適用</button> <button id="clearTransform">変換を外す</button>'+
    '<style>#transforms{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:10px 14px;align-items:center;margin-bottom:16px}'+
    '#transforms span{display:flex;flex-wrap:wrap;gap:6px;align-items:center}#transforms input[type=checkbox]{margin:0}</style>');
  const root=$("transforms"), fields={};
  for (const [key,name] of Object.entries({
    transpose:"高さ（半音）", scale:"速さ %", velocity:"強さ %", invert:"上下を反転する中心の音", reverse:"後ろから鳴らす"
  })) {
    const pitch=key==="invert";
    const f=fields[key]=document.createElement(pitch ? "select" : "input");
    f.id="place_"+key;
    const value=base[key] ?? placeDefaults[key];
    if (pitch) {
      f.add(new Option("そのまま",""));
      for (let i=0;i<128;i++) f.add(new Option(label(i),i));
      f.value=value ?? "";
    } else if (key==="reverse") {
      f.type="checkbox";
      f.checked=!!value;
    } else {
      Object.assign(f,key==="scale" ? {type:"number",min:12.5,max:10000,step:"any",value:+(10000/value).toFixed(3)}
        : key==="transpose" ? {type:"number",min:-127,max:127,value:value??0} : {type:"number",min:1,max:400,value});
      f.required=true;
    }
    const caption=document.createElement("label"), cell=document.createElement("span");
    caption.htmlFor=f.id;
    caption.textContent=name;
    cell.append(f);
    if (key==="transpose") for (const step of [-12,12]) {
      const b=document.createElement("button");
      b.type="button";
      b.textContent=step<0 ? "−1オクターブ" : "＋1オクターブ";
      b.onclick=()=>{ f.value=+f.value+step; f.oninput(); };
      cell.append(b);
    }
    root.append(caption,cell);
    f.oninput=()=>{ if (hearing()) run(false,true); };
  }
  const hearing=()=>$("hearTransform").getAttribute("aria-pressed")==="true";
  function run(reset,listen=false) {
    if (base!==p || model!==song || text!==src) return notice("クリップを選び直してください");
    if (!reset && !Object.values(fields).every(f=>f.reportValidity())) return FeelPanel.end(false);
    const lines=song.lines.slice();
    if (base.blockEnd!=null || base.section) return notice("このクリップは変更できません。別のクリップを選んでください");
    const originalLine=base.implicit ? "  at bar 1 use "+base.name : lines[base.row];
    // Mask comments at the same character offsets so a commented-out option stays intact.
    let line=originalLine;
    const visible=()=>line.replace(/\/\*.*?\*\/|\/\/.*$|\/\*.*$/g,m=>" ".repeat(m.length));
    for (const [key,f] of Object.entries(fields)) {
      const value=reset ? placeDefaults[key] : key==="reverse" ? +f.checked :
        key==="scale" ? Math.round(10000/+f.value) : f.value==="" ? null : +f.value;
      if (!reset && value===(base[key] ?? placeDefaults[key])) continue;
      const token=value===placeDefaults[key] ? "" : " "+key+"="+value;
      const re=new RegExp("\\s"+key+"=-?\\d+(?=\\s|$)");
      const code=visible(), match=re.exec(code);
      const at=match?.index ?? code.trimEnd().length;
      line=line.slice(0,at)+token+line.slice(at+(match?.[0].length ?? 0));
    }
    if (base.implicit) {
      if (line!==originalLine) lines.splice(base.row,0,line);
    } else lines[base.row]=line;
    const next=lines.join("\n");
    if (listen) return FeelPanel.transform(next,$("hearTransform"));
    FeelPanel.end(false);
    if (next===text || update(next,true,true)) {
      if (playing && model!==song) liveEffects.adopt(song.plan);
      finishPanelEdit();
    }
  }
  click("hearTransform",()=>hearing() ? FeelPanel.end(false) : run(false,true));
  click("commitTransform",()=>run(false));
  click("clearTransform",()=>run(true));
}

function modulationPanel(lane) {
  const target = tr;
  function save(existing, text, definition = []) {
    if (tr !== target) return notice("編集中にトラックが変わりました");
    if (
      !edit((lines) => {
        if (existing) patch(lines, existing.row, text);
        else if (text) lines.splice(target.end, 0, "  " + text);
        lines.push(...definition);
      })
    )
      return;
    fxPanel(lane);
    $("modTools").open = true;
  }
  const select = $("macroName"),
    knob = $("macroAmount");
  for (const name of model.macros.keys()) select.add(new Option(name, name));
  if (!model.macros.has("distance"))
    select.add(new Option("距離感（新規）", "distance"));
  const macro = () => target.macros?.find((m) => m.name === select.value);
  knob.oninput = () => ($("macroReadout").textContent = knob.value + "%");
  select.onchange = () => {
    knob.value = (macro()?.value ?? 0) * 100;
    paintFader(knob);
    knob.oninput();
    $("dropMacro").disabled = !macro();
  };
  select.onchange();
  click("dropMacro", () => save(macro(), ""));
  click("writeMacro", () =>
    save(
      macro(),
      "macro " + select.value + " " + +knob.value / 100,
      model.macros.has(select.value)
        ? []
        : [
            "macro distance {",
            "  range 0..1",
            "  map filter.cutoff 12000Hz..1500Hz",
            "  map reverb.mix 10%..70%",
            "  map channel.gain 0dB..-8dB",
            "}",
          ],
    ),
  );
  const current = target.modulators?.find((m) => m.lane === lane);
  $("dropMod").disabled = !current;
  if (current) {
    const d = current.control;
    $("modWave").value = d.wave;
    $("modDepth").value = Math.round(100 * d.depth);
    $("modSeed").value = d.seed;
    $("modSteps").value = d.steps.map((x) => Math.round(x * 100)).join(" ");
    $("modPeriod").value =
      model.lines
        .slice(model.modulators.get(current.name).row + 1)
        .map((x) => /^\s*period (\S+)/.exec(x))
        .find(Boolean)?.[1] ?? "1/4";
  }
  click("dropMod", () => save(current, ""));
  click("writeMod", () => {
    const wave = $("modWave").value,
      period = $("modPeriod").value,
      steps = $("modSteps").value.trim();
    if (
      !/^\d+(?:\/\d+|bars?)$/.test(period) ||
      (["steps", "draw"].includes(wave) && !/^\d+(?: +\d+)*$/.test(steps))
    )
      return notice("周期と各ステップの値を確認してください");
    let n = 1;
    while (model.modulators.has("motion_" + n)) n++;
    const name = "motion_" + n;
    save(current, "modulate " + lanes[lane] + " using " + name, [
      "modulator " + name + " {",
      "  period " + period,
      "  depth " + $("modDepth").value + "%",
      "  seed " + $("modSeed").value,
      "  " +
        (["steps", "draw"].includes(wave)
          ? wave + " [" + steps + "]"
          : "waveform " + wave),
      "}",
    ]);
  });
}

function midiControlEditor() {
  const target = tr;
  $("followProgram").checked = target.programRow != null;
  $("followProgram").onchange = () => {
    if (tr !== target) return notice("トラックを選び直してください");
    if (
      edit((lines) => {
        if (target.programRow != null) patch(lines, target.programRow, "");
        else lines.splice(target.end, 0, "  follow_program");
      })
    )
      soundPanel();
  };
  const song = model;
  if (
    song.plan.original &&
    song.controlRow == null &&
    !song.controllerRows.length
  ) {
    const button = document.createElement("button");
    button.textContent = "原本から制御情報を展開";
    button.onclick = async () => {
      try {
        const bytes = Uint8Array.from(
          atob(song.plan.original.replaceAll("-", "+").replaceAll("_", "/")),
          (x) => x.charCodeAt(0),
        );
        const data = await importMidiFile(new Blob([bytes]));
        if (!data || song !== model) return;
        if (
          edit((lines) => {
            lines.push("midi_controls");
            for (const event of data.controls) lines.push(midiEventText(event));
          })
        ) {
          soundPanel();
          $("midiEvents").open = true;
        }
      } catch (e) {
        notice(e.message);
      }
    };
    const box = $("midiEvents");
    box.replaceChildren(box.querySelector("summary"), button);
    return;
  }
  const rows = song.controllerRows
    .slice()
    .sort((a, b) => a.event[0] - b.event[0]);
  const pick = $("controlPick"),
    kind = $("ctlType"),
    value = $("ctlValue"),
    param = $("ctlParam"),
    ch = $("ctlChannel"),
    time = $("ctlTime");
  // 再生位置と同じ「小節.拍.細かい位置」で読み書きする。
  const written = t => {
    const at = song.grid.position(t);
    return at.bar + "." + at.beat + "." + String(Math.floor(at.tick)).padStart(3,"0");
  };
  const read = text => {
    const [bar,beat = 1,rest = 0] = text.split(".").map(Number);
    if (bar < 1) return NaN;
    const from = song.grid.at(bar), spot = [...song.grid.beatsBetween(from,song.grid.at(bar+1))][beat-1];
    return spot && rest < 3840 ? spot[0]+rest : NaN;
  };
  let page = 0;
  function fill() {
    pick.replaceChildren(new Option("新しく足す" + (rows.length ? "　全" + rows.length + "件" : ""), ""));
    pick.hidden = !rows.length;
    $("controlPrev").hidden = $("controlNext").hidden = rows.length <= 100;
    for (
      let index = page * 100;
      index < Math.min(rows.length, page * 100 + 100);
      index++
    ) {
      const [t, c, k, n, v] = rows[index].event;
      pick.add(
        new Option(
          written(t) +
            " · ch " +
            (c + 1) +
            " · " +
            kind.options[k].text +
            " " +
            n +
            " = " +
            v,
          index,
        ),
      );
    }
    $("controlPrev").disabled = page === 0;
    $("controlNext").disabled = (page + 1) * 100 >= rows.length;
    pick.onchange();
  }
  kind.onchange = () => {
    param.disabled = ![0, 2].includes(kind.selectedIndex);
    value.max = kind.selectedIndex === 1 ? 16383 : 127;
  };
  pick.onchange = () => {
    const [t, c, k, n, v] = rows[pick.value]?.event ?? [
      Math.floor(tick),
      song.plan.midi_channels[ti],
      0,
      64,
      127,
    ];
    time.value = written(t);
    ch.value = c + 1;
    kind.selectedIndex = k;
    param.value = n;
    value.value = v;
    kind.onchange();
    $("ctlDelete").hidden = !pick.value;
  };
  click("controlPrev", () => {
    page--;
    fill();
  });
  click("controlNext", () => {
    page++;
    fill();
  });
  fill();
  for (const id of ["ctlSave", "ctlDelete"])
    click(id, () => {
      if (model !== song) return notice("曲を開き直してください");
      const item = rows[pick.value];
      if (
        id === "ctlSave" &&
        [time, ch, param, value].some(
          (f) => !f.disabled && (!f.value || !f.checkValidity()),
        ) || id === "ctlSave" && !Number.isInteger(read(time.value))
      )
        return notice("値の範囲を確認してください");
      const text =
        id === "ctlDelete"
          ? ""
          : midiEventText([
              read(time.value),
              +ch.value - 1,
              kind.selectedIndex,
              param.disabled ? 0 : +param.value,
              +value.value,
            ]);
      if (
        edit((lines) => {
          if (item) patch(lines, item.row, text);
          else if (text) lines.push(text);
          if (song.controlRow == null) lines.push("midi_controls");
        })
      ) {
        soundPanel();
        $("midiEvents").open = true;
      }
    });
}
