# Theorenone

好きな曲のどこに惹かれたのかを耳で探り、自分の手で曲にするための作曲アプリです。Windows、Mac、Linuxで動きます。

*A music composition app (piano roll, arrangement, mixing) for Windows, macOS and Linux. The interface and documents are in Japanese.*

![作曲の画面。上に曲の並び、下に音を置くマス目、右にAIへの頼み文を書く欄がある](docs/images/screen.png)

## 今の状態

開発の途中です(1.0.0より前)。版が上がると、操作や保存の形が変わることがあります。版ごとの変化は [変更の記録](CHANGELOG.md) にあります。

### できること

- 作りたい曲や直したい所を「AI編集」に書くと、Codexが案を返します。聴き比べて選び、そのまま手で直せます。ログインが必要です。Windowsでは声でも入力できます。
- 弾いた音がそのまま曲に入り、気に入らない小節だけを弾き直せます。鍵盤やマス目で旋律や刻みを入れ、和音と動くベースを鳴らしながら選べます。
- 和音の帯で小節を選び、名前をまとめて打つと、選んだ小節から順に入ります。
- 「参考」の欄に言葉を入れると、ネットの曲、動画、絵を探せます。その場で鳴らしながら自分の曲を直し、気に入った物を残して次の曲でも使えます。Codexへのログインが必要です。
- 「＋ 参考曲」で音声やMIDIを横に開き、好きな部分を繰り返し聴きながら自分の曲を直せます。速さを落として音を探すことも、MIDIの小節を自分の曲へ入れることもできます。残した部分は、いつでも自分の曲と聴き比べられます。
- 136種の楽器の音と、押すだけで変わるエフェクトがあります。
- 録音を並べて位置を合わせたり、歌や単音の楽器の先頭60秒までを音符にしたりできます。
- パートを並べ替え、前の形に戻したり、音量や残響の変化を線で描いたりできます。WAV、MP3、MIDI、楽譜などに書き出せます。

### 使う前に

- **Windows版だけで使えるもの**　VST3、Windowsの直接出力、波形分離
- **できないこと**　マイクからの録音(入れる予定はありません)
- **まだ確かめていないこと**　本物のマイクでの音声入力、本物のVST3とSoundFontでの一部の動き、実機のMIDI鍵盤、MacとLinuxでの手作業の確認、聴こえ方。[残っていること](docs/Theorenone-Product.md)に一覧があります

## 使い方

[Releases](https://github.com/inutamago-dogegg/Theorenone/releases/latest) からダウンロードします。

| 使うパソコン | ファイル | 開き方 |
|---|---|---|
| Windows | `windows-x64.zip` | 展開して、フォルダの中の `theorenone.exe` を開く |
| Mac(Appleシリコン) | `mac-arm64.dmg` | 開いて `Theorenone` を `Applications` へ入れる |
| Linux | `linux-x86_64.tar.gz` | WebKitGTK 4.1を入れ、展開して `theorenone` を開く |

録音した楽器の音が入っているので、ダウンロードは約135 MBあります。Windowsでは `sounds` フォルダを `theorenone.exe` と同じ場所に置いたまま使います。

開発元の証明書がないため、初めて開くときに警告が出ます。Windowsは「詳細情報」から「実行」を、Macは一度開いてから「システム設定」の「プライバシーとセキュリティ」で「このまま開く」を押してください。

1. 「ピアノロール」の空いたマスを押して音を置き、Spaceで再生します。
2. 「＋ トラック」でパートを足します。トラック名の横の楽器名を押して試し、「この音にする」で決めます。
3. Ctrl+Sで保存します。初めはドキュメント内の Theorenone フォルダが候補です。

[使い方](docs/Manual.md)から、[録音を曲に合わせる](docs/Manual.md#録音を曲に合わせる)、[書き出す範囲を選ぶ](docs/Manual.md#書き出す範囲を選ぶ)などの手順を探せます。

曲の並びの下の「絵・動画」から、残した絵や動画を横に出して作曲できます。

読み込んだ音声などの素材は、Windowsでは `%LOCALAPPDATA%\Theorenone`、Macでは `~/Library/Application Support/Theorenone`、Linuxでは `~/.local/share/Theorenone` に入ります。「この範囲を保存」と「区間を保存」で残した瞬間は、ドキュメントの「Theo Clips」に一件ずつ入り、Theopuzzleからも聴けます。Theorendererでは一覧に出ますが、音はまだ鳴りません。参考曲、その分析、残した瞬間や好みのメモ、設定は、このパソコンの中だけに残します。配布版には、曲も分析の結果も入っていません。別のパソコンへ移すときは「ファイル」→「素材をまとめて保存・復旧」→「素材を含めて保存」を使ってください。

曲の編集にインターネットは要りません。ネットの参考を探すと、入れた言葉、続けて探した時の前の言葉と出ていた物の題が、Codexを通してOpenAIへ送られます。入れた言葉を短く分けた語は、iTunes、ニコニコ動画、AniList、Sepia Search、Wikimedia Commons、メトロポリタン美術館、クリーブランド美術館、Openverseの公開の検索にも送られます。Wikimediaには、尋ねている物が分かるように、Theorenoneの名前と版、このリポジトリのURLも送ります。使う人の名前やメールアドレスは送りません。自分の曲は送りません。見つけた物の絵や再生の画面は、YouTubeなどそのサイトから直接届きます。AI編集でCodexを選んで依頼欄に入るか、マイクを押すか、頼み方や頼む先をCodexに切り替えると、曲を送らずに接続を準備します。「Codexに頼む」を使うと、依頼文、曲の譜面と小節の名前が、パソコンに入っているCodex CLIを通してOpenAIへ送られます。聴き比べ中も、選んだ案の譜面と元の曲からの変更を送って、続けて頼めます。Codexに音声は送りません。「話して入力」はWindowsの音声入力を使い、声はMicrosoftへ送られます。Theorenoneは声を受け取らず、録音もしません。

## 開発

Rust(2024 edition)、WindowsではVisual StudioのC++ビルドツール、Linuxでは `libwebkit2gtk-4.1-dev` が要ります。

```powershell
cargo run --release --locked   # 作って起動する
npm ci
npm test                       # 基本の試験
```

VST3などの追加機能、画面の試験、配布版の作り方は [開発の手引き](docs/Development.md) にあります。

## 文書

- [使い方](docs/Manual.md)、[曲作りで止まった所](docs/Walks.md)、[変更の記録](CHANGELOG.md)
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

ソースコード、文書、画像は、**読むために公開しています。オープンソースではありません**。複製、改変、再配布には作者の許可が要ります。配布版は無料で使えます(仕事でも可)。作った作品の権利は、作った人にあります。使っている部品の許諾文は、配布版の `licenses` フォルダと [fflateの許諾文](src/vendor/fflate.LICENSE) にあります。録音した楽器の音には、Frank Wenほかの [FluidR3 GM](https://packages.ubuntu.com/source/noble/fluid-soundfont)(MITライセンス)を使い、許諾文と一緒に `sounds` フォルダに入れています。ネットの参考資料を探す時に使う日本語と英語の語の表は、[JMdict](https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project)から作った物で、この表だけは[CC BY-SA 4.0](crates/theocore/src/references/words.LICENSE.md)です。VST3プラグインとFFmpegは同梱していません。全文は [LICENSE](LICENSE) にあります。
