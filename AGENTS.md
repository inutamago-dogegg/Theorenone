# Theorenone の製品開発

全領域の開発・改修で $requirements-first を適用する。スキルの場所は ~/.codex/skills/requirements-first/SKILL.md。要求の整理 → 要件定義 → 解決策の比較 → 画面設計（画面がない場合は入出力・振る舞いの設計）→ 実装・検証の順に進める。

Theorenone-Implementation-Kit/Theorenone-Implementation-Spec.md 第01章の製品目標と直近の本人の判断を先に確認する。「好きな曲のどこに惹かれたのかを耳で探り、自分の手で再現・応用できるところまで支える」。個別の機能目標でこの目的を置き換えない。例示と明示要求、既存案と採用決定を分ける。作曲支援の要求整理は Theorenone-Implementation-Kit/Composition-Needs.md を参照する。

このリポジトリは公開されている。変更のたびに、同じプルリクエストでREADME、CHANGELOG、`docs/` を今の状態に合わせる。入れてはいけないものと、合わせる文書の表は [theo-workflow](.claude/skills/theo-workflow/SKILL.md) の「公開リポジトリの決まり」にある。

使う人に属する情報(曲、参考曲とその分析、残した瞬間、好み、設定)は、使う人のパソコンの中だけに保存する設計にする。リポジトリと配布版に入れるのは、それを作り、残し、探す仕組みだけ。

実際の曲を共同編集するときは既存の theorenone スキルを使う。
