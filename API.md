# ローカル操作API

## 楽器の指定

曲の文と AI・CLI では英語名を使う。例は `instrument "Piano"`（ピアノ）、`instrument "Finger Bass"`（指弾きベース）、`instrument "Drum Kit"`（ドラムキット）。一覧は [model.js の recordedVoices と voices](src/model.js) を参照。画面の検索には日本語名・英語名・種類を使える。

- Note の `voice` は 0〜12 が従来の Keys、Sine、Pad、Bass、Strings、Brass、Flute、Guitar、Bell、Koto、Shakuhachi、Taiko、Drums の順。`Grand Piano` は Keys の別名。
- 13〜140 は FluidR3 GM のプログラム番号（0〜127）に13を足した値。MusicXML の midi-program は1始まりなので12を足す。
- 141〜148 はドラムセット。MIDI チャンネル10のプログラム 0、8、16、24、25、32、40、48 の順で、該当しなければ141。
- 画面は `POST /sounds` の `recorded` が false なら代替音の使用を知らせる。曲の英語名と番号は保持する。

## 接続

アプリのAI編集の「詳しい設定」にある「ほかのAIからこの曲を編集」で「つなぐ」を押し、セッション値を呼び出し元だけの環境変数 THEORENONE_SESSION に設定する。接続中は曲のソースと元MIDI情報が取得できる。認証値をソース、共有ログ、プロジェクトに保存しない。

- Python 3 は標準ライブラリのみで使える。リポジトリ直下から `python tools/theorenone.py` で現在の版を取得する。JSONファイルを引数に指定して任意の操作を1件送れる。
- Node.js は `npm ci` の後、`node tools/control.mjs` で状態取得。JSONファイル指定に加えて外部ソースの検査と提案に対応する。
- MCP は `npm run --silent mcp` を標準入出力で接続する。ツール名は theorenone_ と操作名を連結したもの。
- HTTP は 127.0.0.1 のポート17846。POST /control/run に X-Theorenone ヘッダーの値 1 を付け、UTF-8のJSONで token と data を送る。data が操作本体。1回につき1要求、最大16 MB。応答待ちの上限は8秒。HTTPエラーまたは応答JSONの error を検査する。応答がない場合は inspect で現在の版を確認し、二重適用を避ける。

## 返事が切れたとき

`propose`、`unfreeze`、自動反映中の `undo` と `redo` は任意の `request` を受け付ける。全曲を通じて一意な UUID を生成し、初送の `time`（Unix ミリ秒、任意）と元の JSON を手元に残す。番号は英数字と `-_.` の1〜128文字。鍵や曲名を使わない。番号なしの操作は従来どおり。

例えば次の内容を edit.json に入れ、版と番号と時刻を置き換える。

```json
{"method":"propose","base":"inspectで得たrevision","request":"be33c9e1-9580-4a83-a7ec-f7774d2c1911","time":1798358400000,"changes":[{"line":1,"before":["tempo 120"],"after":["tempo 100"],"purpose":"テンポを聴き比べる"}]}
```

```sh
node tools/control.mjs edit.json
node tools/control.mjs --status be33c9e1-9580-4a83-a7ec-f7774d2c1911 1798358400000
```

HTTP は同じヘッダーと接続キーで POST `/control/run` に `{token,data,request,time}`、POST `/control/status` に `{token,request,time}` を送る。run は data 内の番号と時刻も読める。MCP の上記4操作でも指定できる。

- `status: "applied"` は受付済み。stamp は受付時の版、result は元の返事。pending が true なら比較案として受け付けたことを示し、後の採否は表さない。同じ番号・内容の再送は比較中も採否の後も元の返事を返す。base を含む内容を変えて番号を再利用すると断る。
- `not_applied` は照会時点でまだ確定していない。再送するなら元の JSON をそのまま使う。
- `unknown` は記録がない、古い、読めないなどで判定できない。時刻を省くと未登録番号は判定できないことがある。通信失敗も含め、結果が分からない場合は曲を確認してから判断する。

記録は下書きで共有し、追加時に最長30日・256件・256 KiB の範囲に整理する。旧版で下書きを書き直すと番号が失われることがある。

## 値を変えずに検証する例

次の例は先頭行が tempo である場合に限り、変更候補を検査する。実際に反映するには validate を propose に置き換える。自動反映中でも preview=True は比較画面で保留する。

```python
from tools.theorenone import call

state = call("inspect")
line = state["source"].splitlines()[0]
if not state["comparing"] and line.startswith("tempo "):
    change = dict(line=1, before=[line], after=["tempo 100"], purpose="テンポの比較")
    print(call("validate", base=state["revision"], changes=[change]))
```

## 操作一覧

inspect と export_status 以外は、直前の inspect で取得した revision を base に渡す。変更が競合したときは現在の source と scope を取り直して差分を作り直す。

|method|入力と動作|
|---|---|
|inspect|source、revision、approval、scope、comparing、selection、position、notes、methods を取得。比較中の source は確定版|
|validate|changes の構文、編集範囲、保護条件を検査する|
|propose|同じ検査を経て、承認ありなら候補、承認なしなら1回のUndoで戻せる変更にする。preview が真なら保留する|
|compare|side に A または B を渡して比較。候補の採用・破棄と権限変更は画面から行う|
|transport|tick で移動。play の真偽で再生・停止。音声出力の初期化には画面での操作が必要|
|undo、redo|自動反映モードで許可範囲内の履歴を1段移動する|
|export|現在の曲から書き出しを開始し id を取得。引数は下表を参照。保存先はブラウザーの設定による|
|export_status|直近の処理の state、completed、total、files、失敗時の error を取得。done はダウンロードへの引き渡し完了を示す|
|export_cancel|id が一致した実行中の書き出しを処理の区切りで中止する|

changes は元の版を基準とする1〜500件の配列。各要素は1始まりの line、置換前後の行配列 before と after、目的を示す purpose、任意の group を持つ。挿入は before が空、削除は after が空。複数行にまたがる変更は同じ group でまとめて採否を連動できる。行番号は大きい順に処理される。

**export の引数**

|引数|値|
|---|---|
|`base`|直前の inspect の revision。中止時は export_cancel に base と処理の id を渡す|
|`rate`|44100（既定）、48000、88200、96000 Hz。MP3 は 48000 以下|
|`from`、`to`|rate に応じた整数のサンプル番号。既定は曲頭の 0 から曲末まで。0 ≤ from < to ≤ 曲末。to は含めない|
|`stem`|−1 は全体（既定）、−2 は全トラックを個別に出す。個別指定はトラックが 0 始まり、使用中のバス番号 n は −2−n|
|`formats`|wav、flac、mp3、ogg、aiff、aac、m4a から選ぶ配列（1〜7 件）。既定は `["wav"]`|
|`dry`、`tail`|それぞれ true でミキサーの FX とバスを通す前の音を出す、余韻を付ける。既定はどちらも false|
|`game`|true で全体と各トラックをゲーム用 ZIP にまとめる（400 MB まで）。stem は −1、formats は `["wav"]`、dry は false にする|
|`intro`、`master`|game が true の時だけ使う。intro は曲頭から from の手前までを追加。master は全曲 WAV と確認用 MP3 を追加（48 kHz 以下、FFmpeg または Windows の MP3 変換器が必要）。game、intro、master の既定は false|

### 比較案と許可範囲

`propose` は通常の `changes` と同じ基準版に対する `alternatives: [{name, changes}]` を最大7件追加できます。複数案のときは比較を開き、採否は案ごとに維持します。同じ `group` の操作はまとめて切り替わります。複数案を渡す場合は全案を検査します。古い版や範囲外の案が一つでもあれば曲を更新しません。

`inspect.scope.noteField` は velocity、pitch、length、start のいずれかです。時刻範囲は `range` の tick で、開始を含み終了を含みません。独立した音符行の指定項目に限って更新できます。共有配置も検査します。


### 外部音源のフリーズ

`freeze` と `unfreeze` は `base` に inspect で取得した revision、`track` に対象のトラック名を指定します。`preview: true` で比較を要求できます。freeze はすでに有効化された外部音源を対象にジョブを開始します。`freeze_status` で直近の id、state、完了後の pending、失敗時の error を読み取れます。処理中に基準版やセッションが変われば破棄します。処理中に承認設定が変われば比較案に留めます。unfreeze は元の設定を維持して保存音声を外します。新しいセッションでの外部音源の有効化は画面で行います。


## 実行ファイルから開いた曲を操作する

画面で接続し、呼出元の環境変数 THEORENONE_SESSION にキーを設定する。別ポートなら THEORENONE_PORT も合わせる。キーを引数や操作 JSON に書かない。

    Theorenone operations
    Theorenone inspect --json "{}"
    Theorenone propose --json -
    Theorenone status --request edit-1
    Theorenone mcp

propose の標準入力例は次のとおり。版と変更行は inspect に合わせる。

    {"base":"版","request":"edit-1","input":{"changes":[{"line":1,"before":["旧行"],"after":["新行"],"purpose":"冒頭を調整"}]}}

入出力とも約16 MBまで。画面が8秒以内に受け取れば、最長30秒待つ。変更は一件ずつ送り、propose、unfreeze、undo、redo だけが再照会できる。既存の HTTP、Node、Python の形式はそのまま使える。

## MusicXML

非圧縮の score-partwise の演奏情報を扱う。拍子変更とタイに対応する。同時刻にパートごとに異なる拍子、小節途中の属性変更、譜面の配置や奏法は対象外。
