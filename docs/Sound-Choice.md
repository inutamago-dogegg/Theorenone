# この音じゃない、と思ったら替えて聴く　0.11.0 事前調査

旋律は気に入っている。音色だけ替え、伴奏と合わせてどちらが好きか耳で決めたい。R06・D13と12月26日の判断から、選択で鳴らし、採用だけを曲に残す。以下は静的調査。4節以降は実装案を含む。行番号は調査時の src/ 基準。

## 1　今のつながり

- 内蔵は model.js:9 の voices。app.js:1435–1447,1574–1634 の voice は未適用の番号を pendingVoice で描画し直す。bindVoiceSample → stopVoiceSample → preview は停止中に単音（instruments.js:913–937、app.js:909–952）。試奏は hearTone → start、適用は applyTone → listening.js:241–254 の applyVoice → changeVoice → update。曲には `instrument "名前"`。空トラックは即適用、外部音源中は選択不可。サンプルの領域は別途 sampler.rs:67,104 の load/trigger が扱う。
- 音源・素材は studio.js:206 の soundPanel。soundBanks → /sf2 → main.rs:669 → soundfont.rs:20–81。登録時に本体と音色名・bank・programの控えを .sf2 と .bank.json に保存。開くたび保管先直下を読み、対になる本体がある控えを集める。発音時は本体を再解析。選択は単音、renderSF は全トラック中の対象音符を音声化し、`vst sf2:bank:program 本体ID 音声ID` と `region 音声ID 0 0 フレーム数` を書く（studio.js:469–557）。
- VST3 は studio.js:97,635–676 の plugin(list) → /plugin → main.rs:685 → library.rs:89 → src/plugin.py:16–26,119–129。呼出しごとに別のPythonでPedalboardの検出分とユーザー用共通VST3フォルダ直下をファイル名で統合。永続一覧なし。楽器と効果が混在し、内部音色一覧は返さない。公開値の parameters も別物（instruments.js:404–498。parameters.js は見当たらない）。手動の素材索引は .vstpreset 等を拾う（instruments.js:1195,1365,1515）。voicePalette は内蔵と自分で登録した localStorage の voiceLibrary のみ（reference.js:1）（同:980–1046）。
- probe、editor、load_preset（ファイルをBase64化）、freeze → render は studio.js:671–790。独自画面は閉じて戻る。save_preset はファイルへ。曲は `vst URL符号化名 設定ID -`。固定時は末尾を音声IDにし、region と追加出力先の vst_return・region も書く。解除は instruments.js:375–389、内蔵へ戻すのは studio.js:391–403,465。制御点は vst_point、端子は vst_ports、受信は vst_receive（instruments.js:473、studio.js:321–347）。
- Windowsの保管先はコード上 %LOCALAPPDATA%/Theorenone/assets。新しいIDごとに .state（raw_state）と .json（名前・版・メーカー・取得できればclassId等）。復元時は名前とclassId等を照合（library.rs:9–24、plugin.py:121–167,233–240）。同梱時は /voice-state/ID からJSON行＋生バイト、取込は /voice-state で別ID（library.rs:33–100、project.js:57–90,224）。
- 通常180秒、編集系3600秒で子を打ち切る。異常終了・時間切れは名前があれば隔離し、再起動後も unblock まで停止。通常の例外応答は別扱い（library.rs:65–88,133–211）。バス指定時はさらに --vst-bus（145秒）へ成分を渡し setState（plugin.py:55–104、vst_bus.rs:311,539）。いずれも待ちの上限で実測値ではない。SF2一覧に固定期限は見当たらない。
- 通常再生とWAVは app.js:617–625,780–835 → prepareInstruments → renderVoices（instruments.js:103,232–355）。有効な未固定音源を順に音声へ置換。音符・設定等で最大32件再利用。900秒は素材長の上限。直接出力は別経路。devices.js:285–315 は曲全体のWAVか鍵盤用設定を渡す。/native/list, open, pulse, stop は native.rs:22–31,71–135 → native.py:22–42。鍵盤用は別の子で設定を読む。子が落ちるとpulseでセッションを外し、終了・エラー通知がなければ切断を返す。

## 2　今と変更後の手数

音符のあるクリップと試す区間を選び、停止中。右の楽器は見え、音源窓は閉じて楽器タブが初期値。クリック、キーの組合せ、連続入力、ダブルクリックを各1手。プルダウンは開く＋選ぶで2手。検索・移動なしの例。待ちは別。変更後は一覧にある各候補とも **楽器 → 行 → この音にする、計3手**。次の候補は1手。再生中も同じ。

- 内蔵は選択2 → 試奏 → 適用の4手。自動の単音では旋律は分からない。試奏は再生を止めて区間頭から。区間に発音がなければ単音。
- 登録SF2は音源 → SoundFontを開く → バンク2 → 音色2 → レンダー → 窓を閉じる → 再生の9手。控えと本体の読込、音声化を待つ。フレーズを聴く前に固定済み。
- VST3本体は音源 → 選択2 → 読込 → 閉じる → 再生の6手。列挙・起動・演奏の生成を待つ。ファイル音色なら読込1を「プリセットを開く → ファイル欄 → ファイルをダブルクリック → プリセット読込」に替え9手。独自画面なら読込1を「音色を編集 → 内部操作n → 閉じる」に替え7+n手。いずれも先に曲が変わる。
- 登録済み音色は音源 → 音色管理 → 保存した音色 → 選択2 → B → 適用の7手。未有効のVST3は有効化でさらに1手。Bは曲を止め、対象だけ最長30秒を生成して待つ（instruments.js:1120–1192）。別窓は通常モーダルで曲に重なる。ドック時は併置でき、閉じる操作は省ける（workspace.js:337–344）。外部画面の重なりは未確認。

## 3　公式説明書で数えた手数

対象選択済み、一覧と次の候補が見え、試聴は有効。以下の「戻る」は曲の設定を戻す追加手数。見本だけなら変更がなく0手。読込後の完全復元は、明記のないものをUndoと推定しない。

- [Live 11 ブラウザとHot-Swap](https://www.ableton.com/en/live-manual/11/managing-files-and-sets/)　音色を選ぶ1手で短い見本。Impulseの枠ならQ → ↓ → Enterの3手で再生中の打音を交換。次は2手。読込前の中止はEsc 1手。読込後にQで連携を切れるが、元の音への復元手数は分からなかった。
- [Logic Pro ライブラリ](https://support.apple.com/en-hk/guide/logicpro/lgcp689ae6e8/12.3/mac/15.6)　パッチ選択1手で適用、弾いて聴くなら計2手。閉じた状態からはライブラリ、カテゴリでさらに2手。同じ分類の元のパッチを選び直すなら1手。編集済みの値まで戻るか、選択だけで曲が鳴るかは分からなかった。
- [Kontakt 7.8](https://docs.native-instruments.com/pdf-guides/kontakt/Kontakt-7-8-manual-english.pdf#page=52) のユーザープリセットと [Komplete Kontrol](https://docs.native-instruments.com/online-guides/komplete-kontrol-manual/en/browser-and-presets.html) の結果欄は各々、クリックで見本 → ダブルクリックで読込の2手。見本でやめれば0手。自分のフレーズでの仮交換、読込後の復元手数はどちらも分からなかった。
- [FL Studio ブラウザ](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/browser.htm)　サンプルをクリックして見本 → 右クリック → 選択チャンネルへ送る、で3手。再生中のSamplerで隣へ直接替えるならShift+↓の1手で適用、直前のファイルへはShift+↑の1手。設定全体の復元と、任意のVST3音色で同じ操作ができるかは分からなかった。

## 4　右欄の流れ

```
曲と再生位置を残す       │ 楽器　現在の音　　詳しい設定
                         │ 名前で探す
                         │ ★ 星を付けた音　　最近使った音
ピアノロールを残す       │ ☆ 音色名　音源名　　　試聴中
                         │ ☆ 音色名　音源名　　　読み込み中 2秒
                         │ ☆ 音色名　音源が見つかりません。再検索
                         │ この音にする Enter　　元に戻す Esc
```

内蔵・登録SF2・VST3本体と取得できた音色を一列にする。星、最近、残りの順で重複を除く。星は試聴せず切替。最近は採用時だけ更新。検索は音源名にも効かせ、該当なしなら検索解除を出す。Mac/Linuxでは非対応のVST3行と毎回の案内を省く。詳しい設定は従来の音源・素材へ。

行か↑↓で停止中はクリップを頭から反復、再生中は位置を進めたまま曲中で交換。待つ間は元の音。失敗理由はその行だけに残し、他へ移れる。無音区間なら「このクリップに音符がありません」。準備中・失敗中は確定不可。Enterで採用、Escで元の設定へ。停止中からなら試聴も止める。採用後はCtrl+Z 1回。

## 5　曲に混ぜずに試す

1. 開いた時の曲の版、対象、割当て、設定ID、固定音声と追加出力、有効化状態を保持。voicePalette の複製と parse を流用（instruments.js:1058–1084,1133–1147）。複製でだけ対象の定義参照を外し、共有定義は残す。元のゾーンと固定音声は追加出力分も除く。通常の素材は残す。候補用に新しいIDで probe / load_preset / editor を行い、試聴許可はその処理だけに渡す。復旧モード・隔離・未承認を迂回しない。
2. **今の再生ノードから一楽器だけは抜けない。** 約2秒の合成済み音声だから、重ねると二重に鳴る。通常再生は live-effects.js:2–55,74–117 と app.js:831–870 を拡張する。対象の音源だけ替えた計画で同じ時刻のミックスを裏で作り、再生中と予約分を短く交差させる。エフェクト・送受信も通す。先読みを候補待ちで塞がない。元のミックスも並走させて戻せるようにする。他の楽器の波形まで不変にするには、トラック別音声を保持し、依存バス以降を再合成する仕組みが要る。直接出力の全曲WAVにも別途、分割転送と予約交換が要る。
3. 選択ごとに通し番号を進め、古い試聴と予約を解除。各非同期処理の後、発音・予約の直前にも版、対象、再生世代、番号を照合。古い成功も失敗も捨てる。Esc・曲変更・閉じる時も失効。リクエスト中断だけでは子の完了を防げない。未採用の一時ファイルは処理終了後に専用領域から回収する。
4. Escは元の設定ファイルを一切書き換えず元の経路に戻す。再生成時は元IDのraw_stateと制御点、端子、ルーティングを使う。読み直せない場合は元音声を保ち理由を示す。外部依存まで復元できるかは未検証。確定時だけ候補の設定を保管し、版を再確認して update(next,true,true) を1回。再生中の計画も同時に採用へ切り替える。Undo用の旧設定・音声は残す。
5. 試聴用計画は再生側だけに渡す。src、model、履歴、下書き、共有の有効化集合には書かない（app.js:58–111,455、recovery.js:12）。保存・同梱・WAVは確定版からのみ作る。共通の request に候補を差し込まない。仮データで遅着順を逆転し、試聴中の保存文・下書き・同梱ID・書出し入力が開始前と一致し、Escと採用後のUndoで旧設定が戻ることを検査する。

## 6　別フォルダで並行する3担当（受け口案）

- 一覧・設定　新規 sound-catalog.js、library.rs、plugin.py、soundfont.rs。listSounds(onBatch) で {key,name,kind,source} の配列を順次渡す。prepareSound(key,token) → Promise<{voice,vst,zones,dispose}>。一覧では全音源を起動しない。列挙不能なら登録済み設定と独自画面への入口を返す。
- 試聴・再生　新規 sound-preview.js、instruments.js、live-effects.js、devices.js、native.rs。beginChoice({track,clip,revision}) → {select(key),commit(),cancel()}。select は準備後に Promise<{key,status,reason}> を返す。番号管理と破棄も担当。
- 右欄・統合　app.js、index.html、workspace.js、studio.js。上の2口を結び、星・最近・キー・確定を担当。重なる app.js の start と update、studio.js の既存窓、スクリプト読込は統合担当だけが編集。再生担当は候補を合成する choicePlan(pass) を提供する。

## 7　使い勝手で決めたいこと

採用後にもう一度替えたい時、Kontaktのように閉じるか、固定したKontaktやLiveの連続交換のように一覧を残すか。残す案を勧める。検索と位置を保ち、採用音を次のEscの戻り先にする。選択で鳴らすことと明示確定は決定済み。

## 8　未検証

- 実VST3が必要。内部音色の列挙可否、独自画面の終了、外部サンプル依存、版違いと再起動後のstate復元、複数出力・遅延・余韻、連打時の負荷、子の異常終了と再有効化。
- このPCでは本人の音源・設定・SF2・保管先を調べない。実際の件数と時間、音切れ・音質、画面の重なり、直接出力、他OSの表示は未確認。アプリ、ワーカー、cargo、試験は未実行。
- 試験の参照先は tests/voice-audition.cjs:43–88（遅着・再生中）、palette.cjs:17–26（比較）、freeze.cjs:10–35（版違い）、bundle-state.cjs:16–23（別ID）、soundfont.cjs:33–38（固定と同梱）、instruments.cjs:15–26（設定）、vst_bus.py:15–28（出力）。
