# Theorenoneの開発

## 再生位置とメーターの確認

`tests/meters.cjs` では再生、停止、位置移動の順に操作し、メーターが下限に戻ることと、位置の線と文字が移動先に合うことを確認します。静止中は約250ミリ秒ごとに表示を確認し、2秒間の更新処理が12回以下かを調べます。

## 作って起動する

ビルド後は target\release\theorenone.exe をダブルクリックします。Windowsの専用ウィンドウが開き、再起動操作で既存のウィンドウが前面に戻ります。ウィンドウを閉じるとアプリとローカルサーバーが終了します。

Git から初めて起動する場合は Rust 2024 対応のツールチェーンと Windows の C++ ビルドツールが必要です。

```powershell
cargo run --release --locked
```

画面と内蔵音源は実行ファイルに含まれます。WindowsのWebView2 RuntimeでUIを表示し、同じPC内の音響エンジン（127.0.0.1:17846）に接続します。外部ブラウザーの起動やクラウド接続は不要です。アプリ専用の保存領域は %LOCALAPPDATA%\Theorenone\Desktop です。以前ブラウザーで保存した曲は .theo または .theopack を「開く」から読み込みます。

## 配布版

`Cargo.toml` の `version` を上げてmainに入れると、GitHubがWindows・Mac・Linuxの配布版を作り、Releasesに出します。番号の付け方は、1.0.0までは次のとおりです。

- 直しだけのときは末尾を上げる(0.1.0 → 0.1.1)
- 機能を足したときや操作が変わったときは真ん中を上げる(0.1.1 → 0.2.0)
- 1.0.0は、正式版と呼べるとどぐえぐさんが認めたときに付ける

MacとLinuxの窓は `src/desktop_unix.rs`、Windowsの窓は `src/desktop.rs` です。MacとLinuxでは、VST3、Windowsの直接出力、波形分離はまだ使えません。素材と保存領域はMacが `~/Library/Application Support/Theorenone`、Linuxが `~/.local/share/Theorenone` です。Linuxでのビルドには `libwebkit2gtk-4.1-dev` が必要です。`cargo build --release --locked` と `node tools/fetch-sounds.mjs` の後、`tools/package.sh` で手元でも作れます。

### Windows

通常の更新は同じreleaseフォルダーに上書きします。配布が必要な場合のみ tools/package.ps1 を実行してください。target/Theorenone-win-x64.zip の1ファイルを更新し、版番号は中のrevision.txtに記録します。

リポジトリで `./tools/package.ps1` を実行すると target に x64 版 ZIP ができます。展開後に theorenone.exe を直接起動できます。ユーザー別インストールは展開先の Install.ps1、任意の VST3 ワーカーは使用するフォルダの Setup-VST.ps1 を実行してください。外部プラグインと FFmpeg は同梱していません。録音した楽器の音（FluidR3 GM、148 MB）はリポジトリに入れず、先に `node tools/fetch-sounds.mjs` で target/sounds に取ります。配布元と中身の sha256 を照合し、合わなければ止まります。手元の実行で使うときは、環境変数 `THEORENONE_SOUNDS` に target/sounds の場所を入れるか、フォルダを exe の横に置きます。ないときは近い合成音で鳴ります。Node.js は 24 が要ります。CLI と MCP は展開したフォルダで Node.js の `npm ci` を実行すると利用できます。開発用のテストコードはリポジトリにあります。

## 追加機能のセットアップ

リポジトリ直下で実行します。VST3 は Python 3.12、CLI と MCP は Node.js を使います。

```powershell
py -3.12 -m venv .venv
.venv/Scripts/python.exe -m pip install -r requirements.txt
npm ci
```

[ローカル操作API](../API.md) に Python・Node.js・MCP・HTTP の接続方法をまとめています。AI編集の「詳しい設定」にある「ほかのAIからこの曲を編集」で「つなぐ」を押し、表示されたセッション値を環境変数 THEORENONE_SESSION に入れてから `node tools/control.mjs` で状態を確認します。MCP の標準入出力には `npm run --silent mcp` を使います。セッション値は共有しないでください。

## 検証

```powershell
npm test
cargo clippy --release -- -D warnings
npm install --prefix "$env:TEMP/theotest" playwright
$env:NODE_PATH="$env:TEMP/theotest/node_modules"
node tests/editor.cjs
node tests/studio.cjs
node tests/control.cjs
node tests/perf.cjs
node tests/exchange.cjs
```

外部編集では inspect で得た source を編集し、元の revision を付けて `node tools/control.mjs --check-file song.theo REVISION` で検査します。同じ引数で --propose-file を使うと1件の変更として送ります。承認なしの場合はその場で反映されます。セッションの接続と権限は画面で設定します。

### 起動と試験の分離（0.3.1）

普段の起動は下書きや設定を保つため、常に17846番を使います。すでに開いている窓は最小化中も前に戻します。数秒待っても開けない場合は、表示されたアプリを閉じて「もう一度試す」を選びます。名前が分からない場合も再試行できます。「詳しく」で番号とエラーを確認できます。同じ場所から起動した窓のない Theorenone が応答しているときだけ「終わらせて開く」を選べます。

`cargo build --release --locked` 後、単独なら `node tests/editor.cjs`、一括なら `node tests/run.cjs model save-server editor codex-assist`。基本試験全体は `./tools/test.ps1` でビルドから実行します。一覧は `tests/suites.json` にあり、`node tests/run.cjs --all` で全部、`--part 2/4` で四つに分けた二つ目を流せます。画面に説明の文が増えると `screen-words` が止まります。残す文は、理由を [画面に出したままにする文](Screen-Words.md) に書きます。`node tests/screen-words.cjs --list --shots <フォルダ>` で、文の一覧と画面の写真を書き出せます。`claude/` で始まる枝へpushすると、GitHubがLinuxで作り、変えた所の近くの試験と、[作る人の一連の操作](../tests/ACCEPTANCE.md#作る人ができることと確かめ方)だけを流します(手元では `node tests/run.cjs --near origin/main`)。全部の試験は、公開する版のプルリクエストを開いた時に、三つのOSで流します。途中で全部を流したい時は、GitHubのActionsから手で始められます。試験は17946番と一時フォルダを使い、終了時に片付けます。一括では同じアプリで順に実行し、各180秒で打ち切り、最後に合否と秒数を表示します。試験用の Codex は自動で有効になります。`THEORENONE_PORT` はアプリの `--headless` 起動時だけ有効です。

試験の曲(MIDIとWAV)は、各試験が一時フォルダに作ります。作り方は [検証条件](../tests/VALIDATION.md#試験ごとに作る曲) を参照してください。MP3、AAC、M4Aの確認にはFFmpeg、-Plugins にはVST3の処理環境が必要です。ない時は「流していない」と表示します。

ブラウザー試験には Playwright と Edge が必要です。studio.cjs は VST3 ワーカーとインストール済みプラグインを前提とします。

[受け入れ例と実装の対応](../tests/ACCEPTANCE.md) ／ [試験データ、出典、確認範囲](../tests/VALIDATION.md) ／ [実装要件と引き継ぎ](../Theorenone-Implementation-Kit/README.md)
