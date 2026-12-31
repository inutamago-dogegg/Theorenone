const names = "C C# D D# E F F# G G# A A# B".split(" ");
const label = (p) => names[p % 12] + (Math.floor(p / 12) - 1);
const trackText = (name, instrument = "Piano") =>
  "track " +
  name +
  ' {\n  instrument "' + instrument + '"\n  mix 80 0 0 0\n  clip part1 {\n    bars 4\n  }\n  at bar 1 use part1\n}';
const blank = "tempo 120\nmeter 4/4\n" + trackText("Track_01");
const lanes = ["level", "room_send", "echo_send", "saturation", "cutoff", "pan"];
// Order is shared with playback. GM 0–127, then percussion kits.
const kitPrograms = [0, 8, 16, 24, 25, 32, 40, 48];
const recordedVoices = [
  ["Piano", "ピアノ", "ピアノ・鍵盤"],
  ["Bright Piano", "ブライトピアノ", "ピアノ・鍵盤"],
  ["Electric Grand", "エレクトリックグランドピアノ", "ピアノ・鍵盤"],
  ["Honky Tonk", "ホンキートンクピアノ", "ピアノ・鍵盤"],
  ["Electric Piano 1", "エレピ1", "ピアノ・鍵盤"],
  ["Electric Piano 2", "エレピ2", "ピアノ・鍵盤"],
  ["Harpsichord", "ハープシコード", "ピアノ・鍵盤"],
  ["Clavinet", "クラビネット", "ピアノ・鍵盤"],
  ["Celesta", "チェレスタ", "ベル・マレット"],
  ["Glockenspiel", "グロッケン", "ベル・マレット"],
  ["Music Box", "オルゴール", "ベル・マレット"],
  ["Vibraphone", "ビブラフォン", "ベル・マレット"],
  ["Marimba", "マリンバ", "ベル・マレット"],
  ["Xylophone", "シロフォン", "ベル・マレット"],
  ["Tubular Bells", "チューブラーベル", "ベル・マレット"],
  ["Dulcimer", "ダルシマー", "ベル・マレット"],
  ["Drawbar Organ", "ドローバーオルガン", "オルガン"],
  ["Percussive Organ", "パーカッシブオルガン", "オルガン"],
  ["Rock Organ", "ロックオルガン", "オルガン"],
  ["Church Organ", "パイプオルガン", "オルガン"],
  ["Reed Organ", "リードオルガン", "オルガン"],
  ["Accordion", "アコーディオン", "オルガン"],
  ["Harmonica", "ハーモニカ", "オルガン"],
  ["Tango Accordion", "タンゴアコーディオン", "オルガン"],
  ["Nylon Guitar", "ナイロン弦ギター", "ギター"],
  ["Steel Guitar", "スチール弦ギター", "ギター"],
  ["Jazz Guitar", "ジャズギター", "ギター"],
  ["Clean Guitar", "クリーンギター", "ギター"],
  ["Muted Guitar", "ミュートギター", "ギター"],
  ["Overdrive Guitar", "オーバードライブギター", "ギター"],
  ["Distortion Guitar", "ディストーションギター", "ギター"],
  ["Guitar Harmonics", "ギターハーモニクス", "ギター"],
  ["Acoustic Bass", "アコースティックベース", "ベース"],
  ["Finger Bass", "指弾きベース", "ベース"],
  ["Pick Bass", "ピック弾きベース", "ベース"],
  ["Fretless Bass", "フレットレスベース", "ベース"],
  ["Slap Bass 1", "スラップベース1", "ベース"],
  ["Slap Bass 2", "スラップベース2", "ベース"],
  ["Synth Bass 1", "シンセベース1", "ベース"],
  ["Synth Bass 2", "シンセベース2", "ベース"],
  ["Violin", "バイオリン", "弦"],
  ["Viola", "ビオラ", "弦"],
  ["Cello", "チェロ", "弦"],
  ["Contrabass", "コントラバス", "弦"],
  ["Tremolo Strings", "トレモロストリングス", "弦"],
  ["Pizzicato Strings", "ピチカートストリングス", "弦"],
  ["Harp", "ハープ", "弦"],
  ["Timpani", "ティンパニ", "打楽器"],
  ["String Ensemble 1", "ストリングス1", "弦"],
  ["String Ensemble 2", "ストリングス2", "弦"],
  ["Synth Strings 1", "シンセストリングス1", "弦"],
  ["Synth Strings 2", "シンセストリングス2", "弦"],
  ["Choir Aahs", "コーラス アー", "合唱"],
  ["Voice Oohs", "コーラス ウー", "合唱"],
  ["Synth Voice", "シンセボイス", "合唱"],
  ["Orchestra Hit", "オーケストラヒット", "効果音"],
  ["Trumpet", "トランペット", "金管"],
  ["Trombone", "トロンボーン", "金管"],
  ["Tuba", "チューバ", "金管"],
  ["Muted Trumpet", "ミュートトランペット", "金管"],
  ["French Horn", "フレンチホルン", "金管"],
  ["Brass Section", "ブラスセクション", "金管"],
  ["Synth Brass 1", "シンセブラス1", "金管"],
  ["Synth Brass 2", "シンセブラス2", "金管"],
  ["Soprano Sax", "ソプラノサックス", "木管"],
  ["Alto Sax", "アルトサックス", "木管"],
  ["Tenor Sax", "テナーサックス", "木管"],
  ["Baritone Sax", "バリトンサックス", "木管"],
  ["Oboe", "オーボエ", "木管"],
  ["English Horn", "イングリッシュホルン", "木管"],
  ["Bassoon", "ファゴット", "木管"],
  ["Clarinet", "クラリネット", "木管"],
  ["Piccolo", "ピッコロ", "木管"],
  ["Solo Flute", "フルート", "木管"],
  ["Recorder", "リコーダー", "木管"],
  ["Pan Flute", "パンフルート", "木管"],
  ["Blown Bottle", "ボトルブロー", "木管"],
  ["Solo Shakuhachi", "尺八", "木管"],
  ["Whistle", "口笛", "木管"],
  ["Ocarina", "オカリナ", "木管"],
  ["Square Lead", "矩形波リード", "シンセのリード"],
  ["Saw Lead", "ノコギリ波リード", "シンセのリード"],
  ["Calliope Lead", "カリオペリード", "シンセのリード"],
  ["Chiff Lead", "チフリード", "シンセのリード"],
  ["Charang Lead", "チャランリード", "シンセのリード"],
  ["Voice Lead", "ボイスリード", "シンセのリード"],
  ["Fifths Lead", "フィフスリード", "シンセのリード"],
  ["Bass and Lead", "ベース＆リード", "シンセのリード"],
  ["New Age Pad", "ファンタジア", "パッド"],
  ["Warm Pad", "ウォームパッド", "パッド"],
  ["Polysynth Pad", "ポリシンセパッド", "パッド"],
  ["Choir Pad", "クワイアパッド", "パッド"],
  ["Bowed Pad", "ボウドパッド", "パッド"],
  ["Metallic Pad", "メタリックパッド", "パッド"],
  ["Halo Pad", "ハローパッド", "パッド"],
  ["Sweep Pad", "スイープパッド", "パッド"],
  ["Rain", "雨", "効果音"],
  ["Soundtrack", "サウンドトラック", "効果音"],
  ["Crystal", "クリスタル", "効果音"],
  ["Atmosphere", "アトモスフィア", "効果音"],
  ["Brightness", "ブライトネス", "効果音"],
  ["Goblins", "ゴブリン", "効果音"],
  ["Echoes", "エコー", "効果音"],
  ["Sci-Fi", "SF", "効果音"],
  ["Sitar", "シタール", "民族楽器"],
  ["Banjo", "バンジョー", "民族楽器"],
  ["Shamisen", "三味線", "民族楽器"],
  ["Solo Koto", "琴", "民族楽器"],
  ["Kalimba", "カリンバ", "民族楽器"],
  ["Bagpipe", "バグパイプ", "民族楽器"],
  ["Fiddle", "フィドル", "民族楽器"],
  ["Shanai", "シャナイ", "民族楽器"],
  ["Tinkle Bell", "ティンクルベル", "打楽器"],
  ["Agogo", "アゴゴ", "打楽器"],
  ["Steel Drums", "スチールドラム", "打楽器"],
  ["Woodblock", "ウッドブロック", "打楽器"],
  ["Taiko Drum", "和太鼓", "打楽器"],
  ["Melodic Tom", "メロディックタム", "打楽器"],
  ["Synth Drum", "シンセドラム", "打楽器"],
  ["Reverse Cymbal", "リバースシンバル", "打楽器"],
  ["Fret Noise", "フレットノイズ", "効果音"],
  ["Breath Noise", "ブレスノイズ", "効果音"],
  ["Seashore", "波の音", "効果音"],
  ["Bird Tweet", "鳥のさえずり", "効果音"],
  ["Telephone Ring", "電話のベル", "効果音"],
  ["Helicopter", "ヘリコプター", "効果音"],
  ["Applause", "拍手", "効果音"],
  ["Gunshot", "銃声", "効果音"],
  ["Drum Kit", "ドラムキット", "ドラム"],
  ["Room Kit", "ルームキット", "ドラム"],
  ["Power Kit", "パワーキット", "ドラム"],
  ["Electronic Kit", "エレクトロニックキット", "ドラム"],
  ["808 Kit", "808キット", "ドラム"],
  ["Jazz Kit", "ジャズキット", "ドラム"],
  ["Brush Kit", "ブラシキット", "ドラム"],
  ["Orchestra Kit", "オーケストラキット", "ドラム"],
].map(([name, label, group], i) => ({voice:13+i, name, label, group}));
const voices = [
  "Keys",
  "Sine",
  "Pad",
  "Bass",
  "Strings",
  "Brass",
  "Flute",
  "Guitar",
  "Bell",
  "Koto",
  "Shakuhachi",
  "Taiko",
  "Drums",
  ...recordedVoices.map(v => v.name),
];
// 内蔵の音は、録音した楽器と名前が重ならないようにする。
const synthLabels = ["シンセの鍵盤","サイン波","シンセのパッド","シンセのベース","シンセのストリングス","シンセのブラス","シンセのフルート",
  "シンセのギター","シンセのベル","シンセの琴","シンセの尺八","シンセの太鼓","ドラム"];
const voiceLabel = voice => recordedVoices[voice - 13]?.label ?? synthLabels[voice];
const drumVoice = voice => voice === 12 || (voice >= 141 && voice <= 148);
function gmVoice(program, channel) {
  return channel === 9 ? 141 + Math.max(0, kitPrograms.indexOf(program)) : 13 + program;
}
const oldBlank = blank.replace('"Piano"', '"Keys"');
// Only the editor owns a cache. Keep private copies of flat, literal data:
// callers can change lines, places and playback notes after parse returns.
function literalClipCopy(clip, shift = 0) {
  return { ...clip, row:clip.row+shift, size:clip.size+shift, end:clip.end+shift,
    sequences: {}, notes: clip.notes.map(n => ({ ...n, row:n.row+shift })) };
}

function parse(source) {
  const cache = arguments[1];
  let lines = source.split("\n"),
    tracks = [],
    globalClips = new Map(),
    holdBlock = null,
    buses = new Map(),
    t,
    c,
    bpm = 120,
    beats = 4,
    hasTempo = false,
    songVolume,
    beatUnit = "1/4",
    displayBpm = 120,
    initialUs = null,
    hasMeter = false,
    denominator = 4,
    tempos = [],
    meters = [],
    meterRows = [],
    original = "",
    tuning = 440,
    tuningRow = null,
    midiMix = false,
    midiLevels = [],
    controlRow = null,
    controllerRows = [],
    key = "C",
    keyRow = null,
    progressions = [],
    group = null,
    patterns = [],
    pattern = null,
    arrangement = { sections: [], markers: [], regions: [], bars: 0 },
    inArrangement = false,
    row = 0,
    block = false;
  const previous = cache?.last;
  const next = cache && source.length <= 8000000 && lines.length <= 120000
    ? { lines: lines.slice(), tracks: new Map(), clips: new Map(), placed: new Map() }
    : null;
  // Map keys follow the current text. Frozen values keep their original rows.
  const delta = next && previous ? lines.length - previous.lines.length : 0;
  let suffix = lines.length;
  if (delta) while (suffix > Math.max(0, delta) &&
      lines[suffix-1] === previous.lines[suffix-1-delta]) suffix--;
  const priorRow = r => r >= suffix ? r-delta : r;
  function unchanged(item) {
    if (!next) return false;
    if (row >= suffix) return true;
    const end = row + (item.end - item.row);
    if (end >= lines.length) return false;
    for (let i = row; i <= end; i++)
      if (previous.lines[i] !== lines[i]) return false;
    return true;
  }
  // Admit only known flat fields. Metadata, points, articulations and feel
  // controls need the full reader and its nested row references.
  function known(value, fields) {
    for (const key in value) if (!fields.includes(key)) return false;
    return true;
  }
  const noteFields = ["row","spelling","writtenPitch","cents","pitch","len","start","vel","played","offsetMs"];
  const soundFields = [...noteFields,"track","voice","gain","pan","frozen"];
  function rememberTrack(track) {
    if (!known(track, ["row","end","name","voice","instrument","mix","gain","pan","mute","solo","clips","places"]) ||
        !track.places.every(p => known(p, ["row","name","bar","implicit"]))) return;
    // Shared clips, generated material and nested controls need the full reader.
    if (track.clips.some(x => x.row <= track.row || !next.clips.has(x.row))) return;
    for (let i = track.row; i <= track.end; i++) {
      const clip = next.clips.get(i);
      if (clip) i = clip.end;
      else if (!/^(?:track [\wぁ-龥ー-]+ \{|instrument "[\w -]+"|mix [\d -]+|(?:at )?bar \d+ use [\wぁ-龥ー-]+|\})$/.test(lines[i].trim())) return;
    }
    next.tracks.set(track.row, {
      ...track, clips: track.clips.map(x => next.clips.get(x.row)),
      places: track.places.map(p => ({ ...p })), denominator,
    });
  }
  function check(ok, msg = "記法を確認してください", diagnosticRow = row) {
    if (!ok) throw Error(diagnosticRow + 1 + " 行目　" + msg);
  }
  function num(s, min, max) {
    let n = Number(s);
    if (!Number.isInteger(n) || n < min || n > max)
      check(false, min + "〜" + max + " の整数を指定してください");
    return n;
  }
  function addPoint(t, a) {
    let tick = num(a[1], 0, 20000000);
    check(
      (t.lastPoint?.[a[0]] ?? -1) < tick,
      "制御点は時刻順に指定してください",
    );
    (t.lastPoint ??= {})[a[0]] = tick;
    (t.automation ??= []).push({
      row,
      tick,
      lane: lanes.indexOf(a[0]),
      value:
        a[0] === "cutoff"
          ? num(a[2], 20, 22000)
          : num(a[2], a[0] === "pan" ? -100 : 0, a[0] === "level" ? 200 : 100) / 100,
      curve: num(a[3], 0, 7),
    });
  }
  function addFx(t, a) {
    if (a[0] === "processor" && a.length === 4) {
      check(
        ["limiter", "gain"].includes(a[1]) && (t.inserts?.length ?? 0) < 16,
      );
      (t.inserts ??= []).push({
        native: true,
        plugin: a[1],
        state: num(a[2], -48, a[1] === "gain" ? 18 : 0),
        bypass: !!num(a[3], 0, 1),
        row,
      });
    } else if (a[0] === "insert" && [4, 9].includes(a.length)) {
      const plugin = decodeURIComponent(a[1]);
      check(
        plugin.toLowerCase().endsWith(".vst3") &&
          plugin.length <= 256 &&
          /^[a-f0-9]{32}$/.test(a[2]) &&
          (t.inserts?.length ?? 0) < 16,
      );
      (t.inserts ??= []).push({
        plugin,
        ...(a.length === 9
          ? {
              io: {
                source: a[4],
                tap: a[5],
                level: num(a[6], 0, 200),
                input: num(a[7], 0, 63),
                output: num(a[8], 0, 63),
              },
            }
          : {}),
        state: a[2],
        bypass: !!num(a[3], 0, 1),
        row,
      });
    } else check(false);
  }
  const outputFx = {};

  const macros = new Map(),
    modulators = new Map();
  let modulation;
  const routesByName = [
    "channel.gain",
    "reverb.mix",
    "delay.mix",
    "drive.mix",
    "filter.cutoff",
  ];
  const articulationMaps = new Map(),
    dynamics = {};
  let writingMap, definition;
  const pluginDefs = new Map(),
    soundDefs = new Map();
  function readDefinition(line) {
    const head = /^(plugin|instrument) ([\wぁ-龥ー-]+) \{$/.exec(line);
    if (!definition) {
      if (!head) return false;
      definition = { kind: head[1], name: head[2], row, defaults: [] };
      return true;
    }
    const d = definition;
    if (d.inParameters) {
      if (line === "}") d.inParameters = false;
      else {
        const point = /^(\S+) (\d+(?:\.\d+)?)$/.exec(line);
        check(
          point &&
            Number(point[2]) <= 1 &&
            !d.defaults.some((x) => x.param === point[1]),
          "公開パラメータは0〜1で一度だけ指定してください",
        );
        d.defaults.push({
          param: point[1],
          value: Number(point[2]),
          tick: 0,
          row,
        });
      }
    } else if (line === "}") {
      const table = d.kind === "plugin" ? pluginDefs : soundDefs;
      check(!table.has(d.name), "音源定義名が重複しています");
      check(
        d.kind === "plugin" ? d.format && d.file : d.pluginRef && d.state,
        "音源定義に必要な項目がありません",
      );
      table.set(d.name, d);
      definition = null;
    } else if (d.kind === "plugin") {
      if (line === "format vst3" && !d.format) d.format = "vst3";
      else {
        const file = /^name "([^"\\/:]+)"$/.exec(line);
        check(file && !d.file, "VST3の製品名を指定してください");
        d.file = file[1] + (/\.vst3$/i.test(file[1]) ? "" : ".vst3");
      }
    } else {
      const ref = /^plugin (\S+)$/.exec(line),
        state = /^state "([0-9a-f]{32})"$/.exec(line);
      if (ref && !d.pluginRef) d.pluginRef = ref[1];
      else if (state && !d.state) {
        d.state = state[1];
        d.stateRow = row;
      } else if (line === "parameters {") d.inParameters = true;
      else
        check(false, "音色にはplugin、stateの素材ID、parametersを指定できます");
    }
    return true;
  }
  function readControl(line) {
    if (!modulation) {
      const start = /^(macro|modulator) (\w+) \{$/.exec(line);
      if (!start) return false;
      const [, kind, name] = start;
      const table = kind === "macro" ? macros : modulators;
      check(!table.has(name), "同名の定義があります");
      modulation = {
        name,
        kind,
        row,
        maps: [],
        steps: [],
        depth: 1,
        seed: 0,
        wave: "sine",
      };
      table.set(name, modulation);
      return true;
    }
    const d = modulation;
    if (line === "}") {
      check(
        d.kind === "macro" ? d.maps.length > 0 : d.period > 0,
        "範囲または周期を確認してください",
      );
      d.end = row;
      modulation = null;
      return true;
    }
    if (d.kind === "macro") {
      if (line === "range 0..1") return true;
      const m =
        /^map ([\w.]+) (-?\d+(?:\.\d+)?)(Hz|%|dB)\.\.(-?\d+(?:\.\d+)?)(Hz|%|dB)$/.exec(
          line,
        );
      check(m && m[3] === m[5], "マクロの単位を確認してください");
      const lane = routesByName.indexOf(m[1]);
      check(
        lane >= 0 && m[3] === (lane === 4 ? "Hz" : lane === 0 ? "dB" : "%"),
        "マクロの対象または単位が違います",
      );
      const min = lane === 4 ? 20 : lane === 0 ? -120 : 0,
        max = lane === 4 ? 22000 : lane === 0 ? 6 : 100;
      check(
        [+m[2], +m[4]].every((v) => v >= min && v <= max),
        "マクロが範囲外です",
      );
      d.maps.push({ lane, from: +m[2], to: +m[4] });
      return true;
    }
    let m;
    if ((m = /^waveform (sine|triangle|square|saw|random)$/.exec(line)))
      d.wave = m[1];
    else if ((m = /^period (\d+\/\d+|\d+bars?)$/.exec(line)))
      d.period = m[1].includes("/")
        ? fraction(m[1])
        : (parseInt(m[1]) * beats * 3840) / denominator;
    else if ((m = /^depth (\d+)%$/.exec(line)))
      d.depth = num(m[1], 0, 100) / 100;
    else if ((m = /^seed (\d+)$/.exec(line))) d.seed = num(m[1], 0, 4294967295);
    else if ((m = /^(steps|draw) \[([\d ]+)\]$/.exec(line))) {
      d.wave = m[1];
      d.steps = m[2]
        .trim()
        .split(/\s+/)
        .map((v) => num(v, 0, 100) / 100);
      check(d.steps.length <= 256);
    } else check(false, "周期変調の定義を確認してください");
    return true;
  }
  const functions = scoreFunctions(check);
  for (; row < lines.length; row++) {
    let raw = lines[row],
      i = 0,
      str = "";
    if (!block && t && !c && /^\s*\/\/ @track-meta /.test(raw)) {
      check(t.metaRow == null, "メタデータの重複です");
      let meta;
      try {
        meta = JSON.parse(raw.trim().slice(15));
      } catch {
        check(false, "トラック情報を確認してください");
      }
      check(
        meta &&
          typeof meta === "object" &&
          !Array.isArray(meta) &&
          Object.entries(meta).every(
            ([key, v]) =>
              ["display_name", "color", "role", "memo"].includes(key) &&
              typeof v === "string" &&
              v.length <= 4096,
          ),
      );
      check(
        !meta.color || /^#[0-9a-f]{6}$/i.test(meta.color),
        "色を確認してください",
      );
      t.meta = meta;
      t.metaRow = row;
      continue;
    }
    if (!block && !raw.includes("//") && !raw.includes("/*")) str = raw;
    else while (i < raw.length) {
      if (block) {
        let j = raw.indexOf("*/", i);
        if (j < 0) break;
        block = false;
        i = j + 2;
      } else if (raw[i] === '"') {
        str += raw[i++];
        while (i < raw.length) {
          const ch = raw[i++];
          str += ch;
          if (ch === '"') break;
          if (ch === "\\" && i < raw.length) str += raw[i++];
        }
      } else if (raw.startsWith("//", i)) break;
      else if (raw.startsWith("/*", i)) {
        block = true;
        i += 2;
      } else str += raw[i++];
    }
    let line = str.trim();
    if (!line) continue;
    if (
      line === "language 1.0" &&
      !t &&
      !c &&
      !pattern &&
      !inArrangement &&
      !group
    )
      continue;
    if (!c && !pattern && !inArrangement && !group && !holdBlock) {
      if (!t && !writingMap && readDefinition(line)) continue;
      if (writingMap) {
        if (line === "}") writingMap = null;
        else {
          const item = /^(\S+) keyswitch (\S+)$/.exec(line);
          check(
            item && !writingMap.has(item[1]),
            "奏法名と keyswitch の指定を確認してください",
          );
          writingMap.set(item[1], absolutePitch(item[2]));
        }
        continue;
      }
      const map = /^articulation_map (\S+) \{$/.exec(line);
      if (!t && map) {
        check(!articulationMaps.has(map[1]), "奏法マップ名の重複");
        articulationMaps.set(map[1], (writingMap = new Map()));
        continue;
      }
      const command = /^(articulation_map|articulation) (\S+)$/.exec(line);
      if (t && command) {
        const k = command[1];
        check(!t[k], "奏法設定の重複");
        t[k] = command[2];
        t[k + "Row"] = row;
        continue;
      }
      if (line.startsWith("dynamics ")) {
        check(
          t ? !t.clips.length : !tracks.length && !globalClips.size,
          "強弱はクリップとトラックの定義前に指定してください",
        );
        const d = t ? (t.dynamics ??= {}) : dynamics;
        for (const field of line.slice(9).trim().split(/\s+/)) {
          const pair = /^(pp|p|mp|mf|f|ff)=(\d+)$/.exec(field);
          check(
            pair && !Object.hasOwn(d, pair[1]),
            "強弱指定を確認してください",
          );
          d[pair[1]] = num(pair[2], 1, 127);
        }
        continue;
      }
    }
    if (!t && !c && !pattern && !inArrangement && !group && readControl(line))
      continue;
    if (holdBlock) {
      if (line === "}") {
        holdBlock.blockEnd = row;
        holdBlock = null;
      } else {
        const h = /^override at (\d+):(\d+) \{ hold (\d+\/\d+\.?) \}$/.exec(
          line,
        );
        check(h, "override at 小節:拍 { hold 音価 } を確認してください");
        const at = (num(h[1], 1, 1024) - 1) * beats + num(h[2], 1, beats) - 1;
        const len = fraction(h[3]);
        check(Number.isInteger(len) && len > 0);
        (holdBlock.holds ??= []).push({ at: (at * 3840) / denominator, len });
      }
      continue;
    }
    if (!t && !c && !group && !pattern && !inArrangement) {
      const head = /^clip ([\wぁ-龥ー-]+) \{$/.exec(line);
      if (head) {
        check(!globalClips.has(head[1]), "共有クリップ名が重複しています");
        c = {
          name: head[1],
          row,
          notes: [],
          sequences: {},
          beat: 3840 / denominator,
          shared: true,
        };
        globalClips.set(c.name, c);
        continue;
      }
      const inline = /^chords (\w+) \{ (.+) \}$/.exec(line);
      if (inline) {
        check(!progressions.some((x) => x.name === inline[1]));
        progressions.push({
          name: inline[1],
          row,
          end: row,
          inline: true,
          text: inline[2],
        });
        continue;
      }
    }
    if (
      !t &&
      !c &&
      !group &&
      !pattern &&
      !inArrangement &&
      functions.consume(line, row)
    )
      continue;
    let a = c && line.startsWith("at ") ? ["at"] : line.split(/\s+/),
      m;
    if (pattern) {
      if (line === "}") {
        pattern.end = row;
        pattern = null;
      } else patternLine(pattern, line, row, check);
      continue;
    }
    if (
      !group &&
      !inArrangement &&
      !t &&
      (m = /^pattern (\w+) \{$/.exec(line))
    ) {
      check(!patterns.some((x) => x.name === m[1]));
      pattern = { row, name: m[1], lanes: {} };
      patterns.push(pattern);
      continue;
    }
    if (inArrangement) {
      if (line === "}") {
        if (arrangement.current) arrangement.current = null;
        else {
          arrangement.end = row;
          inArrangement = false;
        }
      } else arrangementLine(arrangement, line, row, check);
      continue;
    }
    if (!group && !t && /^bars_name\b/.test(line)) {
      readBarName(arrangement,line,row,check);
      continue;
    }
    if (!group && !t && line === "arrangement {") {
      check(arrangement.row == null);
      arrangement.row = row;
      inArrangement = true;
      continue;
    }
    if (group) {
      if (line === "}") {
        group.end = row;
        group = null;
      } else group.text += " " + line;
      continue;
    }
    if (!t && (m = /^chords (\w+) \{$/.exec(line))) {
      check(!progressions.some((x) => x.name === m[1]));
      group = { name: m[1], row, text: "" };
      progressions.push(group);
      continue;
    }
    if (!t && (m = /^key ([A-G][#b]?)$/.exec(line))) {
      check(keyRow == null);
      key = m[1];
      keyRow = row;
      continue;
    }
    if (t?.overrideBar) {
      if (line === "}") {
        check(t.manual.has(t.overrideBar), "手動ボイシングを指定してください");
        delete t.overrideBar;
      } else {
        const match = /^voicing \[([^\]]+)\]$/.exec(line);
        check(
          match && !t.manual.has(t.overrideBar),
          "手動ボイシングを確認してください",
        );
        t.manual.set(
          t.overrideBar,
          match[1].trim().split(/\s+/).map(absolutePitch),
        );
      }
      continue;
    }
    if (line === "}") {
      if (c) {
        if (c.voiceState) {
          c.extent = Math.max(c.extent ?? 0, c.voiceState.cursor ?? 0);
          c.voiceState = null;
          continue;
        }
        if (c.inNotes) {
          c.inNotes = false;
          continue;
        }
        c.end = row;
        if (!c.bars) {
          c.bars = Math.max(
            1,
            Math.ceil(
              Math.max(
                c.extent ?? 0,
                c.cursor ?? 0,
                ...c.notes.map((n) => n.start + n.len),
              ) /
                ((beats * 3840) / denominator),
            ),
          );
        }
        check(c.bars <= 1024, "長さは1024小節以内です");
        if (next && t && c.size === c.row + 1 && c.end === c.size + c.notes.length + 1 &&
            /^clip [\wぁ-龥ー-]+ \{$/.test(lines[c.row].trim()) &&
            /^bars \d+$/.test(lines[c.size].trim()) && lines[row].trim() === "}" &&
            known(c, ["row","end","size","name","notes","sequences","beat","bars"]) &&
            !Object.keys(c.sequences).length &&
            c.notes.every((n,i) => n.row === c.size + i + 1 && n.spelling && known(n,noteFields) &&
              !lines[n.row].includes("/*")))
          next.clips.set(c.row, literalClipCopy(c));
        c = null;
      } else {
        if (t) {
          for (const p of t.places)
            if (
              globalClips.has(p.name) &&
              !t.clips.some((x) => x.name === p.name)
            )
              t.clips.push(globalClips.get(p.name));
          t.voice ??= 0;
        }
        if (t && t.clips.length === 1 && !t.places.length)
          t.places.push({ bar: 1, name: t.clips[0].name, row, implicit: true });
        if (t && t.mix == null)
          Object.assign(t, { gain: 80, pan: 0, mute: 0, solo: 0 });
        check(
          t && t.clips.length && t.places.length && t.voice != null,
          "トラックの構成を確認してください",
        );
        t.end = row;
        if (next) rememberTrack(t);
        if(lines.slice(t.row,row).some(line=>line.trim()==="// drum grid")) t.drumGrid=true;
        t = null;
      }
    } else if (c) {
      if (lanes.includes(a[0]) && a.length === 4) {
        check(!c.voiceState);
        addPoint(c, a);
      } else if ((m = /^voice (\w+) \{$/.exec(line))) {
        check(!c.voiceState, "声部を入れ子にできません");
        c.voiceState = {
          name: m[1],
          notes: c.notes,
          beat: c.beat,
          unit: c.unit,
          octave: c.octave,
          velocity: c.velocity,
        };
      } else if ((m = /^origin \{ (.+) \}$/.exec(line))) {
        check(!c.origin);
        c.origin = m[1];
        c.originRow = row;
      } else if (line === "notes {") {
        check(!c.inNotes);
        c.inNotes = true;
      } else if (a[0] === "span" && a.length === 2) {
        c.span = num(a[1], 1, 20000000);
        c.spanRow = row;
      } else if (a[0] === "bars" && a.length === 2) {
        check(!c.bars);
        c.bars = num(a[1], 1, 1024);
        c.size = row;
      } else {
        m =
          /^at (\d+)\/3840 ([A-G](?:##|bb|[#b]?))(-?\d):(\d+)\/(\d+)(?:\(vel=(\d+)(?:,([+-]\d+(?:\.\d+)?)c)?(?:,offset=([+-]?\d+)ms)?(?:,played=([+-]?\d+))?\))?$/.exec(
            line,
          );
        if (!m) {
          check(beats, "先に meter を指定してください");
          const part = c.voiceState ?? c;
          let start = part.cursor ?? 0,
            measure = part.measure ?? 0;
          part.key = key;
          part.dynamics = { ...dynamics, ...t?.dynamics };
          sequence(part, line, row, (beats * 3840) / denominator, check);
          c.sequences[row] = {
            start,
            end: part.cursor,
            bars: part.measure - measure,
            measure: part.measure,
            explicit: line.startsWith("at "),
          };
          continue;
        }
        let pitch = (Number(m[3]) + 1) * 12 + pitchClass(m[2]);
        check(pitch >= 0 && pitch < 128, "音域外です");
        let len = (3840 * num(m[4], 1, 20000000)) / num(m[5], 1, 20000000);
        check(
          Number.isInteger(len) && len <= 20000000,
          "960 PPQで表現できない長さです",
        );
        const cents = Number(m[7] ?? 0);
        check(Math.abs(cents) <= 1200, "微調整は±1200セント以内です");
        c.notes.push({
          row,
          spelling: m[2] + m[3],
          writtenPitch: pitch,
          ...(cents ? { cents } : {}),
          pitch,
          len,
          start: num(m[1], 0, 20000000),
          vel: num(m[6] ?? 96, 1, 127),
          ...(Number(m[9]) ? { played: num(m[9], -20000000, 20000000) } : {}),
          offsetMs: num(m[8] ?? 0, -2000, 2000),
        });
      }
    } else if (t) {
      if ((m = /^clip ([\wぁ-龥ー-]+) = (.+)$/.exec(line))) {
        check(
          !t.clips.some((x) => x.name === m[1]),
          "クリップ名が重複しています",
        );
        const result = functions.expand(m[2]);
        check(
          beats && result.duration <= (1024 * beats * 3840) / denominator,
          "拍子と生成クリップの長さを確認してください",
        );
        const notes = result.notes.map((event, i) => ({
          ...event,
          row,
          key: row + "." + i,
        }));
        t.clips.push({
          row,
          end: row,
          name: m[1],
          bars: Math.ceil(result.duration / ((beats * 3840) / denominator)),
          generated: m[2],
          notes,
          sequences: {},
        });
      } else if ((m = /^clip ([\wぁ-龥ー-]+) \{$/.exec(line))) {
        check(
          !t.clips.some((x) => x.name === m[1]),
          "クリップ名が重複しています",
        );
        const saved = previous?.clips.get(priorRow(row));
        if (saved?.beat === 3840 / denominator && unchanged(saved)) {
          const copy = literalClipCopy(saved, row-saved.row);
          t.clips.push(copy);
          next.clips.set(row, copy.row === saved.row ? saved : literalClipCopy(copy));
          row = copy.end;
          continue;
        }
        c = {
          name: m[1],
          row,
          notes: [],
          sequences: {},
          beat: 3840 / denominator,
        };
        t.clips.push(c);
      } else if ((m = /^(?:at )?bar (\d+) use (\S+)(.*)$/.exec(line))) {
        let place = { bar: num(m[1], 1, 10000), name: m[2], row };
        if (m[3].trim() === "{") {
          t.places.push(place);
          holdBlock = place;
          continue;
        }
        for (let token of m[3].trim().split(/\s+/).filter(Boolean)) {
          if (typeof FeelModel !== "undefined" && FeelModel.token(place, token, check)) continue;
          if (/^offset=\d+$/.test(token) && place.offset == null) {
            place.offset = num(token.slice(7), 0, 20000000);
            continue;
          }
          if (
            /^override=(?:\d+:\d+:\d+|extra\d+)=(?:-|\d+:\d+:\d+:\d+(?::-?\d+(?::-?\d+(?:\.\d+)?(?::[+-]?\d+)?)?)?)$/.test(
              token,
            )
          ) {
            (place.overrides ??= []).push(token.slice(9));
            continue;
          }
          if (/^groove=-?\d{1,3}(,-?\d{1,3}){0,95}$/.test(token)) {
            check(!place.groove);
            place.groove = token
              .slice(7)
              .split(",")
              .map((x) => num(x, -120, 120));
            continue;
          }
          const pair =
            /^(blend|transpose|velocity|scale|quantize|invert|reverse|swing|timing|strength|duration|seed)=(-?\d+)$/.exec(
              token,
            );
          check(pair, "配置の設定を確認してください　" + token);
          const [, k, v] = pair;
          check(!Object.hasOwn(place, k), "配置の設定が重複しています");
          const range = {
            transpose: [-127, 127],
            velocity: [1, 400],
            scale: [1, 800],
            quantize: [0, 3840],
            blend: [0, 100],
            swing: [25, 75],
            timing: [0, 500],
            strength: [0, 126],
            duration: [0, 99],
            seed: [0, 4294967295],
            invert: [0, 127],
            reverse: [0, 1],
          }[k];
          place[k] = num(v, ...range);
        }
        check(!!place.borrow === !!place.feelMap, "借りたノリの名前と値を両方指定してください");
        t.places.push(place);
      } else if (
        (m =
          /^at (\w+)(?: ([+-]) (\d+\/\d+))? use (\S+)(?: fill=(loop|stretch|trim|none))?(.*)$/.exec(
            line,
          ))
      ) {
        let offset = m[3]
          ? Math.round(fraction(m[3])) * (m[2] === "-" ? -1 : 1)
          : 0;
        const place = { section: m[1], name: m[4], offset, fill: m[5] ?? "none", row };
        for (const token of m[6].trim().split(/\s+/).filter(Boolean))
          check(typeof FeelModel !== "undefined" && FeelModel.token(place, token, check),
            "クリップの設定を確認してください　" + token);
        check(!!place.borrow === !!place.feelMap, "借りたノリの名前と値を両方指定してください");
        t.places.push(place);
      } else if ((m = /^range (\S+)\.\.(\S+)$/.exec(line))) {
        t.range = [absolutePitch(m[1]), absolutePitch(m[2])];
        t.rangeRow = row;
        check(t.range[0] <= t.range[1], "上下の音域を確認してください");
      } else if ((m = /^override bar (\d+) \{$/.exec(line))) {
        t.manual ??= new Map();
        t.overrideBar = num(m[1], 1, 10000);
        check(!t.manual.has(t.overrideBar));
      } else if (line.startsWith("design ")) {
        const fields = JSON.parse(line.slice(7));
        check(Array.isArray(fields) && fields.length === 8, "楽曲設計の項目数を確認してください");
        const [from, to, ...values] = fields;
        check(Number.isInteger(from) && Number.isInteger(to) &&
          from >= 1 && from <= to && to <= 100000 &&
          values.every(v => typeof v === "string" && !/[\r\n]/.test(v)),
          "楽曲設計の範囲・項目を確認してください");
        t.designs ??= [];
        check(!t.designs.some(d => d.from <= to && from <= d.to),
          "楽曲設計の小節範囲が重複しています");
        t.designs.push({from, to, values, row});
      } else if ((m = /^apply (\w+)$/.exec(line))) {
        check(!t.apply);
        t.apply = m[1];
        t.applyRow = row;
      } else if ((m = /^octave (\d)$/.exec(line))) {
        t.octave = +m[1];
      } else if ((m = /^follow (\w+)$/.exec(line))) {
        check(!t.follow);
        t.follow = m[1];
        t.followRow = row;
      } else if (
        (m = /^voicing (root|close|open|drop2|drop3|inversion)$/.exec(line))
      ) {
        t.voicing = m[1];
        t.voicingRow = row;
      } else if (a[0] === "mix" && a.length === 5) {
        check(!t.mix);
        t.mix = row;
        t.gain = num(a[1], 0, 150);
        t.pan = num(a[2], -100, 100);
        t.mute = num(a[3], 0, 1);
        t.solo = num(a[4], 0, 1);
      } else if (a[0] === "sample" && [12, 19].includes(a.length)) {
        check(/^[a-f0-9]{32}$/.test(a[1]));
        let z = {
          row,
          id: a[1],
          root: num(a[2], 0, 127),
          low: num(a[3], 0, 127),
          high: num(a[4], 0, 127),
          min: num(a[5], 1, 127),
          max: num(a[6], 1, 127),
          offset: num(a[7], 0, 39690000),
          length: num(a[8], 1, 5292000),
          attack: num(a[9], 0, 60000),
          release: num(a[10], 0, 60000),
          repeat: !!num(a[11], 0, 1),
          decay: num(a[12] ?? 0, 0, 60000),
          sustain: num(a[13] ?? 100, 0, 100),
          reverse: !!num(a[14] ?? 0, 0, 1),
          transpose: num(a[15] ?? 0, -48, 48),
          loop_start: num(a[16] ?? 0, 0, 5292000),
          loop_end: num(a[17] ?? 0, 0, 5292000),
          voices: num(a[18] ?? 0, 0, 128),
        };
        check(
          z.loop_start < (z.loop_end || z.length) && z.loop_end <= z.length,
          "サンプルのループ区間を確認してください",
        );
        check(z.high >= z.low && z.max >= z.min);
        (t.zones ??= []).push(z);
      } else if (a[0] === "vst_receive" && a.length === 3) {
        (t.receives ??= []).push({
          name: a[1],
          channel: num(a[2], 1, 16) - 1,
          row,
        });
      } else if (a[0] === "vst_return" && [3, 4].includes(a.length)) {
        check(!a[3] || /^[a-f0-9]{32}$/.test(a[3]));
        (t.returns ??= []).push({
          name: a[2],
          bus: num(a[1], 0, 63),
          frozen: a[3],
          row,
        });
      } else if (a[0] === "vst_ports" && a.length === 3) {
        check(t.portRow == null);
        t.portRow = row;
        t.ports = { eventBus: num(a[1], 0, 63), output: num(a[2], 0, 63) };
      } else if (line === "follow_program") {
        check(t.programRow == null);
        t.programRow = row;
      } else if (a[0] === "midi_channel" && a.length === 2) {
        check(t.channelRow == null);
        t.channelRow = row;
        t.midiChannel = num(a[1], 1, 16) - 1;
      } else if (a[0] === "aux" && a.length === 3) {
        const bus = num(a[1], 1, 32);
        check(!t.aux?.some((v) => v.bus === bus), "センド先が重複しています");
        (t.aux ??= []).push({ bus, row, amount: num(a[2], 0, 100) });
      } else if (a[0] === "route" && a.length === 4) {
        check(!t.route);
        t.route = {
          row,
          bus: num(a[1], 0, 32),
          source: a[2],
          depth: num(a[3], 0, 100),
        };
      } else if (a[0] === "tone" && a.length === 9) {
        check(!t.tone);
        t.tone = {
          row,
          eq: a.slice(1, 4).map((v) => num(v, -18, 18)),
          threshold: num(a[4], -60, 0),
          ratio: num(a[5], 1, 20),
          attack: num(a[6], 1, 200),
          release: num(a[7], 5, 2000),
          makeup: num(a[8], -12, 24),
        };
      } else if (a[0] === "fx" && (a.length === 7 || (a.length === 8 && /^(room|hall)$/.test(a[7])))) {
        check(!t.fx);
        t.fx = {
          row,
          lowpass: num(a[1], 20, 22000),
          drive: num(a[2], 0, 100),
          send: num(a[3], 0, 100),
          delay: num(a[4], 0, 100),
          mono: !!num(a[5], 0, 1),
          invert: !!num(a[6], 0, 1),
          ...(a[7] ? { space: a[7] } : {}),
        };
      } else if (lanes.includes(a[0]) && a.length === 4) {
        addPoint(t, a);
      } else if (a[0] === "modulate" && a.length === 4 && a[2] === "using") {
        const lane = lanes.indexOf(a[1] === "volume" ? "level" : a[1]);
        check(
          lane >= 0 && lane < 5 && !(t.modulators ?? []).some((m) => m.lane === lane),
          "変調対象を確認してください",
        );
        (t.modulators ??= []).push({ row, lane, name: a[3] });
      } else if (a[0] === "macro" && a.length === 3) {
        check(Number.isFinite(+a[2]) && +a[2] >= 0 && +a[2] <= 1);
        (t.macros ??= []).push({ row, name: a[1], value: +a[2] });
      } else if (a[0] === "region" && [5, 8, 11].includes(a.length)) {
        check(/^[a-f0-9]{32}$/.test(a[1]));
        (t.regions ??= []).push({
          row,
          id: a[1],
          start: num(a[2], 0, 20000000),
          offset: num(a[3], 0, 39690000),
          length: num(a[4], 1, 39690000),
          fade_in: num(a[5] ?? 0, 0, 39690000),
          fade_out: num(a[6] ?? 0, 0, 39690000),
          reverse: !!num(a[7] ?? 0, 0, 1),
          clip_gain: num(a[8] ?? 100, 0, 10000),
          stretch: num(a[9] ?? 100, 25, 400),
          shift: num(a[10] ?? 0, -24, 24),
        });
      } else if (["processor", "insert"].includes(a[0])) {
        addFx(t, a);
      } else if (a[0] === "vst_point" && a.length === 5) {
        const id = decodeURIComponent(a[1]),
          param = decodeURIComponent(a[2]);
        check(
          id.length <= 256 &&
            param.length <= 256 &&
            (!t.parameters || t.parameters.length < 4096),
        );
        (t.parameters ??= []).push({
          row,
          id,
          param,
          tick: num(a[3], 0, 20000000),
          value: num(a[4], 0, 10000) / 10000,
        });
      } else if (
        a[0] === "instrument" &&
        a.length === 2 &&
        !a[1].startsWith('"')
      ) {
        check(!t.voiceRef && !t.vst, "音色指定が重複しています");
        t.voiceRef = a[1];
        t.voiceRow = row;
      } else if (a[0] === "vst" && a.length === 4) {
        check(!t.vst && /^[a-f0-9]{32}$/.test(a[2]));
        t.vst = {
          row,
          plugin: decodeURIComponent(a[1]),
          state: a[2],
          freeze: a[3],
        };
      } else if ((m = /^instrument "([\w -]+)"$/.exec(line))) {
        if (m[1] === "Grand Piano") m[1] = "Keys";
        check(t.voice == null && voices.includes(m[1]));
        t.voice = voices.indexOf(m[1]);
        t.instrument = row;
      } else check(false);
    } else if (a[0] === "tuning" && a.length === 2) {
      check(
        tuningRow === null && /^\d+(?:\.\d+)?Hz$/.test(a[1]),
        "基準周波数を Hz で指定してください",
      );
      tuning = Number(a[1].slice(0, -2));
      check(tuning >= 300 && tuning <= 600, "基準周波数は300〜600Hzです");
      tuningRow = row;
    } else if (line === "midi_mix") {
      midiMix = true;
    } else if (a[0] === "midi_level" && a.length === 4) {
      midiLevels[num(a[1], 1, 16) - 1] = [num(a[2], 1, 127), num(a[3], 0, 127)];
    } else if (a[0] === "midi_controls" && a.length === 1) {
      check(controlRow == null);
      controlRow = row;
    } else if (a[0] === "midi_event" && a.length === 6) {
      check(controllerRows.length < 100000);
      const kind = num(a[3], 0, 4);
      controllerRows.push({
        row,
        event: [
          num(a[1], 0, 20000000),
          num(a[2], 1, 16) - 1,
          kind,
          num(a[4], 0, 127),
          num(a[5], 0, kind === 1 ? 16383 : 127),
        ],
      });
    } else if (a[0] === "midi_original" && a.length === 2) {
      check(!original);
      original = a[1];
    } else if (a[0] === "song_volume" && a.length === 2) {
      check(songVolume == null, "全体の音量は一度だけ指定してください");
      songVolume = num(a[1], 0, 150);
    } else if (a[0] === "tempo" && [2, 3].includes(a.length)) {
      check(!hasTempo);
      hasTempo = true;

      beatUnit = a[2] ?? "1/4";
      check(
        ["1/4", "1/8", "1/4."].includes(beatUnit),
        "基準音価を確認してください",
      );
      displayBpm = Number(a[1]);
      const quarter = (displayBpm * fraction(beatUnit)) / 960;
      check(
        Number.isFinite(quarter) && quarter >= 30 && quarter <= 300,
        "四分音符換算で30〜300 BPMです",
      );
      bpm = Math.round(quarter);
      if (quarter !== bpm) initialUs = Math.round(60000000 / quarter);
    } else if ((m = /^meter_at (\d+) (\d+)\/(2|4|8|16)$/.exec(line))) {
      let tick = num(m[1], 1, 20000000);
      check(
        !meters.length || tick > meters.at(-1)[0],
        "拍子変更を時刻順に指定してください",
      );
      meterRows.push(row);
      meters.push([tick, num(m[2], 1, 12), Number(m[3])]);
    } else if (
      (m =
        /^tempo_at (\d+) (\d+)(?: (linear|curve))?(?: (1\/4\.?|1\/8))?$/.exec(
          line,
        ))
    ) {
      let tick = num(m[1], 0, 20000000);
      check(
        !tempos.length || tick > tempos.at(-1).tick,
        "テンポを時刻順に並べてください",
      );
      tempos.push({
        tick,
        us: num(m[2], 200000, 2000000),
        row,
        shape: m[3],
        unit: m[4] ?? "1/4",
      });
    } else if ((m = /^meter (\d+)\/(2|4|8|16)$/.exec(line))) {
      denominator = Number(m[2]);
      check(!hasMeter);
      hasMeter = true;
      beats = num(m[1], 1, 12);
    } else if (a[0] === "output_fx") {
      const id = num(a[1], 0, 32);
      addFx((outputFx[id] ??= {}), a.slice(2));
    } else if ((m = /^bus (\d+) (\d+) ([01])$/.exec(line))) {
      let id = num(m[1], 1, 32);
      check(!buses.has(id), "バス番号が重複しています");
      buses.set(id, { row, gain: num(m[2], 0, 200), mute: m[3] === "1" });
    } else if ((m = /^track ([\wぁ-龥ー-]+) \{$/.exec(line))) {
      check(!tracks.some((x) => x.name === m[1]), "トラック名が重複しています");
      const saved = previous?.tracks.get(priorRow(row));
      if (saved?.denominator === denominator && unchanged(saved)) {
        const { denominator: unused, ...track } = saved;
        const shift = row - saved.row;
        track.row = row;
        track.end += shift;
        if (track.instrument != null) track.instrument += shift;
        if (track.mix != null) track.mix += shift;
        track.clips = saved.clips.map(c => literalClipCopy(c, shift));
        track.places = saved.places.map(p => ({ ...p, row:p.row+shift }));
        tracks.push(track);
        next.tracks.set(row, saved);
        for (const clip of saved.clips) next.clips.set(clip.row+shift, clip);
        row = track.end;
        continue;
      }
      t = { name: m[1], row, clips: [], places: [] };
      tracks.push(t);
    } else check(false);
  }
  check(
    !definition &&
      !writingMap &&
      !modulation &&
      functions.done() &&
      !pattern &&
      !inArrangement &&
      !group &&
      !block &&
      !holdBlock &&
      !c &&
      !t &&
      tracks.length &&
      tracks.length <= 256 &&
      beats &&
      bpm,
    "閉じ括弧、テンポ、拍子、トラックを確認してください",
  );
  let bar = (beats * 3840) / denominator,
    notes = [],
    regions = [],
    end = 0,
    solo = tracks.some((x) => x.solo),
    total = 0;
  const feel = typeof FeelModel !== "undefined" && FeelModel.index(notes);
  let tails = 0;
  for (const d of soundDefs.values()) {
    const plugin = pluginDefs.get(d.pluginRef);
    check(plugin, "未定義のプラグイン " + d.pluginRef, d.row);
    d.plugin = plugin.file;
    for (const control of d.defaults) control.id = d.plugin;
  }
  for (const owner of tracks) {
    if (owner.voiceRef) {
      const spec = soundDefs.get(owner.voiceRef);
      check(
        spec && !owner.vst,
        "音色定義を確認してください " + owner.voiceRef,
        owner.voiceRow,
      );
      owner.vst = {
        plugin: spec.plugin,
        state: spec.state,
        stateRow: spec.stateRow,
        row: owner.voiceRow,
        freeze: "-",
        defaults: spec.defaults,
      };
    }
    const used = new Set([owner.ports?.output ?? 0]);
    const sources = new Set();
    for (const route of [...(owner.receives ?? []), ...(owner.returns ?? [])]) {
      const index = tracks.findIndex((t) => t.name === route.name),
        target = tracks[index];
      check(
        target && target !== owner,
        "配線先には別トラックを指定してください",
        route.row,
      );
      route.track = index;
      if (route.bus != null) {
        check(
          !used.has(route.bus),
          "同じ出力端子が既に使われています",
          route.row,
        );
        used.add(route.bus);
        route.gain =
          target.mute || (solo && !target.solo) ? 0 : target.gain / 100;
        route.pan = target.pan / 100;
      } else {
        check(!sources.has(route.name), "受信元が重複しています", route.row);
        sources.add(route.name);
      }
    }
  }
  if (tempos[0]?.tick === 0) {
    const actual = 60000000 / tempos[0].us;
    if (
      Math.abs(tempos[0].us - (initialUs ?? Math.round(60000000 / bpm))) > 1 &&
      actual >= 30 &&
      actual <= 300
    ) {
      displayBpm =
        Math.round(((actual * 960) / fraction(beatUnit)) * 1e8) / 1e8;
      bpm = Math.round(actual);
    }
  }
  const tempoPoints = tempos,
    grid = meterGrid(beats, denominator, meters);
  for (const n of arrangement.barNames ?? [])
    check(grid.at(n.last)<=20000000,"名前を付ける範囲が曲の上限を超えています",n.row);
  tempos = renderTempoPoints(
    bpm,
    initialUs && tempoPoints[0]?.tick !== 0
      ? [{ tick: 0, us: initialUs }, ...tempoPoints]
      : tempoPoints,
    check,
  );
  arrange(arrangement, bar, check, grid);
  end = grid.at(1 + arrangement.bars);
  for (let g of progressions) g.events = progression(g.text, key, "close", bar);
  tracks.forEach((tr, track) => {
    for (const item of tr.modulators ?? []) {
      row = item.row;
      const def = modulators.get(item.name);
      check(
        def && def.period >= 1 && def.period <= 20000000,
        "変調の定義を確認してください",
      );
      item.control = {
        lane: item.lane,
        period: def.period,
        wave: def.wave,
        steps: def.steps,
        depth: def.depth,
        seed: def.seed,
      };
    }
    const assigned = new Set();
    for (const item of tr.macros ?? []) {
      row = item.row;
      const def = macros.get(item.name);
      check(def, "マクロが見つかりません");
      for (const { lane, from, to } of def.maps) {
        check(!assigned.has(lane), "複数のマクロが同じ対象を操作しています");
        assigned.add(lane);
        const n = from + (to - from) * item.value;
        const value =
          lane === 0
            ? 10 ** (n / 20)
            : lane === 4
              ? from * (to / from) ** item.value
              : n / 100;
        (tr.macroPoints ??= []).push({ tick: 0, lane, value, curve: 0 });
      }
    }
    for (const send of tr.aux ?? []) {
      row = send.row;
      check(send.bus !== tr.route?.bus, "出力先とセンド先を分けてください");
      const dest = buses.get(send.bus);
      send.gain = dest?.mute ? 0 : (send.amount * (dest?.gain ?? 100)) / 10000;
    }
    if (tr.route) {
      let r = tr.route;
      if (r.source !== "-") {
        r.sidechain = tracks.findIndex((x) => x.name === r.source);
        check(
          r.sidechain >= 0 && r.sidechain !== track,
          "サイドチェイン元を確認してください　" + tr.name,
        );
      }
      let bus = buses.get(r.bus);
      r.bus_gain = bus?.mute ? 0 : (bus?.gain ?? 100) / 100;
    }
    let pattern = patterns.find((x) => x.name === tr.apply);
    if (tr.apply) check(pattern, "パターンが見つかりません");
    let emit = (n, place) => {
      if (place && typeof clipShape !== "undefined") clipShape.add(place, n);
      (tr.performance ??= []).push(n);
      check(++total <= 100000, "演奏範囲が大きすぎます");
      if (place?.clip) tails = Math.max(tails, n.start + n.len);
      else end = Math.max(end, n.start + n.len);
      if (!tr.mute && (!solo || tr.solo)) {
        const sound = {
          ...n,
          track,
          voice: tr.voice,
          gain: tr.gain / 100,
          pan: tr.pan / 100,
          frozen: !!tr.vst && tr.vst.freeze !== "-",
        };
        if ("played" in sound) delete sound.played;
        if (feel && n.offsetMs) FeelModel.link(n, sound);
        notes.push(sound);
      }
    };
    if (pattern?.steps) {
      let hits = drumNotes(pattern, bar);
      for (let place of tr.places) {
        let clip = tr.clips.find((c) => c.name === place.name);
        check(clip);
        let local = { ...place, clip };
        placement(local, arrangement.sections, bar, check, grid);
        for (let at = local.start; at < local.stop; at += bar)
          for (let hit of hits) emit({ ...hit, start: at + hit.start }, place);
      }
    } else if (pattern) check(tr.follow, "度数には follow が必要です");
    if (tr.follow) {
      row = tr.followRow;
      let g = progressions.find((g) => g.name === tr.follow);
      check(g, "コード進行が見つかりません");
      tr.harmony = progression(g.text, key, tr.voicing ?? "close", bar);
      voiceEvents(tr, bar, check);
      for (let event of tr.harmony)
        end = Math.max(end, event.start + event.len);
      for (let n of accompaniment(
        tr.harmony,
        pattern?.steps ? null : pattern,
        key,
        tr.octave ?? 3,
        timeline({ bpm, tempos }),
        check,
      ))
        emit(n);
    }
    for (let r of tr.regions ?? []) {
      let tm = timeline({ bpm, tempos });
      end = Math.max(
        end,
        Math.ceil(
          tm.tick(
            tm.seconds(r.start) +
              Math.round((r.length * r.stretch) / 100) / 44100,
          ),
        ),
      );
      if (!tr.mute && (!solo || tr.solo))
        regions.push({ ...r, track, gain: tr.gain / 100, pan: tr.pan / 100 });
    }
    for (let p of tr.places) {
      row = p.row;
      p.clip = tr.clips.find((x) => x.name === p.name);
      check(p.clip, "指定したクリップがありません");
      if (p.holds) {
        for (const h of p.holds) {
          const matches = p.clip.notes.filter((n) => n.start === h.at);
          check(matches.length > 0, "指定した拍に音符がありません");
          const ord = new Map();
          for (const n of matches) {
            const i = ord.get(n.pitch) ?? 0;
            ord.set(n.pitch, i + 1);
            (p.overrides ??= []).push(
              [n.start, n.pitch, i].join(":") +
                "=" +
                [n.start, n.pitch, h.len, n.vel].join(":"),
            );
          }
        }
      }
      const first = notes.length;
      if (p.overrides) p.clip = localNotes(p, check);
      placement(p, arrangement.sections, bar, check, grid);
      end = Math.max(end, p.stop);
      if (p.clip.automation) {
        const span = p.clip.span ?? p.clip.bars * bar;
        for (const point of p.clip.automation) {
          row = point.row;
          check(point.tick < span, "制御点がクリップ外です");
          const local = p.reverse ? span - 1 - point.tick : point.tick;
          const at = Math.round(local * p.factor);
          for (let time = p.start + at; time < p.stop; time += span) {
            (tr.clipPoints ??= []).push({ ...point, tick: time });
            check(
              tr.clipPoints.length <= 10000,
              "制御点の数を確認してください",
            );
            if (p.fill !== "loop") break;
          }
        }
      }
      let tail = p.stop;
      const literal = next?.tracks.get(tr.row);
      const prior = priorRow(tr.row);
      const old = literal && literal === previous?.tracks.get(prior) && previous.placed.get(p.row + prior - tr.row);
      const audible = !tr.mute && (!solo || tr.solo);
      // Rebuild indexes for the new place. On overflow, emit normally to
      // report the exact offending row. Tuning and offsets still run below.
      if (old && old.bar === bar && old.start === p.start && old.stop === p.stop &&
          old.track === track && old.audible === audible && total + old.notes.length <= 100000) {
        next.placed.set(p.row, old);
        const shift = p.row - old.row;
        total += old.notes.length;
        for (const item of old.notes) {
          const n = { ...item, row:item.row+shift };
          if (typeof clipShape !== "undefined") clipShape.add(p, n);
          (tr.performance ??= []).push(n);
          row = n.row;
        }
        for (const sound of old.sounds) notes.push({ ...sound, row:sound.row+shift });
        tails = Math.max(tails, old.lastEnd);
        if (feel) feel.add(p, first, audible, old.tail);
        continue;
      }
      let placed = literal && { row:p.row, bar, start:p.start, stop:p.stop, track, audible,
        notes:[], sounds:[], lastEnd:0 };
      for (let n of placedNotes(p, bar, check)) {
        tail = Math.max(tail, n.start + n.len);
        row = n.row;
        emit(n, p);
        if (placed && (!known(n,noteFields) || (audible && !known(notes.at(-1),soundFields)))) placed = null;
        if (placed) {
          placed.notes.push({ ...n });
          if (audible) placed.sounds.push({ ...notes[notes.length-1] });
          placed.lastEnd = Math.max(placed.lastEnd, n.start + n.len);
        }
        check(tails <= 20000000, "演奏できる長さを超えました。区間を短くしてください");
      }
      if (placed) {
        placed.tail = tail;
        next.placed.set(p.row, placed);
      }
      if (feel) feel.add(p, first, audible, tail);
    }
  });
  for (const track of tracks) {
    if (track.articulation_map)
      check(
        articulationMaps.has(track.articulation_map),
        "未定義の奏法マップ",
        track.articulation_mapRow,
      );
    if (track.articulation) {
      track.keyswitch = articulationMaps
        .get(track.articulation_map)
        ?.get(track.articulation);
      check(
        track.keyswitch != null,
        "奏法とマップの対応を確認してください",
        track.articulationRow,
      );
    }
  }
  for (const track of tracks)
    if (track.clipPoints) {
      const combined = [...(track.automation ?? []), ...track.clipPoints].sort(
        (a, b) => a.lane - b.lane || a.tick - b.tick,
      );
      check(combined.length <= 10000, "制御点の数を確認してください");
      for (let i = 1; i < combined.length; i++) {
        row = combined[i].row;
        check(
          combined[i].lane !== combined[i - 1].lane ||
            combined[i].tick !== combined[i - 1].tick,
          "同じ時刻に制御点が重なります",
        );
      }
      track.combined = combined;
    }
  if (tracks.some((t) => t.programRow != null)) {
    const programs = Array.from({ length: 16 }, () => []);
    for (const {
      event: [tick, ch, kind, , value],
    } of controllerRows)
      if (kind === 4) programs[ch].push([tick, value]);
    for (const list of programs) list.sort((a, b) => a[0] - b[0]);
    const families = [0, 8, 2, 7, 3, 4, 4, 5, 6, 6, 1, 2, 2, 9, 11, 12];
    const program = n => {
      const track = tracks[n.track];
      if (track.programRow == null) return;
      const list = programs[track.midiChannel ?? n.track % 16];
      let lo = 0,
        hi = list.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (list[mid][0] <= n.start) lo = mid + 1;
        else hi = mid;
      }
      if (lo) {
        const program = list[lo - 1][1];
        // Preserve the original family mapping in scores written for the synth.
        n.voice = track.voice < 13 ? families[program >> 3] : gmVoice(program, track.midiChannel ?? n.track % 16);
      }
    };
    notes.forEach(program);
    if (feel) feel.program = program;
  }
  for (const n of notes) {
    check(Math.abs(n.cents ?? 0) <= 1200, "微調整は±1200セント以内です");
    if (tuning !== 440 || n.cents)
      n.detune = 1200 * Math.log2(tuning / 440) + (n.cents ?? 0);
  }
  function adjustOffset(note, tm, interval) {
    note.scoreStart = note.start;
    note.scoreLen = note.len;
    const adjusted = (t) => {
      const seconds = (t<0 ? t*tm.seconds(1) : tm.seconds(t)) + note.offsetMs/1000;
      return Math.round(seconds<0 && interval ? seconds/tm.seconds(1) : tm.tick(Math.max(0,seconds)));
    };
    const {start,len} = interval ?? note;
    note.start = adjusted(start);
    note.len = Math.max(1, adjusted(start+len)-note.start);
  }
  if (feel) feel.adjustOffset = adjustOffset;
  if (notes.some((n) => n.offsetMs)) {
    const tm = timeline({ bpm, tempos });
    for (const note of notes) {
      if (!note.offsetMs) continue;
      row = note.row;
      check(
        Math.abs(note.offsetMs) <= 2500,
        "揺れを含む発音ずれは±2500ms以内です",
      );
      adjustOffset(note, tm, feel ? FeelModel.intervals.get(note) : undefined);
      const place = feel && feel.offsets.get(note);
      if (place) {
        const range = feel.ranges.get(place);
        if (range.active) FeelModel.bound(note, place);
        range.tail = Math.max(range.tail, note.start + note.len);
        tails = Math.max(tails, range.tail);
      } else end = Math.max(end, note.start + note.len);
    }
  }

  for (const target of [...tracks, ...Object.values(outputFx)])
    for (const fx of target.inserts ?? []) {
      const io = fx.io;
      if (!io) continue;
      row = fx.row;
      check(["pre", "post"].includes(io.tap), "取得位置は pre または post");
      if (io.source === "-") {
        check(io.input === 0, "追加入力の信号源がありません");
        continue;
      }
      check(io.input > 0, "追加入力の番号は1以上です");
      if (io.source.startsWith("bus:")) io.bus = num(io.source.slice(4), 1, 32);
      else {
        io.track = tracks.findIndex((t) => t.name === io.source);
        check(
          io.track >= 0 && tracks[io.track] !== target,
          "追加入力元を確認してください",
        );
      }
    }
  if (feel) feel.end = end;
  end = Math.max(end, tails);
  check(end <= 20000000);
  if (cache) cache.last = next;
  return {
    articulationMaps,
    soundDefs,
    pluginDefs,
    tracks,
    tuning,
    tuningRow,
    beatUnit,
    displayBpm,
    controlRow,
    controllerRows,
    macros,
    modulators,
    tempoPoints,
    grid,
    meterRows,
    key,
    keyRow,
    progressions,
    patterns,
    buses,
    arrangement,
    lines,
    bar,
    plan: {
      original,
      instruments: tracks.map((t) =>
        t.vst
          ? {
              ...t.vst,
              keyswitch: t.keyswitch,
              ...t.ports,
              receives: t.receives,
              returns: t.returns,
              mainGain: t.mute || (solo && !t.solo) ? 0 : t.gain / 100,
              mainPan: t.pan / 100,
              channel: t.midiChannel ?? 0,
              parameters: t.vst.defaults
                ? [...t.vst.defaults, ...(t.parameters ?? [])]
                : t.parameters,
            }
          : null,
      ),
      outputFx: Object.fromEntries(
        Object.entries(outputFx).map(([k, v]) => [k, v.inserts]),
      ),
      inserts: tracks.map((t) => t.inserts ?? []),
      freezes: tracks.map((t) => t.vst?.freeze ?? null),
      ...(midiMix && { midi_mix: true }),
      ...(midiLevels.length && { midi_levels: Array.from(midiLevels, (x) => x ?? null) }),
      controls:
        controlRow != null || controllerRows.length
          ? controllerRows.map((x) => x.event)
          : undefined,
      midi_channels: tracks.map((t, i) => t.midiChannel ?? i % 16),
      zones: tracks.flatMap((t, track) =>
        (t.zones ?? []).map((z) => ({ ...z, track })),
      ),
      channels: tracks.flatMap((t, track) =>
        t.fx ||
        t.tone ||
        t.automation ||
        t.clipPoints ||
        t.route ||
        t.aux ||
        t.macros ||
        t.modulators
          ? [
              {
                track,
                lowpass: 22000,
                drive: 0,
                send: 0,
                delay: 0,
                mono: false,
                invert: false,
                tone: t.tone,
                ...t.fx,
                ...t.route,
                aux: t.aux,
                modulators: t.modulators?.map((m) => m.control),
                automation: [
                  ...(t.macroPoints ?? []).filter(
                    (p) =>
                      !(t.combined ?? t.automation ?? []).some(
                        (a) => a.lane === p.lane,
                      ),
                  ),
                  ...(t.combined ?? t.automation ?? []),
                ],
              },
            ]
          : [],
      ),
      bpm,
      beats,
      denominator,
      tempos,
      meters,
      ...(songVolume == null ? {} : { song_volume: songVolume }),
      regions,
      notes,
      end,
    },
  };
}
function noteText(n) {
  return (
    "at " +
    n.start +
    "/3840 " +
    (n.spelling && n.pitch === n.writtenPitch ? n.spelling : label(n.pitch)) +
    ":" +
    n.len +
    "/3840(vel=" +
    n.vel +
    (n.cents ? "," + (n.cents > 0 ? "+" : "") + n.cents + "c" : "") +
    (n.offsetMs ? ",offset=" + n.offsetMs + "ms" : "") +
    (n.played ? ",played=" + n.played : "") +
    ")"
  );
}
// 初めて残響を使うパートはホールの響きで始める。印のない前からの曲は、同じ音のまま鳴らす。
function reverbSpace(track) {
  const used = track.fx?.send || [track.combined ?? track.automation, track.macroPoints, track.modulators]
    .some((points) => points?.some((p) => p.lane === 1));
  return track.fx?.space ?? (used ? "" : "hall");
}
// 残響の線を描く前に呼ぶ。足す行はパートの終わりなので、手前の行番号は変わらない。
function startReverb(lines, track) {
  if (track.fx?.space || !reverbSpace(track)) return;
  if (track.fx) patch(lines, track.fx.row, model.lines[track.fx.row].trim() + " hall");
  else lines.splice(track.end, 0, "  fx 22000 0 0 0 0 0 hall");
}
function patch(lines, row, value) {
  if (row === -1) {
    lines.unshift(value);
    return;
  }
  if (/^(?:at )?bar \d+ use \S+ \{/.test(lines[row]?.trim())) {
    for (let i = row + 1; i < lines.length; i++) {
      const part = lines[i].trim();
      if (/^override at /.test(part))
        lines[i] = lines[i].replace(/override at [^}]+}/, "");
      if (part.startsWith("}")) {
        lines[i] = lines[i].replace("}", "");
        break;
      }
    }
  }
  let s = lines[row],
    match = s.match(/^(\s*)(.*?)(\s*(?:\/\/|\/\*).*)?$/);
  lines[row] = match[1] + value + (match[3] || "");
}
function fork(lines, p, name) {
  let c = p.clip,
    copy = lines.slice(c.row, c.end + 1);
  patch(copy, 0, "clip " + name + (c.generated ? " = " + c.generated : " {"));
  lines[p.row] = lines[p.row].replace(
    /(use\s+)\S+/,
    (_, prefix) => prefix + name,
  );
  lines.splice(p.row, 0, ...copy);
}

function timeline(plan) {
  let points = [{ tick: 0, seconds: 0, us: Math.floor(60000000 / plan.bpm) }];
  for (let t of plan.tempos) {
    let last = points.at(-1);
    points.push({
      ...t,
      seconds: last.seconds + ((t.tick - last.tick) * last.us) / 960000000,
    });
  }
  return {
    seconds(tick) {
      let t = points.findLast((t) => t.tick <= tick);
      return t.seconds + ((tick - t.tick) * t.us) / 960000000;
    },
    tick(seconds) {
      let t = points.findLast((t) => t.seconds <= seconds);
      return t.tick + ((seconds - t.seconds) * 960000000) / t.us;
    },
  };
}
