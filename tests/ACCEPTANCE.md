# 仕様書と実装・試験の対応

[製品要件・受け入れ例](../Theorenone-Implementation-Kit/README.md) の番号に対応。試験名は tests 以下の .cjs。判定欄には確認した条件だけを記載する。実機や聴感を含むシナリオ全体の合格判定は別に行う。

## 作る人ができることと、確かめ方

ここが試験の中心。左の行為を、実際の画面を操作して始めから終わりまで確かめる試験だけを挙げる。これらは [core.json](core.json) にあり、途中のpushでも毎回流す。

|作る人ができること|確かめる試験|試験では分からないこと|
|---|---|---|
|鍵盤で弾いて、または叩いて、曲に入れる|play-in、type-play、drum-grid|本物のMIDI鍵盤での遅れと弾き心地|
|和音を選んで置き、リズムを付ける|chord-panel|響きの良さ|
|文で頼み、聴き比べて採用し、戻す|codex-assist、control-live、approval|返ってきた音がかっこいいか。本物のCodexの返事|
|入れた音を手で直す|editor、note-tools|操作の手触り|
|並べて一曲にし、音の大きさを整えて書き出す|arrange-song、finish-song|仕上がりの良さ|
|参考曲の気に入った所を残す|moments、moments-crash|残した所が役に立つか|
|保存、閉じる、落ちる、書き損じがあっても、曲と記録が残る|workflow-ui、save-server、recovery、media-recovery、records、records-drafts、earlier-takes、restore-bars、takes-store、keep-played|本物の停電|

右の列は、試験を足しても分からない。音にして本人が聴く。

試験を書く時は、作る人の行為と、その結果(鳴る音、曲の中身、残ったファイル)を確かめる。関数の中身を偽の画面で動かす試験と、画面の文言を写すだけの試験は、中を直すたびに落ち、使う人の困りごとは見つけないので増やさない。

## 仕様書の番号ごと

|要件|実装箇所（src）|確認できる操作と境界|
|---|---|---|
|R01 手入力|index.html、app.js、selection.js、model.js|editor、selection で空の曲、独立した配置、複数音の編集、Undo。生成結果は編集時に元定義と分離する。比較中に音符の右端をドラッグして長さを変える操作も editor で確認|
|R02 共通の曲データ|language.js、functions.js、pattern.js、model.js、control.js|model、functions、overrides、control。記述言語は実装済み構文に限定。L01〜16 の全構文の網羅保証なし|
|R03 和声|language.js、pattern.js、studio.js|model で度数・進行・ボイシング。和音記号、度数、実音の表示を切り替える。共有配置からの差分は overrides で確認|
|R04 素材|reference.js、analysis.js、import.rs、studio.js|fixtures、comparison、regions、time。原音の選択範囲と手修正を保持。基準音、拍と小節ごとの長短三和音の候補を推定し、parts で低域・打音・中央成分・残差への分離、単音推定、修正、MIDI 書き出しを確認。成分は楽器ごとに完全に分離されない|
|R05 好みの検証|reference.js、assistant.js|preferences、approval。本人が記録した理由と比較用の条件を使う。自動で因果を特定するものではない|
|R06 音源|library.rs、plugin.py、soundfont.rs、instruments.js、synth.rs|palette、studio、instruments、Rust の音色試験。内蔵13種、サンプラー、VST3のレンダーと再利用。soundfont で生成WAVから作った単一サンプルのSF2を読み込みレンダー。市販バンク・Musio多出力・実際のMIDI鍵盤の遅延は実機確認外。生成材料でのVital連続処理は未確認|
|R07 個人データ|reference.js|preferences。ローカルに残したミックス値の検索・比較・削除。別端末への自動同期なし|
|R08 提案|control.js、review.js|review、control。グループの採否、区間移動、比較、再検査。意味上の依存はグループ指定とパースによる検証に依存|
|R09 編集経路|control.rs、control.js、assistant.js、tools/control.mjs|control、approval。外部ファイルは1件の差分。外部セッションに自己承認機能なし。ローカルモデル接続ではミックス、配置、既存の伴奏パターンと進行、内蔵音色を候補にする|
|R10 音響|main.rs、mixer.rs、media.rs、sampler.rs、warp.rs|routing、regions、meters、Rust。metronome で変拍子、区間境界、停止、WAV の一致を検査。バス・マスター挿入前の各トラックのピークは処理後・残響戻り前、マスターはブラウザーの実出力経路で測定。トラック挿入FXの順序・バイパス・再利用を模擬試験。バスとマスターの直列処理、先読みと位置補正は latency で確認。aux センドは組み込み処理で検査。ports でトラック・バス指定、vst-bus.ps1 で2入出力VST3の端子分離・振幅・最終ブロックを確認。市販FXの追加入力とASIOとWASAPI排他の実機での音切れは未検証。直接出力は native.rs、native.py、devices.js|
|R11 交換・復旧|bounce.js、exchange.js、musicxml.js、recovery.js、devices.js|rates、exchange、musicxml、recovery、devices。出力レートと内部レンダーのレートを区別する。機器切断試験は模擬機器を使用|
|R12 画面|workspace.js、commands.js、reference.js、review.js|commands、layout、dock-modes、popout で参考曲の展開、AI入力、楽曲設計と音源のドック、ソース併用、浮動・別窓、配置復元、ログ検索を検査。[画面再編後の回帰試験](VALIDATION.md#画面再編後の回帰試験)のうち、上記4本と preferences、inserts、review、variants、editor は2026-12-25 に Windows の Edge で合格。board は11パネルの同時表示、折りたたみ復元、Code 併用。関連試験は perf、unity/export|

R12 の追加確認は [参考曲の検索](VALIDATION.md#参考曲の検索) と [ツールからの手動比較](VALIDATION.md#ツールからの手動比較) に記載。後者は workspace.js、app.js、commands.js、index.html を対象に editor で確認する。

## 受け入れ例を再確認する順序

|ID|試験と目視確認|
|---|---|
|X01〜03|editor、model、control、functions、overrides で構文エラー前の版、手編集後の同期解除、差分と再同期を確認。Language-Spec.md の6/8例を直接読み、2回目だけ250 ms重なることを確認。全書式での往復は未網羅|
|X04〜05|palette、preferences、model、approval で比較と保護条件を確認。仮説の有用性と聴感は本人の評価が必要|
|X06〜07|review で8小節変更後の位置追従、meters で再生と停止を確認。切替時の聴感や全操作の組み合わせは未検証|
|X08|control で旧版、別トラック、音量・定位、選択行、指定時間外の共有配置、自己承認を拒否|
|X09|preferences で参照除外、記録した版の試聴と削除。保存を許可した版の拍子・発音位置・音域・パート数・密度を比較。同じ曲のミックス変更は100%、変拍子は別評価になることを確認|
|X10〜11|recovery、integrity と Rust の隔離試験。欠落素材の差し替え、取消、破損時の救出、隔離状態の継続。第三者DLLの強制クラッシュは実施しない|
|X12|fixtures、production、rates、exchange、musicxml、unity/export。下記 D16 参照|
|X13〜14|fixtures、editor、devices で推定値と補正、オフラインでの編集・保存・出力。推定した音楽的内容の正答率は未評価|
|X15〜16|approval、control で承認設定の変更、模擬応答待ち、個別Undo、説明だけの依頼を確認|

## D16 の残る判定

- A の代替試験は既存のCC0演奏で、6/8、16トラック、3個のテンポイベント、4バス。指定テーマの新曲、Musioの音色選び、最終ミックスの聴感評価は含まない。
- B はイントロ・ループ・レイヤーのフレーム数とメタデータを自動検査。Unityで無音ステム2本に加え、CC0演奏のイントロとループ16組の読込、ミックス連結後のPCM一致、DSP時刻の予約を確認。境界の振幅差が小さくても音楽的に自然とは限らない。
- D は [実曲試験の記録](VALIDATION.md) にMIDI比較条件を記載。timbre で内蔵ドラムへの差し替えと設定の再読込を確認。再出力した MIDI は音色差し替え前の再出力とバイト単位で一致。元データはピアノ演奏。Sonar の会員プラン選択とその後の実機比較は未実施。


## 製品仕様の個別試験

各行の試験名は tests 以下のスクリプトを示す。利用者の主観や物理機器が必要な項目は自動試験から区別した。

|項目|再現方法と確認範囲|
|---|---|
|T01|chord-edit で言語仕様の進行を6/8に置き、2番目の長さだけを変える。空白・行コメント・ブロックコメントを含む他の文字列の一致を検査|
|T02|editor、selection で音符の入力、長さと位置、複数選択と取り消し。スピーカーからの聴感は対象外|
|T03|model、overrides で進行・度数と手入力音の独立、共有クリップからの別トラックへの影響を検査|
|T04|overrides で6/8の2度目だけを修正し、後続の開始位置と初回の長さを検査|
|T05|model で三連・五連、テンポと拍子の切り替え、発音の前倒し、再解析。微調整は960 PPQの演奏位置へ丸める|
|T06|fixtures、timbre、editor で MIDI の読込、音色変更、音符編集、保存と再開|
|T07|control でトラック・共有先・時間範囲・音符項目を保護。独立行以外に及ぶ書き換えは拒否|
|T08|source-tools でファイルハンドルを模擬。誤った構文、修正、画面との競合を順に検査|
|T09|instruments で実機の Vital 設定を梱包し、新しい識別子で展開。セッションでの有効化後に発音と制御を確認|
|T10|overrides で共有元から削除した音の残存、警告、配置に固定、Undo|
|T11|control で強さだけを許可し、音高の同時変更や古い基準版を拒否|
|T12|reference-formats で WAV と MP3 の拍補正を別方式で再解析し、出力のハッシュが変わらないことを確認|
|T13|inserts で 1,852 サンプルの申告を模擬し、コンソールから42.0 msの詳細へ移動。latency は別途実際のリミッターを使用|
|T14|preview で保存時の出力と同梱音声の一致、改変の検出、再生、存在しないマスター FX の診断。bundle-state で外部からのアクセス拒否と16MB超の設定の復元を確認。soundfont でバンクと保存音声を復元|
|T15|variants で提案2件を比較し、案ごとの採否を維持して弦だけを採用後、一回で戻す。freeze で外部操作中の曲と承認設定の変更も検査|
|T16（以前）|sampler-play で CC0 音声の1秒を鍵盤に割当。MIDI入力イベントを模擬し、試奏前後のソース一致と音声出力の変化を確認。物理鍵盤は対象外|
|T16（現在）|D15-1 に従い、play-in で画面と模擬 MIDI の鍵盤入力と取消を確認。入力オフ、音色の試奏、聴き比べや変更案の確認中は音を追加しない。既存の音声をサンプラーに置いて書き出せる|

## 追加の受け入れ試験

- U03 と U07 は board で個別の拡大・別窓・並べ替え・収納と復帰を検査。discovery で自然な語句から定位への移動、同一箇所の処理前後を波形で照合し、ソース不変を確認。
- L10 は ports で楽器と挿入 FX の端子を指定。instruments で Vital の MIDI バス0から出力0への発音と途中の音量制御を確認。sampler-play と Rust で鍵盤試奏、逆再生、ループ開始・終了、サステインを確認。
- L11 と L14 は media-recovery で同名異内容を除外し、改名した同一素材を照合し、再梱包後に識別情報を維持。
- L13 は modulation でマクロの対応範囲、対象競合、ステップ列を検査。Rust で周波数の中間値と反復点を検査。
- L16 は model で実行されない分岐の単位エラーと行番号、再帰の中断を検査。
- U09 は contrast で4テーマのカラー・グレースケール画像を取得し、ミュートの下線、再生アイコン、ホバー、警告の文字を検査。グレースケール画像は画素も検査。視認性の主観評価は含まない。
- D08 は midi-reference でテンポマップ付きMIDIを範囲試聴・取り込み・取り消し。parts は採譜の強さだけを対象ノートに適用し、取り消しで元のソースと一致することを検査。reference-formats は WAV・MP3 の拍数、強拍、オフセットの補正を再解析後にも確認。

## 詳細仕様からの逆引き

[製品仕様](../Theorenone-Implementation-Kit/MyDAW-Spec.md)・[言語仕様](../Theorenone-Implementation-Kit/Language-Spec.md)・[UI仕様](../Theorenone-Implementation-Kit/UI-Spec.md) の各行は実装の入口と再現試験。番号だけで節全体を合格扱いしない。D16の実曲条件と測定は [検証記録](VALIDATION.md) を参照。試験は tests 下の同名の cjs、実装は src 下のファイル。

|節|実装と確認範囲|試験|
|---|---|---|
|D01|model.js の拍子・テンポ地図、studio.js の基準音価変更。演奏時は四分音符960 tickに変換|time、performance|
|D02|language.js の省略記法、model.js の明示位置と演奏計画|model、source-tools|
|D03|model.js の行置換と selection.js の選択範囲。コメントと個別差分|source-tools、selection、overrides|
|D04|language.js、pattern.js の進行・追従・伴奏|chord-edit、model|
|D05|model.js の共有定義、複製と配置限定の上書き|overrides、selection|
|D06|project.js、library.rs の素材とプロジェクト、参照切れからの復旧|bundle-state、media-recovery、integrity、definitions|
|D07|app.js、recovery.js、control.js の下書き、差分、承認と復帰|recovery、approval、review|
|D08|analysis.js、reference.js の拍・調・コード、低域、打音、中央成分、残差。先頭から最大60秒ずつの区間解析。重音の採譜は単音候補に限定|fixtures、parts、comparison|
|D09|commands.js、workspace.js の操作検索と案内|commands、discovery|
|D10|reference.js、instruments.js の範囲試聴と選択転用|preview、parts、midi-reference、palette|
|D11|control.rs、control.js、review.js の操作APIと採否|control、approval、review|
|D12|import.rs、performance.rs、studio.js の独立シーケンス選択、制御値編集と再出力。圧力とモジュレーションに応答。プログラム変更の追従は内蔵音色群への近似を明示選択|midi-controls、fixtures、Rust単体|
|D13|plugin.py、vst_bus.rs の音源、エフェクト、複数端子、状態復元。実機依存条件はR06参照。複数出力の同時取得は試験プラグイン、複数入力CH割当は模擬ホストで確認|instruments、ports、vst-bus.ps1、freeze、sound-index|
|D14|native.py、mixer.rs、devices.js の出力、メーター、遅延、フリーズ。機器で選べる出力レートと内部素材の44.1kHzを区別|devices、rates、latency、meters|
|D15|warp.rs、sampler.rs、mixer.rs の伸縮・サンプラー・ミックス|regions、sampler-play、routing|
|D16|productionで16トラックを再読込。実際の聴取判断は別途必要|production、fixtures、unity|
|D17|exchange.js、encode.rs、musicxml.js の形式変換。別製品のプラグイン互換性は機種・版に依存|exchange、reference-formats、musicxml、soundfont|
|D18|recovery.js、project.js、tools/package.ps1 の復旧、素材と配布物|integrity、media-recovery、bundle-state|
|D19|control.rs の外部操作、functions.js の生成結果、analysis.js の2方式の打音分離。ONNXは44.1kHzのステレオ波形モデルを別プロセスで実行。学習済みの重みは配布しない|functions、control、parts、separation|
|L01|model.js の language 1.0、ブロック構文と診断|model、source-tools|
|L02|language.js の異名同音、重変化記号、セント、基準周波数。内蔵音源、サンプラー、SoundFont、VST3にセント差を渡す。MPE出力は単一ゾーン15音まで。VST3での発音は受信側依存|model、sampler-play|
|L03|language.js の分数音価・連符。保存時は記法を保持し発音時にtickへ丸める|model、time|
|L04|language.js の同時発音と声部別位置|model|
|L05|language.js のコード表記とボイシング|chord-edit、model|
|L06|language.js の強弱、配置ごとのスウィング・揺れ・グルーヴ、instruments.js の奏法切替|performance|
|L07|model.js の共有・差分とクリップの独立編集|overrides|
|L08|pattern.js の伴奏と打音|model、chord-edit|
|L09|language.js の区間とタイムライン展開|model、time|
|L10|instruments.js の音源選択と sampler.rs の発音|instruments、sampler-play、definitions|
|L11|warp.rs の伸縮と reference.js の区間指定|regions、reference-formats|
|L12|mixer.rs と instruments.js のバス、センド、挿入順。標準処理と外部音源の処理経路を区別|routing、inserts、latency|
|L13|model.js と mixer.rs の補間と周期変調|automation、modulation|
|L14|project.js の素材・パッケージと参照の復旧|bundle-state、media-recovery|
|L15|source-tools.js、control.js の編集適用とレビュー|approval、source-tools、review|
|L16|functions.js の型検査・展開・独立編集|functions|
|U01|workspace.js の作業領域と配置|layout、board|
|U02|index.html、app.js の初期画面と空の曲|editor、discovery|
|U03|workspace.js のドック、全パネル、別窓、復帰|dock-modes、board、popout|
|U04|index.html の配色。採用値はU12と併せて確認|contrast、themes|
|U05|文字密度とウィンドウ幅変更|layout、board|
|U06|app.js、selection.js の選択、移動、取消|editor、selection|
|U07|commands.js の操作候補と案内|discovery、commands|
|U08|commands.js のキー割当と入力欄の扱い|commands|
|U09|ウィンドウ、表示、復元の受け入れ操作|layout、board、recovery|
|U10|テーマ設定の切替と保存|themes、contrast|
|U11|reference.js の比較と好みの記録。作曲支援の有用性は利用者判断|preferences、comparison|
|U12|index.html の操作部と review.js のグループ比較・部分採用|themes、review、approval|

## 試験の材料

各試験が一時フォルダに規則で並べたMIDIと、拍、旋律、和音を合成したステレオWAVを作る。own-songs-model では生成時の表を使って発音と離鍵の時刻、操作、和音、拍と基準音を照合する。作り方は [検証条件](VALIDATION.md#試験ごとに作る曲) を参照。新しい材料による画面試験と外部音源は未確認。

## 毎日の作曲

アプリを閉じて cargo build --release --locked の後に node tests/save-server.cjs で保存先と送信元の制限を確認する。起動中の本体には node tests/save-server.cjs --shared で接続し、書き込みを避けて通信制限のみ確認する。Edge の操作試験は node tests/workflow-ui.cjs で保存と開く通信を受け、本物のダイアログを開かない。自動試験は node tests/workflow.cjs、node tests/model.cjs、cargo test --release --locked を実行する。

1. 各OSで新規、保存、編集、上書き、別名保存を行い、ファイル内容と印を確認する。外部編集・権限不足・取消で画面が残ること。同名、削除済み、未保存の曲を一覧で確認し、.theopack の同梱内容を再読込する。
2. 1/16グリッドで1/4を置く。右端を動かし次の音で同じ長さを確認。移動・伸縮中にEscを押し、離した後も選択、音、履歴を確認。最後の音を消すと案内が戻る。
3. 依頼文で改行、変換、例の選択、Ctrl+Enter、方式の再表示、編集範囲と固定の変更を確認する。
4. ui-flow-2 で空の曲の再生表示、旧語検索と小節限定の音量変更・取消を検査する。1366と980で前後の小節も再生し、変更案と確定後の聴感を比較する。音量と移調を試聴して適用し、対象外が変わらず1回で取り消せること。複数案の一部を外し案名と件数を確認する。
5. ソースを退避して戻し、復元、容量不足を確認する。狭い幅で参考曲の「…」を開き、曲頭・曲末の繰り返し時刻と再生範囲を照合する。旧名「3秒ループ」をCtrl+Kで検索する。

## Codex（0.3.0）

node tests/codex-assist.cjs で送信先、複数案・復旧・Undo、編集中の行移動と競合、保護と範囲、再依頼、異常応答、停止、時間切れ、曲の切替、送信元とヘッダー、記号を含む入力を検査する。偽の Codex は試験用の子プロセスだけで有効になる。

## 起動（0.3.1）

- `cargo test --release --locked` で通常起動の番号固定、headless の番号選択、再試行と上限、待ち受け元の名前・実行ファイル・窓なしの判定を確認する。
- `node tests/run.cjs model save-server codex-assist` と単独の `node tests/save-server.cjs` で、17946番、試験用の保存先、Host・Origin・認証、終了処理を確認する。試験名は指定順。失敗後も続行し、180秒を超えた試験は TIMEOUT とする。
- Windows の GitHub Actions だけで startup-windows.ps1 と native-save.cjs を実行する。通常の番号を別アプリが使う場合の名前と再試行、窓のない前回分の終了と起動、最小化の解除と前面表示、同時起動、試験中の通常起動、実際の保存画面を確認する。終了要求は再確認した個体だけが処理する。

別のPowerShellで $env:THEORENONE_TEST_CODEX='1' を設定し、ビルド済みの .\target\release\theorenone.exe --headless を起動する。node tests/codex-assist.cjs で送信先、複数案・復旧・Undo、編集中の行移動と競合、保護と範囲、再依頼、異常応答、停止、時間切れ、曲の切替、送信元とヘッダー、記号を含む入力を検査する。通常の起動では試験用の環境変数を外す。

## 聴いて選ぶ、並べ替える、残す（0.4.0）

node tests/run.cjs keep-tracks clip-order compare-play voice-audition で実行する。

| 試験 | 確認すること |
|---|---|
| keep-tracks.cjs | 複数指定、手動の固定の維持、解除後の再入力、曖昧な候補、否定文、守ったトラックの変更の拒否、幅980の表示 |
| clip-order.cjs | セクション指定と小節指定の配置、挿入と移動の区別、オートメーションの注意、Esc、1回のUndo |
| compare-play.cjs | テンポと長さが違うA/Bの位置、区間ループと音量の維持、停止中は鳴らないこと |
| voice-audition.cjs | 上下キーでの切り替え、前の音の停止、再生中は鳴らないこと、適用まで曲が変わらないこと、設定の記憶 |

切り替えの雑音と、試奏の聴こえ方は人の耳で確かめる。

## 曲を片付ける、拍に合わせて囲む、細かくずらす（0.17.0）

- `recent-songs` で、「…」の中身、複製した曲へ焦点が移ること、一覧から外して戻すことを確かめる。Rust で、上書きしない、送る間の保存、同名がある時の「戻す」、場所の選び直しを、偽物のごみ箱で確かめる。
- `reference-beats` で、近い拍、Alt、逆向き、短い範囲、3拍子、曲の頭と終わり、速さが不明な曲、遅れて届いた解析を確かめる。
- `chord-model` で、共有していないクリップに普通の音符が入ること、試聴と決めた後の演奏が同じことを、でたらめな1,000例も含めて確かめる。
- `note-tools` でドラムのずれと Esc、`song-tools` で結合した後に隠した音が残ることを確かめる。結合の計算は、でたらめな1,000回でも見る。
- `devices`、`follow-notes`、`play-in` で、二つのスイッチが同じ状態になること、頼みを書いている間の入力、「FX」を開いた後の選択を確かめる。

本物のごみ箱、実機の MIDI 鍵盤、操作感は未確認。

## 響きを線で描き、余韻ごと出す（0.16.0）

- `effect-lines` で、6種類の線を描く、動かす、消す、取り消すこと、線を描き始めただけでは音が変わらないこと、前の版の曲の演奏データが一つも変わらないことを確かめる。Rust で、パンの線が書き出しの途中から始めても同じ音になること、MIDI の CC10 を確かめる。
- `finish-tools` で、途中の区間の余韻、ソロとミュートの一括解除、送りの量、初めの値へ戻す、Ctrl+O、機器の設定、空の曲の案内を確かめる。

聴こえ方は未確認。

## 音符と並びを、手早く動かす（0.15.0）

- `note-tools` で、囲む、足す、オクターブ、マス目に縛られない移動、強さの差と線、三連、拡大、取り消しを確かめる。計算はでたらめな1,000回の編集でも見る。
- `song-tools` で、範囲のループ、端の伸び縮みと隠れた音の戻り、結合、パートの間の移動と複製、並べ替えを確かめる。端の計算はでたらめな1,000回でも見る。パートを消しても足しても並びが保たれることも見る。

操作感は未確認。

## 和音を耳で選ぶ、前の形へ戻す（0.14.0）

- `chord-model` で、候補の順、根の音が全部違うこと、同じ根の仲間、積み方、試聴する音と決めた後の曲が同じになることを、でたらめな1,000例も含めて確かめる。
- `chord-panel` で、候補の切り替え、重ねる、置き換える、決めた後に次の区間へ進むこと、取り消し、上下のキー、4つの配色と幅1366、980の見え方を確かめる。
- `takes-store` で、弾く、保存、変える、前の形を聴く、戻す、アプリを終えて開き直しても一覧が残ることを、本物の記録で確かめる。
- `earlier-takes` と `restore-bars` で、一覧の言い方、聴き比べ、全部と小節だけの戻し方を確かめる。
- Rust の `takes` で、AI案の採用と曲の切り替えの記録、途中で止まった形からの開き直し、壊れた記録、書けない場所、二つ開いて混んだ時、閉じる時の書き切りと時間切れを確かめる。
- `workflow-ui` で、記録に失敗しても、保存できたという知らせが残ることを確かめる。

聴こえ方、本当の強制終了、使い心地は未確認。

## 音を替えて聴き、決める（0.11.0）

- `sound-catalog` で、一覧の重なりと順、効果用の VST3 を外すこと、試した設定の採用と片付けを確かめる。Rust の `recovery_only_reclaims_unlocked_pending_sounds` で、終わり損ねた試聴の設定だけを片付けることを見る。
- `sound-preview` で、速く選び替えたときに前の音が鳴らないこと、再生中の切り替え、取り消し、決定が一回の編集になることを確かめる。
- `sound-panel` で、探す、星、最近、上下のキー、Enter、Esc、決められなかったときの表示を確かめる。
- `choose-sound` で、白紙で楽器を選んで弾き、再生しながら替え、戻し、決め、WAV に決めた音だけが入るまでを画面だけで通す。幅 1366 と 980、4つの配色で、はみ出しも見る。
- `fast-song` で、変わったクリップだけを作り直すことと、でたらめな編集100回の後の並びが、最初から作った並びと同じ HTML になることを確かめる。
- `globals` で、別々のファイルに同じ名前の関数や変数がないことを確かめる。

聴感、音の途切れ、本物の VST3 と SoundFont は未確認。

## 作っている曲の姿が見える（0.9.0）

- `follow-notes` で、鍵盤、パソコンのキー、MIDI、和音、ドラム、Backspace のときに、入った音が見えること、見えていれば動かないことを確かめる。
- `bar-names` で、名前を付ける、変える、外すことと、もう一回、動かす、詰める、写す、貼る、空けるときに名前が付いてくることを確かめる。名前の有無で、鳴らす材料が変わらないことも見る。
- `clip-shape` で、旋律とドラムの絵の形、移調、速度変更、上書き、重なりを確かめ、500クリップの絵を作る時間を前の作り方と比べる。
- `recent-songs` と Rust の `preview_does_not_update_history` で、時刻と内容の表示、空の下書きを消さずに隠すこと、▶で今の曲と一覧の順が変わらないことを確かめる。
- `see-song` で、白紙から旋律を弾き、8小節にして名付け、サビを頭へ動かし、新しい曲から聴いて選んで戻り、WAVにするまでを画面だけで通す。

聴感、弾き心地、実機の MIDI 鍵盤、日本語入力は未確認。

## できた部分を並べて、一曲にする（0.8.0）

- `clip-edit` で、消す、写す、貼る、切る、名前の変更を、共有、移調、速度変更、型、セクション、線のあるクリップで確かめる。
- `range-model`、`arrange-model` で、小節を抜く、動かす、空ける、写す前後の、音、音声、線、テンポ、拍子、マーカー、コード進行を比べる。元へ戻すと元の文と同じになることも見る。
- `range-edit`、`show-notes` で、画面のつまみ方、キー、選択、4つの配色、1366幅と980幅を確かめる。
- `slow-reference` で、50%の長さと波形の周期、残した範囲が開き直しても残ることを確かめる。
- `arrange-song` で、白紙から旋律、ベース、刻みを作り、並べ替え、詰め、切り、WAVにするまでを画面だけで通す。

聴感、遅くした音の質、実機の MIDI 鍵盤、日本語入力は未確認。

## 音を整えて書き出す（0.7.0）

- `live-effects`、`routing` で、再生したままつまみが効くこと、一回の取り消し、A と B の切り替え、出力経路を確かめる。
- `song-volume` と Rust の `song_volume_tests` で、全体の音量が最後の歪みの手前で効くこと、初期値で WAV が変わらないこと、赤い知らせを確かめる。
- `volume-line`、`clip-order` で、点の追加と削除、フェード、クリップとの移動、範囲の外が変わらないことを確かめる。
- `export-tail` で、余韻の長さ、響きのない曲が変わらないこと、区間書き出しの標本数を確かめる。
- `repeat-model`、`repeat-changes`、`repeat-bars` で、端をまたぐ音、オートメーション、テンポ、拍子、マーカー、コード進行を写す前後を比べる。

聴感、実際の外部音源での余韻、実機の MIDI 鍵盤、日本語入力は未確認。

## 弾いて曲を伸ばす（0.6.0）

- `choose-play`、`type-play`、`row-zoom` で、空なら選んだ楽器ですぐ弾けること、音があれば候補を聴いて決められること、黒鍵や高さの切り替え、縦の縮小を確かめる。
- `node tests/run.cjs play-and-extend` で白紙から旋律、Bass、Drums の順に入れる。キックを最後まで広げ、「この4小節をもう一回」で4小節を8小節にし、最後だけスネアを足す。全体と各パートの WAV が16秒で、前後半とも音があることを見る。写真は `THEORENONE_SHOTS=1` のときだけ 1366×800 と 980×800 で残す。
- `node tests/run.cjs old-song` で、音符、ステップの型、共有クリップ、進行、テンポ変化を含む曲の文字が開いたままで変わらず、鳴らす材料と WAV が 0.4.1 の控えに一致することを見る。控えの作り方は `old-song.cjs` 冒頭にある。

聴感、弾き心地、実機の MIDI 鍵盤、日本語入力は未確認。

## 耳で探して曲に入れる（0.5.0）

- by-ear は白紙から鍵盤で6音を入れ、別のトラックで旋律を見ながら低音を置く。区間ループ中にもう1音足し、その場で作った WAV の一部と自分の曲を交互に再生して止める。
- other-parts はほかの音の位置と選択、play-in は鍵盤入力と取消、alternate は交互再生中の編集と書き出し、keep-played は終了後の下書きを確認する。
- PowerShell で `$env:THEO_BY_EAR_SHOTS="1"` を指定して `node tests/run.cjs by-ear` を実行したときだけ、[5場面の写真](../docs/images/by-ear/)を1366×800と980×800で更新する。
- 音の聴こえ方、実機の MIDI 鍵盤、使い心地は未確認。
