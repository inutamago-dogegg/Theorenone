# Theorenone

Windows向けの作曲ソフト。Theoシリーズで最初に実装された製品で、RustとWebView2で動く。

## 読む順番

1. [README.md](README.md)　使い方、ビルド、検証
2. [実装要件と引き継ぎ](Theorenone-Implementation-Kit/README.md)　01〜05章が分冊より新しい。製品D01〜D19、言語L01〜L16、UI U01〜U12
3. [受け入れ例と実装の対応](tests/ACCEPTANCE.md)、[試験記録](tests/VALIDATION.md)
4. [ローカル操作API](API.md)、[ChatGPTとの接続案](CHATGPT.md)

## 進め方

- 機能を考える、決める、作る、確かめる作業の前に [theo-workflow](.claude/skills/theo-workflow/SKILL.md) を読む。起動中のアプリで曲を共同編集するときは [theorenone](skills/theorenone/SKILL.md) を使う。
- 使い勝手に関わる判断は、どぐえぐさんが決める。未決のものは文書に「提案」として書きため、まとめて聞く。
- 決定は該当する文書に反映し、番号を維持する。確定と提案を区別する。
- 文書と画面の文言は日本語で書く。製品はWindows専用。

## 試験

試験にはWindows、起動中のアプリ、Edgeが必要。一部はFFmpegやVST3も使う。クラウドのLinux環境で動かなかった試験は、合格にせず未実施と書く。

GitHub上の自動試験([test.yml](.github/workflows/test.yml))は、曲データ、Rust、Clippyだけを確かめる。画面、音声機器、VST3の試験は含まない。
