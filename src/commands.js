const defaultBindings = {
  play: "Space",
  undo: "Ctrl+KeyZ",
  redo: "Ctrl+KeyY",
  saveAs: "Ctrl+Shift+KeyS",
  save: "Ctrl+KeyS",
  open: "Ctrl+KeyO",
  del: "Delete",
  commands: "Ctrl+KeyK",
};
const actionNames = {
  link: "連動コピー",
  play: "再生・一時停止",
  metronome: "メトロノーム・拍を鳴らす",
  undo: "元に戻す",
  redo: "やり直す",
  saveAs: "別名で保存",
  save: "曲を保存",
  del: "音符を削除",
  commands: "コマンド検索",
  console: "ログ",
  fx: "エフェクトとバス",
};
function shortcuts() {
  try {
    return {
      ...defaultBindings,
      ...JSON.parse(localStorage.shortcuts || "{}"),
    };
  } catch {
    return { ...defaultBindings };
  }
}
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
function reservedShortcut(e) {
  if (e.isComposing || e.keyCode === 229) return true;
  if (!macShortcuts()) return !!e.metaKey;
  return e.metaKey && (e.ctrlKey || ["KeyQ","KeyH","KeyM","KeyW","Space","Tab"].includes(e.code));
}
function shortcutLabel(text) {
  if (!macShortcuts()) return text;
  return text.replace(/Ctrl[+＋ ]/g, "⌘").replace(/Key([A-Z])\b/g, "$1").replace(/Digit(\d)\b/g, "$1");
}
function chordName(e) {
  return (
    (primaryModifier(e) ? "Ctrl+" : "") +
    (e.altKey ? "Alt+" : "") +
    (e.shiftKey ? "Shift+" : "") +
    e.code
  );
}
function shortcutTarget(e) {
  if (reservedShortcut(e)) return null;
  const chord = chordName(e);
  return (
    Object.keys(shortcuts()).find((id) => shortcuts()[id] === chord) ??
    (chord === "Ctrl+Shift+KeyZ" ? "redo" : null)
  );
}

const focusActions = {
  effectLine: "音量や効果を線で変える ・ 音量の線 ・ パンの線 ・ 残響の線 ・ ディレイの線 ・ ドライブの線 ・ ローパスの線 ・ フェードイン ・ フェードアウト ・ だんだん消える ・ だんだん大きく",
  pan: "パン ・ 音を左右に振る ・ 定位 ・ ステレオ位置",
  gain: "音量 ・ 音を大きくする ・ 音を小さくする ・ ボリューム",
  openSoundList: "音色を変える ・ 楽器を選ぶ",
  tempo: "速さを変える ・ テンポ ・ BPM",
  bars: "クリップの長さ ・ 小節数",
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
  chordButton:"同じメロディーでも、重ねる音によって響きの明るさや緊張感が変わります。",
};
function commandPalette() {
  const d = $("palette"),
    q = $("commandSearch"),
    list = $("commandList");
  const actions = [...document.querySelectorAll("button[id]")]
    .filter((b) => (!b.closest("dialog:not(.docked)") || ["recoverPanels","resetLayout","deviceSettings"].includes(b.id)) && b.onclick && !b.closest("#steps[hidden],#drumTools[hidden]"))
    .map((b) => ({
      id: b.id,
      title: actionNames[b.id] || (b.id === "bridge" ? b.textContent : b.title) || b.textContent,
      run: () => b.click(),
      disabled: b.disabled,
    }));
  for (const [id,verb] of [["shiftUp","上げる"],["shiftDown","下げる"]]) {
    if (!actions.some(a=>a.id===id))
      actions.push({id,title:"選んだ小節を半音"+verb,run:()=>msg("小節の目盛りを横に引いて範囲を選んでください")});
  }
  if (typeof AudioLanes !== "undefined" && AudioLanes.selectedIndex()>=0)
    actions.push({id:"regionMelody",title:"旋律を音符にする",run:()=>AudioLanes.melody()});
  if (typeof NoteTools !== "undefined") actions.unshift(...NoteTools.commands());
  actions.push({id:"layoutOptions", title:"画面配置を管理", run:() => {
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
      title: "パネル " + (name === "配置の変換" ? "移調・変換" : name === "コンソール" ? "ログ" : name),
      run: () => revealTile(name),
    });
  FinishTools.actions(actions);
  for (const option of $("workspace").querySelectorAll("[data-view]"))
    actions.push({
      title: "画面 " + option.textContent,
      id: "workspace." + option.dataset.view,
      run: () => workspace(option.dataset.view),
    });
  SongTools.commands(actions);
  function drawList() {
    list.replaceChildren();
    const bindings = shortcuts(), query = q.value.toLowerCase();
    let found = false;
    for (const { title, id, run, disabled } of actions) {
      const reference = query === "reference" && id === "panel.ライブラリ";
      const alias = ({
        console:"コンソール ログ・音声機器の復旧", deviceSettings:"音声・MIDI機器 音声機器の復旧",
        link:"共有コピー", unlink:"共有を解除", applyRamp:"適用", feelRoll:"もう一度ふる", bridge:"CLI / MCP を接続",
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
        bringHarmony:"進行を追加", bandEdit:"B案で開く", savePart:"選択成分 WAV",
        suggest:"比較する", copyContext:"更新済み · コピー", stopCodex:"やめる",
        formatDraft:"字下げを整形", saveDraft:"下書き保存", restoreDraft:"退避した下書きを戻す",
        splitFiles:"ソースを分割して ZIP 保存", rescue:"破損した自動保存のソースを取り出す",
        play:"無音 音は鳴りません", metronome:"拍のみ 拍だけ鳴る",
        "panel.ライブラリ":"Mono モノラル Tap 拍に合わせて押す",
        "panel.構成と配置":"SECTIONS セクション",
        "panel.区間・ステム書き出し":"マーカー JSON ↓ マーカーを保存",
        "panel.音源・素材":"FX エフェクト 音量だけ 選んだ小節だけ",
        fx:"tick 目盛 オートメーション",
        feel:"ノリ スウィング クオンタイズ はねる 揺らす グルーヴ",
        chordButton:"和音 コード",
        "panel.配置の変換":"時刻の丸め幅 tick",
        compare:"比較を開始 今の曲を残して聴き比べる", b:"B 変更後", accept:"Bを採用", cancel:"Bを破棄",
        refMoment:"3秒ループ", hearTrial:"変更後", hearOriginal:"元の音",
        revert:"現在の版を再読込 下書きを退避して現在の曲に戻す", validateDraft:"検証のみ", apply:"検証して反映",
        renameSymbol:"参照も改名", extractDef:"共有定義に抽出", retryPlugin:"選択した音源の隔離解除",
        storeDefinition:"現在の状態を定義して参照",useDefinition:"定義を参照",allOff:"全離鍵 すべての鍵盤を離す",
        soundCandidate:"B 候補",soundOriginal:"A 現在"
      })[id] || focusActions[id.replace("focus.","")] || "";
      if (!reference && !alias.toLowerCase().includes(query) && !(title + " " + id).toLowerCase().includes(query))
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
      bind.textContent = bindings[id]
        ? shortcutLabel(bindings[id]).replace(/\b(?:Key(?=[A-Z]$)|Digit(?=\d$))/, "")
        : "キーを割り当てる";
      bind.onclick = () => {
        bind.textContent = "キーを入力　Esc で取消";
        bind.onkeydown = (e) => {
          if (reservedShortcut(e)) return;
          e.preventDefault();
          e.stopPropagation();
          if (e.key === "Escape") {
            drawList();
            return;
          }
          if (
            !/^(Key[A-Z]|Digit[0-9]|Space|Delete|F[1-9]|F1[0-2])$/.test(
              e.code,
            ) ||
            e.code === "F6"
          )
            return;
          const combo = chordName(e);
          if (
            Object.entries(bindings).some(
              ([key, v]) => v === combo && key !== id,
            )
          ) {
            bind.textContent = "割当済み　別のキーを入力";
            return;
          }
          bindings[id] = combo;
          localStorage.shortcuts = JSON.stringify(bindings);
          drawList();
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
      list.querySelector("p button:first-child:not(:disabled)")?.click();
    }
  };
  $("defaultKeys").onclick = () => {
    localStorage.removeItem("shortcuts");
    drawList();
  };
  drawList();
  d.showModal();
  q.focus();
}
