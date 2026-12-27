# theocore

Theoシリーズの各ツールが共通で使うRustの部品です。使う部品だけを feature で選びます。画面は持ちません。

| feature | できること | 状態 |
|---|---|---|
| `store` | 作品のフォルダを一まとまりで保存する。途中で落ちても、全部前か全部後の形で開ける | Theopuzzleに入れている途中 |
| `works` | 作品名と保存先の確かめ、最近の作品、複製、ごみ箱へ送る、戻す、設定の保存 | Theopuzzleに入れている途中 |
| `history` | 作品の時点を残し、比べて戻す。別案を持つ | Theorenoneで使用 |
| `bridge` | 開いている作品を、CLIとMCPから同じ操作で読み書きする | 部品だけ |
| `shelf` | 資料と構造のクリップを、ツールをまたいで使える棚に置く。棚は使う人のパソコンの中だけにあり、どこへも送らない | 部品だけ |
| `assist` | AIへの事前接続、依頼の途中経過、中止、届いた返事の保存、取り消し後の接続の再利用 | 部品だけ。本物のCodexではWindowsだけで確かめた |
| `keys` | 操作をツールの名前と共通の言い方で探せる一覧と、ツールをまたいで使えるキー設定。ボタンや選択欄では Backspace による誤削除を防ぐ | 部品だけ |
| `fault` | 保存の途中で落とす試験の仕組み。製品には入れない | 試験用 |

Rust 2024 edition。Linux、Windows、Macで試験しています。電源が切れた時の動きは試していません。

## 使い方

```toml
theocore = { path = "crates/theocore", features = ["store", "works"] }
```

各ツールは、`crates/theocore/` に写しを置いて使います。写しは、リポジトリの一番上で `tools/theocore-copy` を使って作ります。元のcommitと全ファイルの照合値が `ORIGIN.json` に入り、書き換えると `cargo test -p theocore` が落ちます。**直しは必ず元(Theoreateリポジトリの `crates/theocore/`)に入れ、写し直してください。**

### たくさんのファイルを読む

一枚一ファイルの作品を開く時は、`store::abreast(一覧, 読む関数)` を使います。最大8つに分けて並べて読み、結果は渡した順に返します。保存前の確かめ、外の変更の読み直し、棚の一覧も、この部品で読みます。

### 履歴を探す

新しい時点から順に結果を表示するには `Reader::recent` を使います。同じ中身が出た全時点を一件にまとめるには `Reader::search` を使います。

### 棚の一件を直す

`Shelf::inspect(id)` で情報と印を受け取り、情報を編集して `update(id, seen, info)` に全文を渡します。成功時は次の印が返ります。`Changed` なら読み直して変更を合わせ、`Busy` なら時間を置いて再試行します。別のパソコンや、一時フォルダの場所が違うツールどうしでは同時更新を防げません。

GIFとMOVも分割転送して棚と作品の間で写せます。これらを知らない版でも一覧には出ますが、原文を開けません。

### 連番の画像を一件として扱う

一枚目は今までの原文のまま、残りを `frames/` に置き、順番と各枚の時間を情報の `frames` に書きます。`Shelf::frames` で枚数と欠けた枚、`Shelf::frame` で一枚を開きます。後ろの枚が欠けていても、一枚目は開けます。名前の決まり、上限、前の版との約束は [棚の形](https://github.com/inutamago-dogegg/theoreate/blob/main/docs/tasks/theocore-5-shelf-format.md) にあります。

## 試験

```
node --test crates/theocore/js/keys.test.mjs
cargo test -p theocore --all-features
cargo clippy -p theocore --all-features --all-targets -- -D warnings
```

使う feature だけの形(`--features works` など)でも通るようにしています。本物のごみ箱を使う試験と、速さの測定は、`--ignored` を付けた時だけ動きます。

## 約束と、ファイルの形

Theoreateリポジトリの `docs/` にあります。全体は `Theocore-Build.md`、部品ごとの約束とファイルの形は `tasks/theocore-*.md` です。

## ライセンス

読むために公開しています。オープンソースではありません。全文は [LICENSE](LICENSE) にあり、各ツールへの写しにも付きます。
