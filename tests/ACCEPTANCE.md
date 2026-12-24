# 仕様書と実装・試験の対応

[製品要件・受け入れ例](../Theorenone-Implementation-Kit/README.md) の番号に対応。試験名は tests 以下の .cjs。判定欄には確認した条件だけを記載する。実機や聴感を含むシナリオ全体の合格判定は別に行う。

|要件|実装箇所（src）|確認できる操作と境界|
|---|---|---|
|R01 手入力|app.js、selection.js、model.js|editor、selection で空の曲、独立した配置、複数音の編集、Undo。生成結果は編集時に元定義と分離する|
|R02 共通の曲データ|language.js、functions.js、pattern.js、model.js、control.js|model、functions、overrides、control。記述言語は実装済み構文に限定。L01〜16 の全構文の網羅保証なし|
|R03 和声|language.js、pattern.js、studio.js|model で度数・進行・ボイシング。和音記号、度数、実音の表示を切り替える。共有配置からの差分は overrides で確認|
|R04 素材|reference.js、analysis.js、import.rs、studio.js|fixtures、comparison、regions、time。原音の選択範囲と手修正を保持。基準音、拍と小節ごとの長短三和音の候補を推定し、parts で低域・打音・中央成分・残差への分離、単音推定、修正、MIDI 書き出しを確認。成分は楽器ごとに完全に分離されない|
|R05 好みの検証|reference.js、assistant.js|preferences、approval。本人が記録した理由と比較用の条件を使う。自動で因果を特定するものではない|
|R06 音源|library.rs、plugin.py、soundfont.rs、instruments.js、synth.rs|palette、studio、instruments、Rust の音色試験。内蔵13種、サンプラー、VST3のレンダーと再利用。soundfont で既存演奏から作った単一サンプルのSF2を読み込みレンダー。市販バンク・Musio多出力・実際のMIDI鍵盤の遅延は実機確認外。Vital連続処理はメモリー出力で検証|
|R07 個人データ|reference.js|preferences。ローカルに残したミックス値の検索・比較・削除。別端末への自動同期なし|
|R08 提案|control.js、review.js|review、control。グループの採否、区間移動、比較、再検査。意味上の依存はグループ指定とパースによる検証に依存|
|R09 編集経路|control.rs、control.js、assistant.js、tools/control.mjs|control、approval。外部ファイルは1件の差分。外部セッションに自己承認機能なし。ローカルモデル接続ではミックス、配置、既存の伴奏パターンと進行、内蔵音色を候補にする|
|R10 音響|main.rs、mixer.rs、media.rs、sampler.rs、warp.rs|routing、regions、meters、Rust。metronome で変拍子、区間境界、停止、WAV の一致を検査。バス・マスター挿入前の各トラックのピークは処理後・残響戻り前、マスターはブラウザーの実出力経路で測定。トラック挿入FXの順序・バイパス・再利用を模擬試験。バスとマスターの直列処理、先読みと位置補正は latency で確認。aux センドは組み込み処理で検査。ports でトラック・バス指定、vst-bus.ps1 で2入出力VST3の端子分離・振幅・最終ブロックを確認。市販FXの追加入力とASIOとWASAPI排他の実機での音切れは未検証。直接出力は native.rs、native.py、devices.js|
|R11 交換・復旧|bounce.js、exchange.js、musicxml.js、recovery.js、devices.js|rates、exchange、musicxml、recovery、devices。出力レートと内部レンダーのレートを区別する。機器切断試験は模擬機器を使用|
|R12 画面|workspace.js、commands.js、review.js|commands、layout、perf、unity/export。8ワークスペース、左右ドック、浮動パネル、Codeとの上下分割、配置保存、ログ検索。board で13パネルの同時表示、折りたたみ復元、Code 併用を確認|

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
|T16|sampler-play で CC0 音声の1秒を鍵盤に割当。MIDI入力イベントを模擬し、試奏前後のソース一致と音声出力の変化を確認。物理鍵盤は対象外|

## 追加の受け入れ試験

- U03 と U07 は board で個別の拡大・別窓・並べ替え・収納と復帰を検査。discovery で自然な語句から定位への移動、同一箇所の処理前後を波形で照合し、ソース不変を確認。
- L10 は ports で楽器と挿入 FX の端子を指定。instruments で Vital の MIDI バス0から出力0への発音と途中の音量制御を確認。sampler-play と Rust で鍵盤試奏、逆再生、ループ開始・終了、サステインを確認。
- L11 と L14 は media-recovery で同名異内容を除外し、改名した同一素材を照合し、再梱包後に識別情報を維持。
- L13 は modulation でマクロの対応範囲、対象競合、ステップ列を検査。Rust で周波数の中間値と反復点を検査。
- L16 は model で実行されない分岐の単位エラーと行番号、再帰の中断を検査。
- U09 は contrast で4テーマのカラー・グレースケール画像を取得し、ミュートの下線、再生アイコン、ホバー、警告の文字を検査。グレースケール画像は画素も検査。視認性の主観評価は含まない。
- D08 は midi-reference でテンポマップ付きMIDIを範囲試聴・取り込み・取り消し。parts は採譜の強さだけを対象ノートに適用し、取り消しで元のソースと一致することを検査。reference-formats は WAV・MP3 の拍数、強拍、オフセットの補正を再解析後にも確認。
