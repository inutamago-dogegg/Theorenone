const oldDefaults = {
  play:"Space", undo:"Ctrl+KeyZ", redo:"Ctrl+KeyY", saveAs:"Ctrl+Shift+KeyS",
  save:"Ctrl+KeyS", open:"Ctrl+KeyO", del:"Delete", commands:"Ctrl+KeyK",
};
// 画面の見出しと同じ名前で並べる。
const panelNames = {"配置の変換":"移調・変換", コンソール:"ログ", "区間・ステム書き出し":"書き出し", 和声:"コード進行・役割",
  ライブラリ:"参考曲・素材", "AI 操作・外部連携":"AI編集", "プロジェクト・復旧":"素材をまとめて保存・復旧"};
const localCommandKeys = {home:["Home"], zoomNotes:["Shift+Z"], alignNotes:["Q"], hearLead:["Shift+Space"], "song.fit":["Shift+X"]};
const commandIds = {saveAs:"save-as", del:"delete", copy:"clipDuplicate", fresh:"new"};
// 前から使われている呼び名、ほかの制作ソフトの呼び名でも見つかるようにする。
const commandWords = {
  earlierTakes:"履歴 戻す 過去 バージョン バックアップ 自動保存 history", new:"新しい曲 新規作成 new", open:"読み込む ファイル load",
  recent:"前に作った曲", undo:"もどす", redo:"もう一度", save:"上書き", wav:"エクスポート バウンス ミックスダウン 音声ファイルにする mp3 export bounce",
  midi:"MIDIエクスポート ほかの制作ソフトへ midiexport", render:"エクスポート音声 ステム mp3 フラック パラデータ stem export",
  recovery:"バックアップ まとめて保存",
  addReference:"耳コピ 採譜 手本 リファレンス", library:"耳コピ", refManage:"登録した参考曲",
  "panel.ライブラリ":"資料 棚 クリップ 残した範囲 耳コピ", refMarks:"資料 棚 クリップ 残した所",
  addAudio:"サンプル 声 ボーカル 歌 オーディオ 録音 ループ素材 audio", newtrack:"ベース ドラム ピアノ メロディ 楽器 パート",
  feel:"ヒューマナイズ humanize quantize swing グルーブ", loop:"繰り返し リピート サイクル",
  effectsTab:"リバーブ コンプレッサー イコライザー EQ センド バス サイドチェイン インサート ディレイ コーラス ひずみ reverb delay compressor",
  "focus.effectLine":"オートメーション automation リバーブ", metronome:"クリック", countIn:"カウントイン プリカウント",
  transform:"トランスポーズ オクターブ 逆再生 倍速 transpose", shiftUp:"トランスポーズ キー", shiftDown:"トランスポーズ キー", louder:"ベロシティ 盛り上げる 音量", softer:"ベロシティ 静かに 音量",
  alignNotes:"クオンタイズ quantize", hearLead:"途中から再生 play from selection",
  noteStrength:"ベロシティ 強弱 velocity", noteTiming:"タイミング ずらす", rampNotes:"ベロシティ クレッシェンド デクレッシェンド 強弱",
  chordButton:"アルペジオ ストラム 分散和音 刻み コード進行 chord", harmony:"スケール 調 和声 ハーモニー",
  "song.split":"分割 カット スプリット split", "song.join":"つなげる マージ グルー merge", "song.rename":"リネーム",
  "song.fit":"ズーム 縮小 全部見る zoom", zoomNotes:"ズーム zoom", plus:"ズーム 広げる", minus:"ズーム",
  "workspace.Mix":"マスター 音量 バランス ソロ ミュート フェーダー mixer master", songMeter:"マスター ピーク 音割れ",
  "workspace.Arrange":"ノート 打ち込み ベロシティ piano roll", "panel.構成と配置":"サビ Aメロ イントロ マーカー 展開",
  metaEdit:"リネーム パート名", openSoundList:"プラグイン VST SoundFont 音源 シンセ", sound:"プラグイン VST3 SoundFont サンプル",
  "panel.サンプラー":"サンプル sampler", deviceSettings:"スピーカー イヤホン キーボード オーディオ ASIO", appearance:"テーマ ダークモード 環境設定 オプション",
  control:"依頼 頼む 音声入力 話す AI 生成 作ってもらう", execute:"依頼 AI 生成 作ってもらう", commands:"ショートカット キーボード ヘルプ",
  "focus.tempo":"タップ", tapSong:"テンポ 速さ BPM tap tempo", tapTempo:"タップ", compare:"A/B", deleteTrack:"パートを削除", allOff:"音が止まらない パニック",
};
// 全角と半角、大文字と小文字、ひらがなとカタカナの違いで見つからないことを無くす。
const searchText = text => text.normalize("NFKC").toLowerCase().replace(/[ァ-ヶ]/g,c=>String.fromCharCode(c.charCodeAt(0)-96));
const editNames = {cut:"切り取り",copy:"コピー",paste:"貼り付け",duplicate:"複製","select-all":"すべて選択",delete:"音符を削除"};
const commandId = id => Object.hasOwn(commandIds,id) ? commandIds[id] : id;
const sharedCommands = new Set([...Object.keys(oldDefaults).map(commandId), ...Object.keys(editNames), "new"]);
let commandRows = [], commandTable = [], commandDraw;
function previousKeys() {
  try {
    return Object.fromEntries(Object.entries(JSON.parse(localStorage.shortcuts || "{}"))
      .filter(([id,key]) => oldDefaults[id] !== key).map(([id,key]) => [commandId(id),key]));
  } catch { return {}; }
}
const actionNames = {
  link: "連動コピー",
  play: "再生・一時停止",
  metronome: "メトロノーム・拍を鳴らす",
  undo: "元に戻す",
  redo: "やり直す",
  saveAs: "別名で保存",
  save: "曲を保存",
  copy: "クリップを複製",
  commands: "コマンド検索",
  console: "ログ",
  effectsTab: "エフェクトとバス",
  resetLayout: "画面の並びを初期状態に戻す",
  recoverPanels: "別の窓をここに戻す",
  deviceSettings: "音声・MIDI機器",
  library: "参考曲の詳細",
  refManage: "残した参考曲を選ぶ",
  addPref: "好みを残す",
  songMeter: "全体の音の大きさ",
};
function macShortcuts() {
  return /^Mac/i.test(globalThis.navigator?.platform);
}
function macContextClick(e) {
  return macShortcuts() && !!e.ctrlKey && /^(pointerdown|mousedown|click)$/.test(e.type);
}
function primaryModifier(e) {
  if (e.isComposing || e.keyCode === 229 || macContextClick(e)) return false;
  return !!e.ctrlKey || (!!e.metaKey && macShortcuts());
}
function commandChord(e) {
  if (e.keyCode === 229 || (macShortcuts() && e.metaKey && e.ctrlKey)) return null;
  // AltGrで文字を打つ時は奪わず、従来のCtrl+Altの位置指定は引き継ぐ。
  if (e.ctrlKey && e.altKey && !e.metaKey && !e.isComposing && /^Key[A-Z]$/.test(e.code) &&
      e.key?.length===1 && !e.getModifierState?.("AltGraph") && TheoKeys.focus(e.target)!=="text")
    return TheoKeys.chord({code:e.code,ctrlKey:true,altKey:true,shiftKey:e.shiftKey},"Windows");
  // Macでも従来の物理Ctrlの打鍵を受け付ける。マウスのCtrlは変換しない。
  return TheoKeys.chord(e,macShortcuts() && !(e.ctrlKey && !e.metaKey) ? "Mac" : "Windows");
}
function shortcutTarget(e, focus = TheoKeys.focus(e.target)) {
  return TheoKeys.find(commandRows, commandChord(e), ["global"], focus, macShortcuts()?"Mac":"Windows");
}
function commandLabel(id) {
  return commandRows.find(r=>r.id===id)?.keys.map(k=>TheoKeys.label(k.key,macShortcuts()?"Mac":"Windows")).join(" / ") || "";
}
function commandHint(title,id) {
  const keys=commandLabel(id);
  return title+(keys?"（"+keys+"）":"");
}
function shortcutLabel(text) {
  if (!macShortcuts()) return text;
  return text.replace(/Ctrl[+＋ ]/g, "⌘").replace(/Key([A-Z])\b/g, "$1").replace(/Digit(\d)\b/g, "$1");
}
function keyRequest(op, fields={}) {
  const notice=$("keyNotice");
  try {
    const request=saveRequest("/keys/"+op);
    request.send(JSON.stringify({table:{actions:commandTable},...fields}));
    const {all,error,health,skipped}=JSON.parse(request.responseText);
    if (!Array.isArray(all)) throw Error();
    if (!error || !commandRows.length || op==="open") commandRows=all;
    $("commands").textContent=("検索 "+commandLabel("commands")).trim();
    for (const [id,title,action] of [["repeatRange","全パートの小節を直後に複製","duplicate"],["deleteRange","全部のパートから選んだ小節を消して詰める","delete"]])
      if ($(id)) $(id).title=commandHint(title,action);
    const warning=error || health || (skipped.length ? skipped.join("、")+"のキーを移せません。検索から設定してください" : "");
    notice.textContent=warning;
    if (warning && !$("palette").open) msg(warning);
    return !error;
  } catch {
    notice.textContent="キー設定を更新できません。もう一度お試しください";
    if (!$("palette").open) msg(notice.textContent);
    return false;
  }
}
function openCommandKeys(actions, legacy) {
  const entries=new Map(commandTable.map(row=>[row.id,row]));
  // An earlier binding can belong to a panel that isn't visible at startup.
  for (const id of Object.keys(legacy || {}))
    if (id && !["new","find"].includes(id)) entries.set(id,{id,name:id});
  for (const {id,title} of actions)
    entries.set(id,{id,name:title,keys:localCommandKeys[id]});
  commandTable=[...entries.values()];
  keyRequest("open",{legacy});
}
function refreshCommandKeys() {
  if (keyRequest("refresh") && $("palette").open) commandDraw?.();
}
function startCommandKeys() {
  openCommandKeys(commandActions(),previousKeys());
  window.addEventListener("focus",refreshCommandKeys);
}

const focusActions = {
  effectLine: "音量や効果を線で変える ・ 音量の線 ・ パンの線 ・ 残響の線 ・ ディレイの線 ・ ドライブの線 ・ ローパスの線 ・ フェードイン ・ フェードアウト ・ だんだん消える ・ だんだん大きく",
  pan: "パン ・ 音を左右に振る ・ 定位 ・ ステレオ位置",
  gain: "音量 ・ 音を大きくする ・ 音を小さくする ・ ボリューム",
  openSoundList: "音色を変える ・ 楽器を選ぶ",
  tempo: "速さを変える ・ テンポ ・ BPM",
  bars: "クリップの長さ ・ 小節数",
  snap: "グリッド ・ スナップ ・ マス目の細かさ ・ 三連符",
  noteLength: "音の長さ ・ 打ち込む音符の長さ",
};
function focusControl(key) {
  if (key === "clearsolo" || key === "clearmute") {
    const actions = [];
    FinishTools.actions(actions);
    return actions.find(a => a.id === "focus." + key)?.run();
  }
  const el = $(key);
  if (!el || el.disabled) return msg("今の選択では操作できません");
  el.scrollIntoView({ block: "nearest" });
  el.focus();
}
const commandSoundHints = {
  "focus.gain":"ほかのパートに対して、このパートを前に出したり奥に引いたりします。",
  "focus.pan":"中央から左右に動かすと、音がその側から聞こえます。",
  "focus.effectLine":"曲の途中で音の大きさや響きを徐々に変えられます。クリップの上の角を横に引くと、そのクリップをだんだん消せます。曲の終わりの小節を選んで「だんだん消す」を押すと、全部のパートが一緒に消えます。",
  残響:"音が止まった後にも、部屋に響くような余韻が残ります。",
  ディレイ:"少し遅れて同じ音が繰り返し聞こえます。",
  ドライブ:"上げるほど音がひずみ、ざらつきが増します。",
  ローパス:"境目を下げるほど高い音が削られ、音が丸くなります。",
  eqReset:"低音や高音の強調を元に戻します。",
  compReset:"大きな音を抑える処理を外し、強弱の差を元に戻します。",
  removeFx:"EQは音域ごとの強さを変え、コンプレッサーは大きな音を抑えます。",
  feel:"裏拍を遅らせると、リズムが跳ねて聞こえます。",
};
function commandActions() {
  const actions = [...document.querySelectorAll("button[id]")]
    .filter((b) => (!b.closest("dialog:not(.docked)") || ["recoverPanels","resetLayout","deviceSettings"].includes(b.id)) && b.onclick && !b.closest("#steps[hidden],#drumTools[hidden]") &&
      // 同じ所を開くボタンがほかにある。
      !["viewAI","viewRoll","viewMix","viewEffects","viewReset"].includes(b.id))
    .map((b) => ({
      id: commandId(b.id),
      title: actionNames[b.id] || (b.id === "bridge" ? b.textContent : b.title) || b.textContent,
      run: () => b.click(),
      disabled: b.disabled,
    }));
  for (const [id,verb] of [["shiftUp","半音上げる"],["shiftDown","半音下げる"],["louder","全部のパートで強くする"],["softer","全部のパートで弱くする"]]) {
    if (!actions.some(a=>a.id===id))
      actions.push({id,title:"選んだ小節を"+verb,run:()=>msg("小節の目盛りを横に引いて範囲を選んでください")});
  }
  if (typeof AudioLanes !== "undefined" && AudioLanes.selectedIndex()>=0)
    actions.push({id:"regionMelody",title:"旋律を音符にする",run:()=>AudioLanes.melody()});
  if (typeof NoteTools !== "undefined") actions.unshift(...NoteTools.commands());
  actions.push({id:"layoutOptions", title:"画面の並びに名前を付けて残す", run:() => {
    $("appearance").click();
    $("layoutOptions").open = true;
    $("layoutName").focus();
  }});
  if (!actions.some(action => action.id === "allOff"))
    actions.push({id:"allOff", title:"鳴り続ける音を止める", run:releaseKeys});
  for (const [key, title] of Object.entries(focusActions))
    actions.push({ id: "focus." + key, title: title.split(" ・ ")[0], run: () => focusControl(key) });
  for (const name of boardCommands.filter(name=>name!=="ステップ入力" || hasSteps()))
    actions.push({
      id: "panel." + name,
      title: panelNames[name] || name,
      run: () => revealTile(name),
    });
  FinishTools.actions(actions);
  for (const option of document.querySelectorAll("button[data-view]"))
    actions.push({
      title: option.textContent,
      id: "workspace." + option.dataset.view,
      run: () => workspace(option.dataset.view),
    });
  SongTools.commands(actions);
  if ($("chordType")) actions.push({id:"chordType",title:"コードを打つ",disabled:$("chordButton").disabled,run:()=>{
    if ($("chordPanel").hidden) $("chordButton").click();
    $("chordType").focus();
  }});
  const unique=new Map(actions.map(a=>[a.id,a]));
  for (const id of ["library","refManage","addPref"]) {
    unique.set(id,{id,title:actionNames[id],run:()=>{
      ReferenceDesk.details();
      if (id==="addPref") {
        $("refLane").querySelector('[data-ref="memory"]').click();
        $("pref").focus();
      }
      if (id==="refManage") $("refManage").click();
    }});
  }
  for (const id of Object.keys(oldDefaults)) {
    if (!unique.has(commandId(id)) && $(id))
      unique.set(commandId(id),{id:commandId(id),title:actionNames[id] || $(id).textContent,run:()=>$(id).click()});
  }
  for (const [id,title] of Object.entries(editNames))
    unique.set(id,{id,title,run:()=>runEditCommand(id,{target:document.body})});
  return [...unique.values()];
}
function commandPalette() {
  const d=$("palette"), q=$("commandSearch"), list=$("commandList");
  const actions=commandActions();
  openCommandKeys(actions);
  commandDraw=drawList;
  function drawList() {
    list.replaceChildren();
    const query = q.value.toLowerCase(), wanted = searchText(q.value.trim());
    // 閉じている欄の中のボタンは、押しても効かないので並べない。
    const shut = id => {
      const b = $(id);
      return !!b?.closest?.("#takeRail,#chordMore,#chordFoot,#comparison,#listenHeader,#listenButtons,#listenActions,#partResults,#refFine,#refBand") &&
        !b.getClientRects().length;
    };
    // 参考曲を置く前は、参考曲だけの操作を並べない。
    const idle = id => !["library","refManage","addReference","addPref"].includes(id) && !!$(id)?.closest?.("#refLane.idle");
    // 同じ所を開く名前が二つある時は、ボタンの方だけを出す。
    const level = id => id.startsWith("panel.") ? 2 : id.startsWith("workspace.") ? 1 : 0;
    const twice = a => level(a.id) && !commandLabel(a.id) &&
      actions.some(b=>level(b.id)<level(a.id) && b.title.trim()===a.title.trim());
    const rank = ({title,id}) => {
      const name = searchText(title.trim().replace(/^＋ /,""));
      return !wanted ? 0 : name===wanted ? 0 : name.startsWith(wanted) ? 1 : name.includes(wanted) ? 2 :
        searchText(commandWords[id] || "").split(" ").includes(wanted) ? 3 : 4;
    };
    let found = false;
    for (const { title, id, run, disabled } of actions.filter(a=>!shut(a.id) && !idle(a.id) && !twice(a)).sort((a,b)=>rank(a)-rank(b))) {
      const reference = query === "reference" && id === "panel.ライブラリ";
      const alias = ({
        console:"コンソール ログ・音声機器の復旧", deviceSettings:"音声・MIDI機器 音声機器の復旧",
        link:"共有コピー", unlink:"共有を解除", applyRamp:"適用", feelRoll:"もう一度ふる", bridge:"CLI / MCP を接続",
        recovery:"プロジェクト", "workspace.All":"ツール", tempoMap:"テンポと拍子 基準の音符 速さを保つ BPMを保つ だんだん遅く だんだん速く リタルダンド",
        newtrack:"トラックを追加", addAudio:"音声ファイル 鼻歌 録音を読み込む", addReference:"参考曲を開く", openSoundList:"楽器 音色",
        add:"＋ クリップ", structure:"構成", locate:"再生位置へ",
        undo:"取り消し", redo:"やり直し", 
        code:"楽曲ソース ソースを編集 曲のテキスト", "workspace.Code":"楽曲ソース ソースを編集 曲のテキスト",
        dualCode:"＋ ソース − ソース 楽曲ソース", remove:"配置を削除 消す",
        resetLayout:"配置を初期化", recoverPanels:"別窓を回収",
        boardCompare:"今の曲を残して聴き比べる", floatStudio:"浮動 固定", floatEditor:"浮動 固定",
        steps:"ステップ", repeatBars:"全部のパートの同じ小節を、すぐ後ろに入れる",
        shiftUp:"転調 移調 キーを上げる", shiftDown:"転調 移調 キーを下げる",
        resync:"再同期を比較", independent:"同期元を解除", soundDetails:"詳しい設定",
        loadPreset:"プリセット読込", savePreset:"プリセット保存", renderSF:"SF2 レンダー",
        fxRegion:"処理", indexListen:"素材試聴", chooseSound:"選択音色を適用",
        deleteSound:"登録削除", readPorts:"端子を取得", setAux:"追加・更新",
        saveOutput:"設定保存", loadOutput:"設定読込", similar:"類似順", deleteRef:"登録解除",
        bringHarmony:"参考曲のコードを曲に入れる コード進行を追加", bandEdit:"B案で開く", savePart:"選択成分 WAV",
        suggest:"比較する", copyContext:"更新済み · コピー", stopCodex:"やめる",
        formatDraft:"字下げを整形", saveDraft:"下書き保存", restoreDraft:"退避した下書きを戻す",
        splitFiles:"ソースを分割して ZIP 保存", rescue:"破損した自動保存のソースを取り出す",
        metronome:"拍のみ 拍だけ鳴る",
        "panel.ライブラリ":"Mono モノラル Tap 拍に合わせて押す",
        "panel.構成と配置":"SECTIONS セクション",
        render:"マーカー JSON ↓ マーカーを保存",
        sound:"FX エフェクト 音量だけ 選んだ小節だけ",
        effectsTab:"tick 目盛 オートメーション",
        feel:"ノリ スウィング クオンタイズ はねる 揺らす グルーヴ",
        chordButton:"和音 chord", chordType:"コード進行を入力",
        transform:"時刻の丸め幅 tick",
        compare:"比較を開始 今の曲を残して聴き比べる", b:"B 変更後", accept:"Bを採用", cancel:"Bを破棄",
        refMoment:"3秒ループ", hearTrial:"変更後", hearOriginal:"元の音",
        revert:"現在の版を再読込 下書きを退避して現在の曲に戻す", validateDraft:"検証のみ", apply:"検証して反映",
        renameSymbol:"参照も改名", extractDef:"共有定義に抽出", retryPlugin:"選択した音源の隔離解除",
        storeDefinition:"現在の状態を定義して参照",useDefinition:"定義を参照",allOff:"全離鍵 すべての鍵盤を離す",
        soundCandidate:"B 候補",soundOriginal:"A 現在"
      })[id] || focusActions[id.replace("focus.","")] || "";
      const words=commandRows.find(r=>r.id===id)?.words.join(" ") || "";
      if (!reference && ![alias,title,id,words,commandWords[id] || ""].some(s=>searchText(s).includes(wanted)))
        continue;
      const row = document.createElement("p"),
        go = document.createElement("button"),
        bind = document.createElement("button");
      go.disabled = disabled;
      go.textContent = title;
      go.onclick = () => {
        d.close();
        run();
      };
      bind.textContent = commandLabel(id) || "キーを割り当てる";
      bind.className = commandLabel(id) ? "" : "noKey";
      bind.onclick = () => {
        bind.textContent = "キーを入力　Esc で取消";
        $("keyNotice").textContent=sharedCommands.has(id) ? "ほかのTheoのツールでも、このキーに変わります" : "";
        bind.onkeydown = e => {
          e.preventDefault();
          e.stopPropagation();
          if (e.repeat || /^(Control|Shift|Alt|Meta)$/.test(e.key)) return;
          if (e.key==="Escape") {
            $("keyNotice").textContent="";
            return drawList();
          }
          const key=commandChord(e);
          if (!key || ["F6","Tab","Shift+Tab","Escape"].includes(key)) {
            $("keyNotice").textContent="使えないキーです。別のキーを入力";
            return;
          }
          if (keyRequest("assign",{id,key})) drawList();
        };
      };
      row.append(go, bind);
      const effect=id==="focus.effectLine" && query &&
        ["残響","ディレイ","ドライブ","ローパス"].find(name=>name.includes(query)||query.includes(name));
      const hint=commandSoundHints[effect||id];
      if (hint) {
        const detail=document.createElement("small");
        detail.textContent=hint;
        detail.id="hint-"+id;
        go.setAttribute("aria-describedby",detail.id);
        row.append(detail);
      }
      if (reference) list.prepend(row);
      else list.append(row);
      found = true;
    }
    if (!found) list.textContent = "見つかりません。別の言葉で探してください";
  }
  q.value = "";
  q.oninput = drawList;
  q.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      e.stopPropagation();
      // 先頭が今は押せない時に、次の操作を代わりに動かさない。
      list.querySelector("p button:first-child")?.click();
    }
  };
  $("defaultKeys").title="元に戻す、保存などは、ほかのTheoのツールでも初期設定に戻ります";
  $("defaultKeys").onclick = () => {
    keyRequest("reset-all");
    drawList();
  };
  drawList();
  d.showModal();
  q.focus();
}
