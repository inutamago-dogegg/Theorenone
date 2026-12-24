function panel(title, body) {
  const d = $("studio");
  d.innerHTML =
    '<button style="float:right" onclick="this.closest(\'dialog\').close()">閉じる</button><h2>' +
    title +
    "</h2>" +
    body +
    '<p id="notice"></p>';
  if (!d.open) d.showModal();
}
function notice(s) {
  if ($("notice")) $("notice").textContent = s;
  msg(s);
}
async function plugin(data) {
  let res = await fetch("/plugin", {
    method: "POST",
    body: JSON.stringify(data),
  });
  if (!res.ok) throw Error(await res.text());
  return res.json();
}
function wavBytes(frames) {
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
  v.setUint32(24, 44100, true);
  v.setUint32(28, 176400, true);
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
  return ["region", r.id, r.start, r.offset, r.length].join(" ");
}
function soundPanel() {
  panel(
    "音源・素材　/　" + tr.name,
    `
 <h3>VST3 楽器</h3><select id="plugins"></select> <button id="probe">読込</button> <button id="editorVst">音色を編集</button> <button id="freeze">トラックをレンダー</button> <button id="unfreeze">内蔵音源に戻す</button>
 <p id="vstStatus"></p><small>レンダー中は保存した音声を再生します。音符やテンポの変更後は再レンダーしてください。</small>
 <hr><h3>オーディオ素材</h3><input id="audioFile" type="file" accept="audio/*"><button id="insertAudio">現在位置へ配置</button>
 <p>開始位置は tick、素材内の開始と長さは 44.1 kHz のサンプル数です。</p>
 <div id="regions"></div>`,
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
      (tr.vst.freeze === "-" ? "　未レンダー" : "　保存音声を使用中")
    : "内蔵音源";
  $("unfreeze").disabled = !tr.vst;
  function detach(lines) {
    if (target.vst) {
      patch(lines, target.vst.row, "");
      for (let r of target.regions ?? [])
        if (r.id === target.vst.freeze) patch(lines, r.row, "");
    }
  }
  click("unfreeze", () => {
    edit(detach);
    soundPanel();
  });
  let select = $("plugins");
  plugin({ action: "list" })
    .then(({ result }) => {
      for (let name of result)
        select.add(new Option(name, name, false, name === target.vst?.plugin));
    })
    .catch((e) => notice(e.message));
  for (let [id, action] of Object.entries({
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
        let notes = model.plan.notes
          .filter((n) => n.track === index)
          .map((n) => [
            tm.seconds(n.start),
            tm.seconds(n.start + n.len),
            n.pitch,
            n.vel,
          ]);
        if (action === "render" && !notes.length)
          throw Error("音符とミュート・ソロを確認してください");
        let duration = target.places.reduce(
          (end, p) => Math.max(end, tm.seconds(p.stop)),
          0,
        );
        duration = notes.reduce((d, n) => Math.max(d, n[1]), duration) + 1;
        notice("VST3 を処理中…");
        let { id: key, result } = await plugin({
          plugin: name,
          action,
          state: name === target.vst?.plugin ? target.vst.state : "",
          duration,
          notes,
        });
        current();
        if (!result.instrument) throw Error("楽器プラグインを選んでください");
        let frozen = action === "render";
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
          lines.splice(target.end, 0, ...text);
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
  click("insertAudio", async () => {
    try {
      current();
      let f = $("audioFile").files[0];
      if (!f) return;
      let at = Math.floor(tick);
      notice("素材を変換中…");
      let buf = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(
        await f.arrayBuffer(),
      );
      if (buf.duration > 900) throw Error("素材は15分以内にしてください");
      let key = await storeAudio(buf);
      current();
      edit((l) =>
        l.splice(tr.end, 0, "  region " + key + " " + at + " 0 " + buf.length),
      );
      soundPanel();
      notice(f.name + " を配置しました");
    } catch (e) {
      notice(e.message);
    }
  });
  for (let r of tr.regions ?? []) {
    let div = document.createElement("p");
    div.textContent = r.id.slice(0, 8) + "　";
    let controls = ["start", "offset", "length"].map((k) => {
      let input = document.createElement("input");
      input.type = "number";
      input.value = r[k];
      input.title = k;
      input.style.width = "125px";
      div.append(input);
      return input;
    });
    for (let title of ["反映", "削除"]) {
      let btn = document.createElement("button");
      btn.textContent = title;
      btn.onclick = () => {
        replace(
          r.row,
          title === "削除"
            ? ""
            : regionText({
                ...r,
                start: controls[0].value,
                offset: controls[1].value,
                length: controls[2].value,
              }),
        );
        soundPanel();
      };
      btn.disabled = tr.vst?.freeze === r.id;
      div.append(btn);
    }
    $("regions").append(div);
  }
}
function renderPanel() {
  let plan = model.plan,
    tm = timeline(plan);
  let frame = (t) => Math.floor(tm.seconds(t) * 44100 + 1e-6);
  panel(
    "区間・ステム書き出し",
    `
 <p>ステレオ 44.1 kHz / 16 bit　終端サンプルは含みません。</p>
 <button id="whole">曲全体</button> <button id="before">イントロ</button> <button id="during">選択クリップの区間</button>
 <p>開始 <input style="width:130px" type="number" id="fromFrame"> 終端 <input style="width:130px" type="number" id="toFrame"></p>
 <select id="stem"><option value="-1">全体</option><option value="-2">各トラックを個別に</option></select>
 <button id="bounce" class="hot">WAV ↓</button> <button id="markers">マーカー JSON ↓</button>`,
  );
  model.tracks.forEach((t, i) => $("stem").add(new Option(t.name, i)));
  let range = (a, b) => {
    $("fromFrame").value = frame(a);
    $("toFrame").value = frame(b);
  };
  click("whole", () => range(0, plan.end));
  click("before", () => range(0, p.start));
  click("during", () => range(p.start, p.stop));
  range(p.start, p.stop);
  const bounds = () => [+$("fromFrame").value, +$("toFrame").value];
  click("markers", () => {
    let [start, end] = bounds();
    download(
      JSON.stringify(
        {
          sampleRate: 44100,
          start,
          end,
          tempos: plan.tempos,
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
  click("bounce", async () => {
    try {
      let [a, b] = bounds();
      if (!(
        Number.isInteger(a) &&
        Number.isInteger(b) &&
        a >= 0 &&
        b > a &&
        b <= frame(plan.end)
      ))
        throw Error("サンプル範囲を確認してください");
      let id = +$("stem").value;
      for (let i of id === -2 ? model.tracks.map((_, i) => i) : [id]) {
        notice("書き出し中…");
        let pick = (n) => i === -1 || n.track === i;
        let wav = await request("wav", {
          ...plan,
          notes: plan.notes.filter(pick),
          regions: plan.regions.filter(pick),
        });
        let cut = wavBytes(b - a);
        new Uint8Array(cut, 44).set(
          new Uint8Array(wav, 44 + a * 4, (b - a) * 4),
        );
        download(
          cut,
          "-" +
            (i === -1 ? "mix" : model.tracks[i].name) +
            "-" +
            a +
            "-" +
            b +
            ".wav",
        );
      }
      notice(b - a + " サンプルを書き出しました");
    } catch (e) {
      notice(e.message);
    }
  });
}
function harmonyPanel() {
  panel(
    "和声　/　" + tr.name,
    `
 <p>調 <select id="tonic"></select>　共有進行 <select id="groups"><option value="">新規</option></select>
 名称 <input id="gName" size="12">　配置 <select id="voicing"></select></p>
 <textarea id="chords" style="height:100px" placeholder="コード名またはローマ数字を入力。小節は | で区切ります。"></textarea>
 <div id="chordPreview"></div>
 <p>この進行を参照するトラックに反映します。手入力した音符は固定されます。</p>
 <button id="follow" class="hot">共有して追従</button> <button id="duplicate">別名で複製して追従</button> <button id="detach">追従解除</button>`,
  );
  for (let name of [...names, "Db", "Eb", "Gb", "Ab", "Bb"])
    $("tonic").add(new Option(name, name, false, name === model.key));
  for (let name of ["close", "open", "root", "inversion", "drop2", "drop3"])
    $("voicing").add(new Option(name, name, false, name === tr.voicing));
  for (let g of model.progressions)
    $("groups").add(new Option(g.name, g.name, false, g.name === tr.follow));
  function previewChords() {
    try {
      const list = progression(
        $("chords").value,
        $("tonic").value,
        $("voicing").value,
        model.bar,
      );
      $("chordPreview").textContent = list
        .map((x) => x.symbol + " 〔" + x.pitches.map(label).join(" ") + "〕")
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
    previewChords();
  }
  $("groups").onchange = change;
  change();
  for (let id of ["tonic", "voicing", "chords"]) $(id).oninput = previewChords;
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
    if (model.keyRow !== null)
      changes.push([model.keyRow, 1, "key " + $("tonic").value]);
    else changes.push([0, 0, "key " + $("tonic").value]);
    if (g && !copy) {
      if (text !== g.text.trim())
        changes.push([g.row + 1, g.end - g.row - 1, "  " + text]);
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
      let row = tr[key + "Row"];
      changes.push([row ?? tr.end, row == null ? 0 : 1, "  " + key + " " + v]);
    }
    if (
      edit((lines) => {
        for (let op of changes.sort((a, b) => b[0] - a[0])) lines.splice(...op);
      })
    )
      $("studio").close();
    else notice($("status").textContent);
  }
  click("follow", () => write(false));
  click("duplicate", () => write(true));
  $("detach").disabled = !tr.follow;
  click("detach", () => {
    replace(tr.followRow, "");
    $("studio").close();
  });
}
