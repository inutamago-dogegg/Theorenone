# 新しいWindowsで曲を開く

配布ZIPを展開して `theorenone.exe` を開きます。`sounds` フォルダには録音した楽器の音が入っているので、exeと同じ場所に置いたまま使います。まず内蔵の音で曲を作り、WAVかMIDIで保存できます。Python、FFmpeg、Codex、Node.js、インターネット接続はこの操作には不要です。外部音源や追加の処理を使う曲は別です。

- **画面が開かない**　[MicrosoftのWebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) と、ユーザー用フォルダーに書き込めるかを確認します。Windowsが起動前にVC++の部品不足を知らせた場合は [Microsoftの再頒布可能パッケージ](https://learn.microsoft.com/cpp/windows/latest-supported-vc-redist) のx64を確認します。
- **音が出ない**　スピーカーかヘッドホンをつなぎ、Windowsの設定で「システム」→「サウンド」→「出力」を選びます。まず通常の再生を試します。素材が読めなければ、元のアプリで16ビットPCMのWAVにして読み直します。
- **MP3などに書き出したい**　「ファイル」→「形式や範囲を選んで書き出し」で、44.1 kHzか48 kHzとMP3を選びます。FFmpegがなければWindowsの変換器を使います。N版などで変換器がない場合や、全形式 ZIP、ほかのWAV以外の音声形式にはFFmpegが必要です。[FFmpeg公式の入手案内](https://ffmpeg.org/download.html) を参照し、信頼できる ffmpeg.exe をアプリと同じフォルダーに置くか、実行ファイルのフォルダーをPATHに加えます。起動後のPATH変更は実行中のアプリに届かない場合があります。同じフォルダーなら次の書き出しで再確認できます。
- **VST3、追加のエフェクト、直接出力、ONNX波形分離**　[Python公式](https://www.python.org/downloads/windows/) から3.12と起動用の py を用意します。使うexeのある書き込み可能な配布フォルダーでPowerShellから `./Setup-VST.ps1` を実行します。このとき部品の取得に通信します。VST3本体、機器のドライバー、対応するモデルはそれぞれ提供元から別途用意します。通常の成分分離はモデル不要です。
  - 波形分離には、外部ファイルや専用演算子に依存しない単体の `.onnx` を使います。入力は 44.1 kHz の float32 `[1, 2, T]`。長さが可変なら5秒ずつ、固定なら T は1,024〜2,646,000サンプルです。
  - 出力は `[1, N, 2, T]` 一つか、`[1, 2, T]` が N 個です。N は1〜8で、メタデータ `stems` に成分名をカンマ区切りで指定できます。
- **Codexに頼みたい**　[OpenAIの手順](https://developers.openai.com/codex/cli/) でCodex CLIを入れ、ログインします。依頼文と譜面の送信には通信が必要です。手動編集はオフラインで続けられます。

## exeだけを移した場合

画面、音声処理のコード、Pythonに渡す処理の文はexeに組み込まれます。ZIPにはさらに説明書、許諾文、版の記録、Install.ps1、Setup-VST.ps1、requirements.txt、外部操作用のツールと資料、録音した楽器の音(`sounds`、約148 MB)が入ります。実行環境、FFmpeg、VST3、ほかのSoundFont、モデル、以前のPCの素材は入りません。exeだけを移すと、録音した楽器の音は近い合成音で鳴ります。曲の指定は変わらないので、`sounds` を横に置いて開き直せば戻ります。exeだけなら[配布元](https://github.com/inutamago-dogegg/Theorenone/releases)で同じ版のZIPを入手して展開します。Install.ps1 は任意のコピーとショートカット作成で、`sounds` も写します。作成済みの .venv はコピーしないため、インストール先でセットアップします。曲の素材は元のPCで .theopack にまとめます。

根拠は tools/package.ps1:16–39、tools/Install.ps1:1–14、tools/Setup-VST.ps1:4–8、requirements.txt:1–8、.github/workflows/release.yml:78–94。配布処理の確認であり、配布済みファイルの実測ではありません。

## どこで止まるか

以下はソースから追える経路です。行は目安で、ファイル名は src/ 以下です。「表示」は文の先頭部分か要約で、矢印がある所は、後が今の案内です。機器、権限、OSのダイアログ、実際の再生と変換の成否は実機で未確認です。

|操作と呼び出し元|止まる場所と表示|代わりにできること|
|---|---|---|
|起動前、配布処理 tools/package.ps1:16|VC++実行時DLLの明示同梱なし。必要なDLLと静的リンクの有無は未確認。ローダーで止まる場合はアプリの文は出ない|Windowsが示す不足部品を確認。画面内での復旧は不可|
|起動 startup.rs:49–77、main.rs:876|PC内の通信先を確保できない。「前のTheorenoneがまだ終了していません」または「ほかのアプリ…」。インターネット不要|既存の画面に戻るか、終了を待ち再試行|
|画面 desktop.rs:222–247、main.rs:886–897|初期化で「画面を開けません。Microsoft Edge WebView2 Runtimeを確認してください」＋詳細 → 公式入手先と書き込み確認|画面の代替なし。WebView2不足と断定はできない|
|文字 index.html:12–14,42,122|Yu Gothic UI、Arial、Consolas。欠けても専用の警告なし。代替書体の字幅と欠字は未確認|Windowsの日本語表示環境を確認|
|通常再生 app.js:977、devices.js:124–183|出力先の消失を調べる。既定機器がない場合は無音の可能性があり、常に判別できるか未確認。選択失敗の詳細 → 接続と設定を案内|通常の既定出力に戻す。譜面の編集、WAV保存|
|鍵盤 devices.js:90–117|「このブラウザーは MIDI 入力に未対応です」、入力0台 → 接続と許可の案内|画面から入力|
|素材の配置 app.js:303–334、studio.js:183–193、参考曲 reference.js:1461–1467|Web Audioで復号時に失敗。環境のエラー → PCM WAVを案内。拡張子だけでは判定不可|元のアプリからWAVに保存。FFmpegは呼ばない|
|素材一覧 instruments.js:1385、再リンク recovery.js:241,290、交換 exchange.js:206|同じく画面側で復号。失敗の集計や候補除外など入口により異なる|WAVを再指定|
|素材保存 studio.js:163、library.rs:180–196、曲 app.js:517、下書き app.js:610|保存先作成・書き込みでOSの詳細 → 素材は許可と空き容量。下書きは「下書きを別に残せません…」|曲のテキストをコピーし、書ける場所へ別名保存。配布先と素材保存先は別|
|ファイル保存 desktop.rs:105,267|保存先選択と書き込みはWebView2とOSにも依存。拒否時の文は未確認|自分のドキュメント等を選ぶ|
|区間・全形式・ゲーム用ZIP bounce.js:1–16,60–72,163,211、encode.rs:6–55|従来は音声生成後に「書き出しに必要なFFmpegを起動できません」または変換器の詳細 → 生成前に必要な変換機能を一括確認。MP3は48 kHz以下|WAV単独、確認用MP3を外したゲーム用ZIP、MIDI、MusicXML、マーカーJSON|
|素材の伸縮・移調 warp.rs:7–30,57–65|未変換でキャッシュもないと「FFmpeg を起動できません」→ rubberband対応版の入手案内|長さ100%、音程変更なし。既存キャッシュは利用可|
|VST3、追加処理 library.rs:278–317,355–373、plugin.py:10–11,156,313|exe横の .venv がなければ「配布フォルダの Setup-VST.ps1 を実行してください」→ Pythonの入手先を追加。NumPy、Pedalboardが必要。複数端子は同じexeを子として起動。plugin.rs はない|内蔵音源と標準のミックス。追加処理を外す。凍結済み音声や同梱ミックスを使う|
|SoundFont main.rs:696–703、library.rs:25–30|元のファイルがないと素材を復元できない。「ローカル素材が見つかりません。再指定してください」等|再指定、許諾のある素材を梱包、内蔵音源|
|直接出力・VST3試奏 devices.js:187–198、native.rs:22–34,71–100、native.py:33,116|同じPythonとsounddevice、対応機器が必要。ASIOは機器側の対応も必要。準備不足または機器の詳細 → セットアップか出力先確認|Web Audioで通常再生|
|波形分離 reference.js:2043,2160–2184、separate.rs:39–77、separate.py:8–26|解析後にPython準備の文 → 解析前に環境の場所を確認。ONNX Runtimeと単体モデルが必要。GPUはDirectMLがある場合の候補|CPU、内蔵の成分分離。ステレオ44.1 kHz、最大60秒、モデル256 MBまで|
|Codex codex.rs:27–76,139–218、codex.js:2–17|「Codexが見つかりません」→ 公式手順。起動・ログイン・通信・利用上限は別の文|手動編集。既に稼働するローカルAIも選べる|
|このPCのAI assistant.js:35–59|PC内の指定ポートで応答がないと通信の詳細 → AIの起動と設定を案内。モデルを自動取得しない|手動編集|
|外部操作 package.json:8、tools/control.mjs:1、main.rs:869、codex.rs:28|Node.jsが必要なのはこのスクリプトなど。通常のCodex実行は直接。Nodeがないとシェル側で停止、文は未確認|exeのコマンドや画面を使う。必要なら[Node.js公式](https://nodejs.org/)から導入|

## FFmpegを使わない読み書きの比較（WindowsのMP3出力のみ実装）

現在の音声入力はWebView2の復号機能次第です。AIFFはドロップ時に音声と判定されれば通りますが、拡張子の一覧にはありません。FFmpegがあればWAV以外を従来どおりFFmpegに渡し、ビットレートを指定していません。下表は候補の資料上の能力で、各OSでの動作、配布許諾の適合、特許の有効性は未確認です。

|形式・現在の出力|Windows Media Foundation 読み／書き|純Rust 読み／書き|音質の選び方と形式特許|
|---|---|---|---|
|MP3 libmp3lame|読める。専用資料に書き込みあり。総覧ではエンコーダーなしと記載されるため実機確認が必要|Symphonia／書き手未確認|ビットレート。MicrosoftのMPEG-1は32〜320 kbps。特許未確認|
|AAC ADTS|読み、Windows 8以降のADTS出力あり|AAC-LC復号あり、ADTSの取り出しと書き手は未確認|ビットレート、プロファイル。特許未確認|
|M4A AAC入りMP4|MP4読み書きとAAC処理あり|MP4＋AAC-LC読み／書き未確認|中のAACで決まる。容器と音声の特許は未確認|
|OGG Vorbis|読み書き未確認|Ogg＋Vorbis読み／書き未確認|品質値またはビットレート。特許未確認|
|FLAC|読み書き未確認|Symphonia読み／flacenc書き候補|可逆。圧縮の強さは容量と処理時間に影響。特許未確認|
|AIFF PCM|読み書き未確認|Symphonia読み／PCMヘッダーを自前で書く案|ビット深度と周波数。現行は16ビット。特許未確認|

|候補|Windows・Mac・Linuxの差|部品の許諾と保守|exe増分|
|---|---|---|---|
|Media Foundation|Windows専用。MacとLinuxに別経路が要る|OS提供。利用条件の精査、N版などでの有無、更新状況は未確認|未計測|
|純Rust|3 OS共通化候補。各対象でのビルドと入出力は未確認|SymphoniaはMPL-2.0、flacencはApache-2.0。採用版、依存先、保守頻度は未確認|未確認|
|OS別に実装|MacはCore Audio、LinuxはGStreamerが候補。Windowsは上記。MacとLinuxの6形式それぞれの読み書き、設定、追加部品は未確認|各OSとプラグインごとの許諾・保守は未確認。試験経路が増える|未確認|

資料は [Microsoft形式一覧](https://learn.microsoft.com/windows/win32/medfound/supported-media-formats-in-media-foundation)、[MP3](https://learn.microsoft.com/windows/win32/medfound/mp3-audio-encoder)、[AAC](https://learn.microsoft.com/windows/win32/medfound/aac-encoder)、[Symphonia](https://github.com/pdeljanov/Symphonia)、[flacenc](https://github.com/yotarok/flacenc-rs)。ライブラリの許諾だけで形式の特許を判断できません。

### WindowsのMP3書き出し

FFmpegが見つからない場合だけ、WindowsのMedia Foundationに16ビットのステレオPCMを渡します。単独のMP3とゲーム用ZIPの確認用MP3が対象です。読み込みは従来どおりです。題名はファイル名に使い、曲の情報をタグに書き込みません。FFmpegとは音や容量が変わる場合があります。

Sink Writerは出力先の形式選択と終了処理を任せられますが、メモリ上のMP3用の出力先も必要です。今回は同期型MFTを直接使い、終了を伝えた後の出力まで回収し、各フレームと全長を検査します。Windowsに入っている変換器を呼ぶだけで、変換器は配布しません。個別の利用条件と特許の適用は未確認です。exeの増分は未計測です。

Windows 11で、左右の鋭い音を入れたWAVを変換し、Windowsの復号器で戻して測りました。曲頭の無音は44.1／48 kHzとも673サンプル（約15／14ミリ秒）増え、左右の差はありません。全長は971〜1415サンプル（1秒の音で約20〜32ミリ秒）長くなり、終わりは欠けません。変換器は1コマ（1152サンプル）を渡すごとに1コマを返すので、遅れで終わりが切れないように2コマの無音を足しています。20分の曲の変換は、最適化していない組み立てで約17秒でした。復号器が違えば、頭の無音の長さも変わることがあります。ループ位置を正確に保つ場合はWAVを使います。
