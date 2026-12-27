# 0.13.0　叩いたノリを残すか、そろえるか、耳で決める

[製品目標](../Theorenone-Implementation-Kit/Theorenone-Implementation-Spec.md#part-01)に沿い、好きな刻みのどこに惹かれたかを、同じ伴奏で叩き方だけ変えて探り、別の場所にも応用できるようにする。[七回目](Walk-7.md)の8音は自動操作の例。50msを補正値にはしない。[依頼](tasks/feel.md)どおり初めはそろえ、聴いて選んだ時だけ配置に保存する。以下は実装前の契約。行番号は調査時の src/ 配下。

## 1　定番の操作

対象選択済み、該当パネルと必要な素材が見える状態から各列を独立に数えた。メニューを開く・選ぶは各1、ドラッグ・ショートカットは各1。公式手順からの集計で実測なし。揺らす＝発音時刻をランダムに散らす。

|公式説明|そろえる|はねる|揺らす|再生中／戻す|
|---|---|---|---|---|
|[Live 12](https://www.ableton.com/ja/live-manual/12/using-grooves/)|ストレート素材をドロップ→Quantizeで2|スウィング素材をドロップで1、Timing調整で計2|素材→Randomで2|即時。Velocityも独立。コミット前は外せる|
|Logic [リージョン](https://support.apple.com/ja-jp/guide/logicpro/lgcp47452db8/mac)・[詳細](https://support.apple.com/ja-jp/guide/logicpro/lgcp35029a2b/mac)|開く→音価で2、詳細→Q-強さまで4|同じメニューでSwing A〜Fを選び2、音価設定済みならQ-スウィングで1|未確認|再生・録音時に反映、オフで原位置|
|FL Studio [ピアノロール](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/pianoroll_menu.htm)・[Quantizer](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/pianoroll_qnt.htm)・[Rack](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/channelrack.htm)|開始だけShift+Qで1。標準テンプレート設定済みならAlt+Q→Start time→Acceptで3|RackのSwingで1（Channel Swing有効時、全体に作用）|未確認|操作中の即時反映は未確認。Accept後Ctrl+Z、Swingは0へ|

現行は変換→入力→適用の最低3手。新案はノリ→ドラッグの2手、開いた後は1手。曲全体へ一律に掛けず配置ごとに聴き比べる。

## 2　現在の通り道

- language.js:169–218、model.js:1493–1502 で音価と括弧内の vel、cents、offset（±2000ms）を読み書き。配置の offset は小節内の位置で別物（model.js:665–715）。language.js:599–669 の個別上書きにも数値列がある。
- language.js:396–468 の placedNotes は逆順→quantize→groove×blend→8分swing→factor・切り詰め・反転移調・強さ→seed由来の時刻、強さ、長さの揺れ。model.js:1176–1189,1274–1278,1342–1361 で演奏へ集め、offsetMsと時刻揺れの和をテンポ表で開始・終了の両方に加算してtickへ戻す。元の位置と長さはscoreStart/scoreLen。
- app.js:645–655 → MIDIはplanを直送、WAVはbounce.js:84–99,142–152で同じplanから範囲・余韻を処理。main.rs:46–56,130–143,302–362,416–433,495–505 は確定済みstartとlenをMIDI/MPEのオン・オフ、WAVのサンプル位置に使う。performance.rs:32–42 は演奏制御の時間変換。Rustでノリを再計算しない。
- import.rs:62–107 → app.js:384–422 はMIDI時刻を四分960へ丸め、オン・オフから位置と長さを復元。書き出した結果は残るが元の目盛りやつまみは推定しない。再編集には曲の文を使う。

## 3　押した時刻

PCはapp.js:1941→listening.js:398–410のkeydown、画面鍵盤とドラムパッドは同じpointerdown→press（383–393,461–470、キー操作のclickは別経路）。外部鍵盤はdevices.js:20–53,68のMIDI Note On。現在はいずれもplayInで画面更新時のtick（app.js:1029）をsnappedで配置内へ戻し、最寄りに丸める（listening.js:188–192,325–349）。PCとMIDIだけ離すまでのctx.currentTime差で長さを決め、パッドは指定長。停止中の順入力は従来どおり。

押下イベントのtimeStampを試聴開始前に採取し、playInの第5引数に渡す。同じ時間原点の有効な値だけ使い、欠落時は受信時のperformance.now()。[Web Audio](https://www.w3.org/TR/webaudio/#dom-audiocontext-getoutputtimestamp)の有効な出力時刻対があれば contextTime + (eventMs − performanceTime)/1000。なければ ctx.currentTime + (eventMs − performance.now())/1000 − baseLatency − outputLatency。前者には引かない。後者は音声処理からホストまでとホストから出力までの推定秒数を各一度だけ引く。非有限・負・未提供・0は各0、推測で埋めない。入力機器・無線・人の反応・推定誤差は残る。押下時の再生区間とテンポ表で曲時刻へ変換し、離した時に位置を取り直さない。

従来の丸め位置を維持。補正時刻をfactorで割ったローカル位置との差を符号付き整数にする。ループは折返し前の同じ周で差を取り、末尾へ丸めた時だけ保存位置を0にする（長さ3840、時刻3820なら0と−20）。早打ちは負。半目盛りを超えたら隣の目盛りへ音を飛ばさず残差だけ±半目盛りに制限し「弾いたずれを短くしました」。再生開始前の入力は従来どおり対象外。補正で頭を越えた分は保存し、発音時だけ制限。

## 4　曲の文

音符に played（四分の1/960単位、符号付き整数±20000000、既定0）を追加。120→60 BPMで48は25→50msとなり拍との比が保てる。固定ms案はテンポで比が変わるため手動offset専用。0は出力せず、overrideは従来のcentsまでを埋めた後に非ゼロ時だけ第7値を追加。

以下は同じトラック内の例。共有する音符と各配置を分ける。

~~~text
clip beat {
  bars 1
  at 0/8 C3:1/8(vel=96)
  at 1/16 C3:1/16(vel=72)
  at 1/8 D3:1/8(vel=90,offset=5ms,played=-48)
}
at bar 1 use beat
at bar 2 use beat tight=0 bounce=40 division=16
at bar 3 use beat tight=50 scatter=30 roll=7
at bar 4 use beat borrow=Kit%2Fhat feelMap=0,-12,0,18
~~~

配置の整数は tight=100、bounce=0、scatter=0（各0〜100）、division=8（8/16）、roll=42（uint32）。borrowはencodeURIComponentした「パート名/クリップ名」、feelMapは1〜96個の±120tick整数で必ず対。未指定は借用なし。新規の既定値は省略。未編集の行・空白・明示済み旧既定値は保持し、変更キーだけ差し替える。未知・重複・範囲外は行付きエラー。旧版は新しい音符オプションや配置キーを読めない（language.js:186–195、model.js:694–700）。新記法を使った曲は旧版での再保存不可。

## 5　鳴る位置

新指定なしでplayedが効かない配置は旧経路をそのまま通す。新経路はplacedNotesの409行後、431行の速さ換算前に以下を挟む。旧grooveと旧swingは元の順で基準位置に適用し、同種の新指定がある間だけ対応する旧効果を休止する。

1. 逆順・旧丸め後の目盛りをgとする。基準位置に played × (100−tight)/100 を加える。後ろからでも早遅の符号は保つ。
2. d=3840/division(8分は480、16分は240)。gが奇数番のdの倍数なら d×bounce/200 遅らせる。三連など格子外は動かさず、変拍子でもクリップ先頭から数える。借用は round(g/240) % 配列長 の値を足す。
3. 散りは各音の位置±24tick、強さ±8をscatter/100倍。下式のiは元の音符配列の添字、kは位置0・強さ1。周回、移動、部分再生で振り直さない。散り方を変えるでrollを1増やしuint32で循環。

~~~js
let x = (roll ^ Math.imul(i + 1, 0x9e3779b1) ^ Math.imul(k + 1, 0x85ebca6b)) >>> 0
x = Math.imul(x ^ (x >>> 16), 0x7feb352d)
x = Math.imul(x ^ (x >>> 15), 0x846ca68b)
const signed = ((x ^ (x >>> 16)) >>> 0) / 2147483648 - 1
// 各差分は Math.round(signed * 上限 * scatter / 100)
~~~

4. 合計位置と同じだけ終端を移し、factor換算して丸める。移調・反転は既存どおり、強さ倍率後に散りを加え1〜127。旧揺れは従来の乱数消費順を維持。最後にoffsetMs＋旧timingを秒で一度だけ加える。新scatter指定中は旧timing/strengthを休止、durationは維持。
5. 元の開始が切断点以後なら出さない。新効果の先走りは通常配置なら前小節も可、曲頭では0、区間ループでは反対端へ循環。trim/loopの末尾は最終tickまでに開始、終端をstopで切り最低1tick。通常の余韻はplan.endを延長。同音も独立保持し、同一MIDIチャンネルの重なりは受け手により短くなるため自動結合しない。

借用時だけlanguage.js:378–395の16分ごとの平均を、元音符のstartでセルを選びplayed込みの差で採る。空セル0、全音なしは選択不可。配置効果を参照せず値を複写するので自己・相互借用でも循環しない。改名・削除後も保存名と値を保持し「取得時のノリ」と表示。再選択で更新。

## 6　画面と試聴

index.html:2322のグリッド横に「ノリ」。押すと通常レイアウト内に1366幅で横一段、980で二列二段。曲とロールを下へ押し、重ねない。閉じて選択・スクロールを維持。

- 「弾いたまま ←→ そろえる」「はねる　8分／16分」「ばらつき　散り方を変える」「ほかのクリップのノリを借りる　なし／パート・名前」。ずれなしは「再生しながら弾いた音がありません」。複数では異なる項目だけ「混在」、触れた項目だけ全対象へ。tightはずれのある配置のみ。対象なしは「クリップを選んでください」、書けない配置を含めば「このクリップは変更できません。別のクリップを選んでください」。
- ドラッグ開始で原文・選択・再生状態を固定。移動／候補へのポインタ・キー移動は一時試聴、離す／候補決定で一括更新1回。候補から離れたら元へ。Esc、捕捉喪失、選択変更、失敗は書かず復帰。停止中は主選択の区間を繰り返し、終了時に停止・元位置へ。再生中は曲の現在位置で差し替え、再スタートしない。
- sound-panel.js:62,142,180、sound-preview.js:58–101,215の取消・採用の流れとlive-effects.js:28–46,94–152の音声差し替えを使う。音色専用の行置換・空の時の見本音・soloの開始位置抽出は流用しない。競合する試聴を先に解除し、遅れた結果は世代番号で捨てる。
- studio.js:2099–2152 の変換には高さtranspose、速さ（scaleは長さ%のまま、表示は10000/scale %）、強さvelocity、上下反転invert（中心は音名）、後ろからreverse（チェック）だけ。リセットもこの5項目だけ。旧quantizeはノリ内「以前の音のそろえ方」（音価／独自／解除）、swingは旧8分、groove/blendは取得済みの型と適用率、timing/strength/durationは以前の揺れ、seedはその散り方として保持。旧値を勝手に新しい一つの値へ換算しない。旧効果は個別に解除可。新しいはねる・借用・ばらつきを初めて確定する時だけ対応する旧キーを外す（durationとそのseedは保持）。数値の内部単位入力は廃止。
- app.js:1794–1811の絵だけ実発音位置・長さを配置内座標に戻す。data-row/data-hitは元の音符を指し、押した絵から選択・削除、端から伸縮、移動は押下点からの差を元の目盛りへ加える。空白は従来の床丸めでplayedなし（1817–1854,1891–1926）。ドラッグ中も表示差を保つ。show-notes.js:16,41のスクロールは描画後の箱、他パートはapp.js:1683–1695のplan位置を二重変換しない。

## 7　並行実装の契約

ページ共通名はAの FeelModel、Bの FeelPanel だけ。以下は型を示す擬似コード。AはDOM不要、Bは読み込み時にAを呼ばない。単独開発時は同じ型の試験用代役を各自の試験内に閉じる。

~~~ts
type Ref = {ti:number, pi:number} // 同じparse結果のtracks[ti].places[pi]、0始まり
type Take = {borrow:string, feelMap:number[]} // 名前は復号済み
type Values = {tight:number,bounce:number,division:8|16,scatter:number,roll:number,take:Take|null}
type Patch = Partial<Values> // take:nullで解除。未指定は維持
type Box = {start:number,len:number} // 配置内tick、描画専用
type Session = {source:string,song:ReturnType<typeof parse>,refs:Ref[]}
// A  songはsourceの解析済み結果。省略時だけparse
FeelModel.open(source:string,refs:Ref[],song?):Session
FeelModel.read(s:Session,r:Ref):{values:Values,legacy:Record<string,number|number[]>,hasPlayed:boolean}
FeelModel.capture(s:Session,ti:number,ci:number):Take // tracks[ti].clips[ci]
FeelModel.write(s:Session,patch:Patch):string // 原文基準、全件成功か例外
FeelModel.preview(s:Session,patch:Patch):{plan:Session["song"]["plan"],boxes:Map<string,Box[]>}
FeelModel.boxes(song,r:Ref):Box[] // clip.notes順、先頭周。previewのキーは ti+"/"+pi
FeelModel.record(at:number,grid:number,step:number,period:number|null):number // ローカルtick→played
// B
FeelPanel.bind():void // DOMContentLoadedで一度
FeelPanel.paint(layer:HTMLElement,song,r:Ref,notes,unit:number):void // 元のDOM生成直後に呼ぶ
FeelPanel.begin(refs:Ref[]):void
FeelPanel.listen(patch:Patch):Promise<void>
FeelPanel.end(commit:boolean):Promise<void>
~~~

旧解除はPatchに clearLegacy?:("quantize"|"swing"|"groove"|"jitter")[] を追加（grooveはblend込み、jitterはtiming/strength/duration/seed）。openで重複を除き先頭を主選択にする。空・範囲外・別原文・書けない配置（暗黙、section、holdブロック）・不正値・空の借用元は Error に code=EMPTY/REF/STALE/LOCKED/VALUE/NO_NOTES と日本語message、該当時rowを付ける。部分書込みなし。切断で鳴らない音のBoxは元座標で薄く表示するため muted?:true を付ける。

呼出順は begin→open(src,refs,model)→各read→必要時capture→listenで最新patchをフレームごとにpreview→絵と音を更新。毎回開始時からの累積patchを渡す。end(true)はsrcとmodelの同一性を再確認→write→差があればupdate(next,true,true)一回（app.js:58）→再生中はadopt(previousPlan)。end(false)と例外は一時音・絵を破棄し履歴0。非同期失敗時も元の曲を再生する。

|担当|変更箇所と境界|
|---|---|
|A 書式・音|新feel-model.js。language.jsの音符読取・placedNotes・overrideText、model.jsのparse・emit・時刻確定・音符出力、studio.js:2089 placeTextのみ。既存planに編集用属性を漏らさず、配置→音列と元音→Boxは別索引にする|
|A 入力・保存|listening.jsのpress/typePlay/playIn/snappedと比較キー481、devices.jsのmidiMessage。clip-edit.js:2,81、repeat-model.js:2,52,131、range-model.js:306–329、restore-bars.js:78–93、song-changes.js:92–140の複写・比較。control.js:22,389とassistant.js:346,426,523の変更検査・音符比較。tools/control.mjs:16–22とtools/theorenone.py:8の既存行差分を利用、通信形式変更なし|
|A 読込|index.html:2437–2441のlanguageより前にfeel-model、main.rs:730–737のTAKE_WORKERにも先頭追加、766付近でembed。Rustの演奏・書出し形式は維持|
|B 欄・音の切替|新feel-panel.js、index.html:2322と2496–2498（sound-panel→app→feel-panel）、main.rs:814付近のembedのみ。studio.jsのtransformPanelのみ変更し既存配置を保持。live-effects.jsのaudition/adoptとsound-preview.jsの停止中ループ処理を接続|
|B 描画|app.jsのdraw/select/syncPartsは無変更。pianoの1811直後だけでFeelPanel.paint($("noteLayer"),model,{ti,pi},gridNotes,unit)を呼ぶ。ドラッグ差はCSSのtranslateで維持。song-lanes.js:26,99とclip-shape.js:4,11で対象の絵だけ更新、show-notes.jsは既存の箱を利用|

## 8　実装後の合格条件

|試験|見るもの|
|---|---|
|旧版固定資料|0.12.0で保存した通常・旧全変換・テンポ境界・共有・切断のplanを深い一致、同一内蔵音源・レート・範囲のWAVをバイト一致。playedなし／0は音符文字列一致。無操作writeは全文一致|
|編集と復帰|複製・貼付は差と型を保持、共有先のつまみだけ独立。「もう一回」は各周同じ散り。範囲移動・分割で残差を焼き込まず、テンポ半減で拍差の秒数だけ倍。AIの別項目変更で消えず、採用と取消は各一回。小節だけ戻すと外側不変、100%で音が同じでも残差だけの変更を一行の違いに出す|
|時刻と出力|4入口で前後・半目盛り・継ぎ目・遅延0/欠落/出力時刻対を固定時計で比較。previewと確定planの一致、MIDI再読込でオン・オフ、WAVで打音のサンプル位置、同音・変拍子・途中切断・速度変更を確認|
|負荷と画面|tests/long-song.js:4–13の32×50配置、200小節、51200音。ドラッグ中1フレームに単独1配置32音、複数N配置32N音だけ再展開。全曲parse、全体draw、履歴追加は0回。確定時だけ全体更新1回。音声チャンク再描画時間は別計測。1366/980で曲の可視性、当たり、Esc、再生位置と聴感を実機確認|

今回は設計のみ。tests/globals.cjs:1–16は現行構成で通過。上記回帰・画面・音・速度は未検証。

## 9　本人判断までの仮採用

- D-F01　置き直した。聴こえていた位置(音の遅れを引いた位置)を一番近い目盛りへ丸めるので、ずれは半目盛りを超えない。遅れの大きい機器で一つ後ろの目盛りへ入ることもなくなった。
- D-F02　追従リンクより取得時の複写。削除に強いが更新は再選択が要る。
- D-F03　浮く窓より折返す欄。曲を隠さない分だけ縦の表示量が減る。
- D-F04　複数停止試聴は全選択範囲より主配置の区間。待ち時間は短いが離れた配置は別途聴く。
- D-F05　旧値の自動換算より旧効果を保持して操作時に交代。以前の揺れの内訳は一つのつまみでは再現できない。
