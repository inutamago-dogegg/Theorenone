# 互換性と回帰試験

## 実曲データ

いずれも古いパブリックドメイン作品で、下記の各ファイルページで配布データ自体の CC0 1.0 表示を確認した。検証ファイルはリポジトリに含めない。

|素材|保存名|SHA-256|
|---|---|---|
|[Beethoven, Bagatelles Op. 126、Michael Bednarek による MIDI](https://commons.wikimedia.org/wiki/File:Ludwig_van_Beethoven_-_Bagatelles_Op._126.mid)|Beethoven-Op126.mid|0B739DC72B18BC1B1B4E6725F4612718529A5C43C04ED1800F1955BBB56B002E|
|[Chopin, Nocturne Op. 55 No. 2、Xuan He 演奏、Musopen](https://commons.wikimedia.org/wiki/File:Chopin_-_Nocturne-op-55-no-2.ogg)|Chopin-Op55-2.ogg|677344DC8AF8C4A6BEA0ACD2B59CDA290776A06BD7DDE92DD7DC2E149CA5C8B6|

上記を %LOCALAPPDATA%\Theorenone\validation に置く。README の Python と Playwright の準備後、サーバーを起動して実行する。出力先の roundtrip.* と Op126-timing.mid はテスト専用で毎回更新される。

```powershell
.venv/Scripts/python.exe tests/retime.py
node tests/fixtures.cjs
.venv/Scripts/python.exe tests/verify_midi.py
```

- 全曲の7,520音の読み込みを確認。原曲の先頭約285秒から、実時間を変えずにテンポと tick を変換して3点のテンポイベントを持つ試験データを作る。全音符の発音と離鍵時刻を変換前と比較する。
- 2,076音の区間を画面から MIDI に出力し、.theo を保存、開き直して WAV に出力。960 PPQ に正規化した16,435イベントの時刻と内容、テンポ列が一致。トラックの分け方、同時刻の順序、離鍵強度、終端メタは比較外。WAV は285.127914秒で差は1サンプル未満。
- ショパンの録音全体を読み込み、8〜14秒を解析し登録。推定精度そのものの保証はない。

## 交換先

Unity 6000.3.19f1 の専用プロジェクトで tests/unity/export.cjs の2本の無音ステムを取り込んだ。範囲は [113, 44213) で、どちらもステレオ、44,100 Hz、44,100フレーム。TheorenoneCheck.cs で同じ DSP 時刻への予約まで確認した。実機の音切れやループ境界の聴感は未検証。

[DAWproject 公式リポジトリ](https://github.com/bitwig/dawproject) の Project.xsd で tests/exchange.cjs の出力例を検証。外部 DAW 独自の機器設定は対象外。Sonar は未アクティベートで会員プランの選択画面が開き、実機での読み込みは未検証。

VST3 は Vital のパラメーター取得、状態復元と無音バッファの処理、Musio の情報取得を確認。隔離の回帰試験は異常終了後の記録を模擬する。実際の DLL 障害を誘発する試験や長時間の負荷試験は実施していない。

Unity 操作時に参照したスキル文書は using-unity/SKILL.md、references/unity-cli/unity-cli.md、references/unity-cli/references/projects-templates.md。
