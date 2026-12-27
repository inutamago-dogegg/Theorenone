# ローカル操作API

アプリのAI画面で外部接続を開始し、セッション値を呼び出し元だけの環境変数 THEORENONE_SESSION に設定する。接続中は曲のソースと元MIDI情報が取得できる。認証値をソース、共有ログ、プロジェクトに保存しない。

- Python 3 は標準ライブラリのみで使える。リポジトリ直下から `python tools/theorenone.py` で現在の版を取得する。JSONファイルを引数に指定して任意の操作を1件送れる。
- Node.js は `npm ci` の後、`node tools/control.mjs` で状態取得。JSONファイル指定に加えて外部ソースの検査と提案に対応する。
- MCP は `npm run --silent mcp` を標準入出力で接続する。ツール名は theorenone_ と操作名を連結したもの。
- HTTP は 127.0.0.1 のポート17846。POST /control/run に X-Theorenone ヘッダーの値 1 を付け、UTF-8のJSONで token と data を送る。data が操作本体。1回につき1要求、最大16 MB。応答待ちの上限は8秒。HTTPエラーまたは応答JSONの error を検査する。応答がない場合は inspect で現在の版を確認し、二重適用を避ける。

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
|export|現在の曲から書き出しを開始し id を取得。[設定](docs/Manual.md#編集と交換の詳細) は画面と共通。保存先はブラウザーの設定による|
|export_status|直近の処理の state、completed、total、files、失敗時の error を取得。done はダウンロードへの引き渡し完了を示す|
|export_cancel|id が一致した実行中の書き出しを処理の区切りで中止する|

changes は元の版を基準とする1〜500件の配列。各要素は1始まりの line、置換前後の行配列 before と after、目的を示す purpose、任意の group を持つ。挿入は before が空、削除は after が空。複数行にまたがる変更は同じ group でまとめて採否を連動できる。行番号は大きい順に処理される。

### 比較案と許可範囲

`propose` は通常の `changes` と同じ基準版に対する `alternatives: [{name, changes}]` を最大7件追加できます。複数案のときは比較を開き、採否は案ごとに維持します。同じ `group` の操作はまとめて切り替わります。複数案を渡す場合は全案を検査します。古い版や範囲外の案が一つでもあれば曲を更新しません。

`inspect.scope.noteField` は velocity、pitch、length、start のいずれかです。時刻範囲は `range` の tick で、開始を含み終了を含みません。独立した音符行の指定項目に限って更新できます。共有配置も検査します。


### 外部音源のフリーズ

`freeze` と `unfreeze` は `base` に inspect で取得した revision、`track` に対象のトラック名を指定します。`preview: true` で比較を要求できます。freeze はすでに有効化された外部音源を対象にジョブを開始します。`freeze_status` で直近の id、state、完了後の pending、失敗時の error を読み取れます。処理中に基準版やセッションが変われば破棄します。処理中に承認設定が変われば比較案に留めます。unfreeze は元の設定を維持して保存音声を外します。新しいセッションでの外部音源の有効化は画面で行います。

