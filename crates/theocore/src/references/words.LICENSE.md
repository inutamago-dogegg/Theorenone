# words.tsv の出典と許諾

`words.tsv` は、[JMdict](https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project)(Electronic Dictionary Research and Development Group)の「よく使う語」から、見出しと最初の英訳を抜き出して作った表です。元のファイルは [jmdict-simplified](https://github.com/scriptin/jmdict-simplified) の 3.6.2(2026-12-28)です。

この表だけは、元と同じ [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) で使えます。ほかのソースコードの許諾とは別です。変えた所は、よく使わない語、二つ目より後の意味、三語より長い英訳、漢字で書く語の読みがなを除いたことです。

作り直す手順は、Theoreateの `tools/words/make-words.mjs` にあります。
