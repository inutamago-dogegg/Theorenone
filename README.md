# Theorenone

録音を曲の並びに落とし、波形を見ながら頭を切って位置を合わせられます。[音声を並べる](docs/Manual.md#音声を並べる)

好きな曲のどこに惹かれたのかを耳で探り、自分の手で曲にするための作曲アプリです。空の曲からパートを重ね、並べ、整えて、WAVとMIDIで書き出せます。Windows、Mac、Linuxで動きます。

並びに録音を一つ置いたら、下の知らせか帯の右クリックで「旋律を音符にする」を選べます。歌や単音の先頭60秒までを帯に合わせて新しいパートに入れます。並びの外に一つ落として直接音符にすると、原音は参考曲に残ります。

*A music composition app (piano roll, arrangement, mixing) for Windows, macOS and Linux. The interface and documents are in Japanese.*

![作曲の画面。上に曲の並び、下に音を置くマス目がある](docs/images/finish-song/mix-1366.png)

サビだけを渡すときは「区間・ステム書き出し」で開始と終了の小節を指定します。「各トラックを個別に」を選ぶと、同じ範囲をパートごとに渡せます。[機器の設定、保存と復旧、書き出しの手順](docs/Manual.md#書き出す範囲を選ぶ)もご覧ください。

## 今の状態

開発の途中です(1.0.0より前)。版が上がると、操作や保存の形が変わることがあります。版ごとの変化は [変更の記録](CHANGELOG.md) にあります。

- **できること**　録音した楽器の音(ピアノ、ベース、ドラムなど136種)で始める、鍵盤やマス目で音を入れる、ほかのパートに合う和音を耳で選ぶ、「サビ前に跳ねるベースを入れて」のように文で頼んで案を聴き比べ、手で直す(Codexへのログインが必要。Windowsでは声でも入力できる)、参考曲をゆっくり聴く、並べ替える、前の形に戻す、音量や残響の動きを線で描く、WAVとMIDIで書き出す
- **Windows版だけで使えるもの**　VST3、Windowsの直接出力、波形分離
- **できないこと**　マイクからの録音(入れる予定はありません)
- **まだ確かめていないこと**　本物のVST3とSoundFontでの一部の動き、実機のMIDI鍵盤、MacとLinuxでの手作業の確認。[残っていること](docs/Theorenone-Product.md)に一覧があります

## 使い方

[Releases](https://github.com/inutamago-dogegg/Theorenone/releases/latest) からダウンロードします。

| 使うパソコン | ファイル | 開き方 |
|---|---|---|
| Windows | `windows-x64.zip` | 展開して、フォルダの中の `theorenone.exe` を開く |
| Mac(Appleシリコン) | `mac-arm64.dmg` | 開いて `Theorenone` を `Applications` へ入れる |
| Linux | `linux-x86_64.tar.gz` | WebKitGTK 4.1を入れ、展開して `theorenone` を開く |

録音した楽器の音が入っているので、ダウンロードは約135 MBあります。Windowsでは `sounds` フォルダを `theorenone.exe` と同じ場所に置いたまま使います。

開発元の証明書がないため、初めて開くときに警告が出ます。Windowsは「詳細情報」から「実行」を、Macは一度開いてから「システム設定」の「プライバシーとセキュリティ」で「このまま開く」を押してください。

1. 下の鍵盤を押すか、マス目をクリックして音を入れます。Spaceで再生と一時停止ができます。
2. 「＋ トラックを追加」で楽器を重ねます。音符の中央を引くと移動、右端で長さが変わり、右クリックで消えます。
3. Ctrl+Sで保存します。初めは「ドキュメント」の中の `Theorenone` フォルダが候補になります。

ほかの操作は [使い方](docs/Manual.md) にあります。読み込んだ音声などの素材は、Windowsでは `%LOCALAPPDATA%\Theorenone`、Macでは `~/Library/Application Support/Theorenone`、Linuxでは `~/.local/share/Theorenone` に入ります。「この範囲を残す」と「区間を保存」で残した瞬間は、ドキュメントの「Theo Clips」に一件ずつ入り、Theopuzzleからも聴けます。Theorendererでは一覧に出ますが、音はまだ鳴りません。参考曲、その分析、残した瞬間や好みのメモ、設定は、このパソコンの中だけに残します。配布版には、曲も分析の結果も入っていません。別のパソコンへ移すときは「音声素材をまとめて保存」を使ってください。

曲の編集にインターネットは要りません。AI編集でCodexを選んで依頼欄に入るか、マイクを押すか、頼み方や頼む先をCodexに切り替えると、曲を送らずに接続を準備します。「Codexに頼む」を使うと、依頼文、曲の譜面と小節の名前が、パソコンに入っているCodex CLIを通してOpenAIへ送られます。聴き比べ中も、選んだ案の譜面と元の曲からの変更を送って、続けて頼めます。Codexに音声は送りません。「話して入力」はWindowsの音声入力を使い、声はMicrosoftへ送られます。Theorenoneは声を受け取らず、録音もしません。

## 開発

Rust(2024 edition)、WindowsではVisual StudioのC++ビルドツール、Linuxでは `libwebkit2gtk-4.1-dev` が要ります。

```powershell
cargo run --release --locked   # 作って起動する
npm ci
npm test                       # 基本の試験
```

VST3などの追加機能、画面の試験、配布版の作り方は [開発の手引き](docs/Development.md) にあります。

## 文書

- [使い方](docs/Manual.md)、[変更の記録](CHANGELOG.md)
- [開発の手引き](docs/Development.md)、[外から操作するAPI](API.md)、[AIとの接続](CHATGPT.md)
- [実装の要件](Theorenone-Implementation-Kit/README.md)、[要件と試験の対応](tests/ACCEPTANCE.md)、[試験の結果](tests/VALIDATION.md)

不具合の報告と要望は [Issues](https://github.com/inutamago-dogegg/Theorenone/issues) へどうぞ。プルリクエストは受け付けていません。詳しくは [参加について](CONTRIBUTING.md) と [安全上の問題の知らせ方](SECURITY.md) にあります。

## Theoシリーズ

作る人が、自分で心から面白いと思えるものを、一人で考えるより先まで作れるようにするための道具です。どれも単独で動きます。

| 道具 | 作るもの | 今 |
|---|---|---|
| [Theorenone](https://github.com/inutamago-dogegg/Theorenone) | 音楽 | 配布版あり |
| Theopuzzle | 謎、ひらめき | 非公開で開発中 |
| [Theorenderer](https://github.com/inutamago-dogegg/theorenderer) | 映像と絵 | 初期の配布版あり |
| [Theotale](https://github.com/inutamago-dogegg/theotale) | 物語と世界設定 | 設計とモック |
| [Theoreate / Theocore](https://github.com/inutamago-dogegg/theoreate) | 全部をまとめて動かすハブと、共通の部品 | 共通の部品を開発中 |

## ライセンス

ソースコード、文書、画像は、**読むために公開しています。オープンソースではありません**。複製、改変、再配布には作者の許可が要ります。配布版は無料で使えます(仕事でも可)。作った作品の権利は、作った人にあります。使っている部品の許諾文は、配布版の `licenses` フォルダと [fflateの許諾文](src/vendor/fflate.LICENSE) にあります。録音した楽器の音には、Frank Wenほかの [FluidR3 GM](https://packages.ubuntu.com/source/noble/fluid-soundfont)(MITライセンス)を使い、許諾文と一緒に `sounds` フォルダに入れています。VST3プラグインとFFmpegは同梱していません。全文は [LICENSE](LICENSE) にあります。
