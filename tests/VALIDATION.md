# 互換性と回帰試験

## ツールからの手動比較

2026-12-25 に Windows の Edge で合格（editor.cjs）。

- 「ツール」のトラック選択と「すべて開く」の隣で「今の曲を残して聴き比べる」を押す。ツールが閉じて比較欄が現れ、B のテンポを変えても A は元の曲のままであることを確認する。
- 比較中はツールと検索の両方で開始操作が無効になることを確認する。ツールを開いたまま比較を破棄すると再び使え、検索から開始するとツールは閉じずに開始操作が無効になることを確認する。
- Ctrl＋K で「今の曲を残して聴き比べる」と旧名「比較を開始」を検索し、どちらでも同じ項目から比較を開始できることを確認する。

## 参考曲の検索

2026-12-25 に Windows の Edge で合格。

- commands では Ctrl＋K で「ライブラリ」「Reference」を順に検索し、それぞれ Enter で参考曲の詳細が開き、Arrange のまま Esc で閉じられることを確認する。「Reference」ではライブラリが先頭で、波形の固定も候補に残る。

## 画面再編後の回帰試験

`e4f15d1` の前後と失敗ログを照合。Windows の Node でモデル試験と変更したスクリプトの構文検査が成功。配置復元とメモからの比較は、画面操作を模擬した関数単位の検査で修正前後の呼び出し先を確認した。以下の8本は修正後の実行ファイルを使い、2026-12-25 に Windows の Edge で合格。

|試験|操作と期待結果|
|---|---|
|commands、layout、dock-modes、popout|検索からライブラリを展開しても編集中の画面を維持する。楽曲設計・音源とソースを分割し、再読込と名前付き配置の復元、浮動位置、別窓の回収、下書きを検査する。AI入力とミキサーの併用も確認する|
|preferences、inserts|メモからミックスを比較すると参考曲の詳細だけが閉じ、音源ドックは残る。FX タブで挿入順、バイパス、取り消し、遅延表示を確認する|
|review、variants|共通の比較欄で区間の追従と案ごとの部分採用を検査する|

**editor も修正後に同日の Edge で合格。** 修正前の試験では、手動比較中に共有を解除した2回目の音符を右端から3px内側でつかみ、右へ40pxドラッグすると、開始位置と長さが期待値 `[15360, 720]` に対して `[15840, 240]` となった。差分記号で音名が折り返しても右端のつまみがずれないよう、縦位置を音符の上端に固定した。再試験で1回目の `[0, 240]` の維持、比較の復旧、採用、Undo・Redo、再読込、構文エラーからの復帰、再生、書き出し、MIDI 再読込、トラック追加まで確認した。

## 実曲データ

いずれも古いパブリックドメイン作品で、下記の各ファイルページで配布データ自体の CC0 1.0 表示を確認した。検証ファイルはリポジトリに含めない。

|素材|保存名|SHA-256|
|---|---|---|
|[Beethoven, Bagatelles Op. 126、Michael Bednarek による MIDI](https://commons.wikimedia.org/wiki/File:Ludwig_van_Beethoven_-_Bagatelles_Op._126.mid)|Beethoven-Op126.mid|0B739DC72B18BC1B1B4E6725F4612718529A5C43C04ED1800F1955BBB56B002E|
|[Chopin, Nocturne Op. 55 No. 2、Xuan He 演奏、Musopen](https://commons.wikimedia.org/wiki/File:Chopin_-_Nocturne-op-55-no-2.ogg)|Chopin-Op55-2.ogg|677344DC8AF8C4A6BEA0ACD2B59CDA290776A06BD7DDE92DD7DC2E149CA5C8B6|

上記を専用フォルダに置き、その絶対パスを THEORENONE_FIXTURES に指定する。retime.py で Op126-timing.mid を用意してから実行する。一括試験内で生成した roundtrip.* はその試験内だけで共有する。

```powershell
.venv/Scripts/python.exe tests/retime.py
node tests/run.cjs fixtures midi-controls midi-reference
```

- 全曲の7,520音の読み込みを確認。原曲の先頭約285秒から、実時間を変えずにテンポと tick を変換して3点のテンポイベントを持つ試験データを作る。全音符の発音と離鍵時刻を変換前と比較する。
- 2,076音の区間を画面から MIDI に出力し、.theo を保存、開き直して WAV に出力。960 PPQ に正規化した16,435イベントの時刻と内容、テンポ列が一致。トラックの分け方、同時刻の順序、離鍵強度、終端メタは比較外。WAV は285.127914秒で差は1サンプル未満。
- ショパンの録音全体を読み込み、8〜14秒を解析し登録。推定精度そのものの保証はない。

## 交換先

Unity 6000.3.19f1 の専用プロジェクトで tests/unity/export.cjs の2本の無音ステムを取り込んだ。範囲は [113, 44213) で、どちらもステレオ、44,100 Hz、44,100フレーム。TheorenoneCheck.cs で同じ DSP 時刻への予約まで確認した。実機の音切れやループ境界の聴感は未検証。

追加試験では tests/unity/game.cjs で layers.theo の先頭12秒を48 kHzに変換し、96,000フレームのイントロと480,000フレームのループに分けた。Unity 6000.3.19f1 の専用プロジェクトで tests/unity/GameCheck.cs を実行。16組を取り込み、ループ区間で信号のあるレイヤーは14本。分割後のミックスを連結して同じ12秒の一括出力と比較したところ、PCMの最大絶対差は0。32個のAudioSourceをイントロ開始とループ開始の2時刻に予約し、検査後に破棄した。スピーカーからの出音、継ぎ目の自然さ、連続再生のドリフトは対象外。

再実行時は空の試験用フォルダを game.cjs の引数に渡し、出力した game.zip の内容と reference.wav を検証専用Unityプロジェクトの Assets/GameLayers に置く。GameCheck.cs を Assets/Editor に置き、バッチモードで GameCheck.Verify を実行するとプロジェクト直下に game-result.txt ができる。

[DAWproject 公式リポジトリ](https://github.com/bitwig/dawproject) の Project.xsd で tests/exchange.cjs の出力例を検証。外部 DAW 独自の機器設定は対象外。Sonar は未アクティベートで会員プランの選択画面が開き、実機での読み込みは未検証。

VST3 は Vital のパラメーター取得、状態復元と無音バッファの処理、Musio の情報取得を確認。隔離の回帰試験は異常終了後の記録を模擬する。実際の DLL 障害を誘発する試験や長時間の負荷試験は実施していない。

Unity 操作時に参照したスキル文書は using-unity/SKILL.md、references/unity-cli/unity-cli.md、references/unity-cli/references/projects-templates.md。

## 追加の回帰試験

|ファイル|確認内容|
|---|---|
|tests/routing.cjs|バスの音量・ミュート、サイドチェイン、複数パラメーターの制御点、バス別書き出し|
|tests/regions.cjs|無音素材でFFmpeg変換、逆再生の分割位置とクロスフェード幅|
|tests/commands.cjs|検索、再割当、音声出力の再接続と画面切替|
|tests/functions.cjs|関数の同期解除、Undo、再同期案の破棄、独立化|
|tests/recovery.cjs|破損した自動保存の救出、名前付き復旧点、素材差し替えと取消|
|tests/devices.cjs|模擬 MIDI 入力で接続、離鍵、切断、曲を変更しないこと。実機は未検証|
|tests/musicxml.cjs|実曲抜粋2,076音の往復、テンポと曲末、AAC・M4A出力|
|tests/instruments.cjs|Vital で上記抜粋の冒頭を処理。未有効化時の停止、同一入力の再利用、変更後の再処理、非ゼロの PCM を確認|

初回レンダーの負荷は音源に依存する。外部音源の自動更新は再生前の処理であり、鍵盤のVST3試奏には別途Windows直接出力を使う。MIDI 形式0・1の拍子イベント往復は Rust の単体試験に含めた。


## 制作規模の試験

tests/production.cjs は roundtrip.theo の既存演奏を音高ごとに16トラックへ分配し、拍子を6/8に設定して4バスへ送る。全2,076音の開始時刻・音価・音高・強さが一致した。保存して開き直した後の WAV は285.127914秒で、元の WAV との16bit PCM値の差は最大1。D16-A の制作規模と再現性の試験であり、オリジナル楽曲の完成や主観評価は含まない。

tests/approval.cjs では数値指定による配置変更とミックス変更を個別に取り消し、模擬応答を待つ間に承認を有効化して提案が保留されることを確認した。tests/review.cjs では8小節の挿入前後で名前付きセクションへの追従を確認した。


## 直接出力・ピーク・ステム

- tests/native_output.py --vital は実機への出力をメモリーに置き換える。検証曲の先頭44,100フレームの転送が一致。Vitalは同じMIDIの最初の発音イベントを使い、512フレームを100ブロック連続で処理した。実際のASIO機器は検出されず、WASAPIのステレオ出力は5件検出した。機器の占有試験とMIDI入力の実測遅延は含めない。
- tests/meters.cjs は検証曲を消音したブラウザーで再生し、メーターの変動と停止を検査。Rust側でハードパンとメーター付き音声のバイト一致も確認する。
- tests/rates.cjs は44.1、48、88.2、96 kHzで曲頭107フレームのイントロと1秒の区間をZIPに書き出し、ミックスとレイヤーの長さ、MIDIヘッダー、ループ情報を検査する。無音データでの長さ確認であり、聴感は対象外。
- tests/instruments.cjs はVitalのvolumeを480ティックで0にし、切り替え前に信号があり、切り替え後の測定区間が無音であることを検査する。

## Insert latency

`node tests/latency.cjs` runs the Pedalboard gain and 5 ms lookahead limiter on fixture audio. 188461 stereo frames retained, unity peak error 1 PCM unit, +18 dB into a -30 dBFS limit peaked at 1036. Pedalboard compensates reported latency. Incorrect third-party reports and external VST3 effects remain unverified.

## 確認条件の補足

- timbre.cjs は Op126-timing.mid の既存の演奏情報を保ったまま内蔵 Drums に差し替え、timbre.theo を再読込して timbre.mid を出力する。roundtrip.mid と timbre.mid の SHA-256 はともに D944683DAD666D50DC5596D887F6E212863C94EB381BE892A7E1CF1C88205591。既存の打楽器演奏や Sonar の音源マッピングは別の検証が必要。
- automation.cjs は同じクリップを2回配置し、曲に固定した点を残して音量・残響の2レーンを同時編集する。latency.cjs はマスター直送とバス経由の減衰量、50% の追加センド、リターンのミュートを測定する。
- popout.cjs、dock-modes.cjs、layout.cjs、themes.cjs で別窓回収、下書き保持、タブ、左右と上下、拡大表示、テーマの適用と破棄、別ページへの反映を検査する。モニターの物理切断や全色の視認性を保証する試験は含まない。

## 詳細仕様の再照合後の試験

- 36053cb で tools/test.ps1 -Fixtures -Plugins の58スイートが完走した。後続の変更は対象別に再試験した。definitions と separation を追加した現在の一覧は60件。全60件を同じコミットで一括実行した記録とは区別する。
- definitions では同じ定義を2トラックから参照し、音色を画面から登録。パッケージを開いたときの状態IDの更新、メーカー・クラスIDの保持、トラックとクリップの入れ子の分割と再統合も確認した。
- sound-index では破損ファイルを含むフォルダーを登録し、正常な素材の解析、参考区間との特徴差の表示、タグ検索、再読込時のキャッシュ利用、挿入列の保存と再利用を確認した。
- ONNX Runtime DirectML 1.24.4 でCPUおよびDirectMLのセッションを作成し、左右で異なる位置のインパルスを含む10,001フレームを誤差1e-6未満で復元した。中止要求後の次の解析と、画面でのモデル選択も試験した。Identityモデルを使った入出力試験のため、学習済みモデルの分離精度や全演算のGPU実行を示すものではない。
- VST3の試験用プラグインで、同時取得した2出力の一方が無音、他方が513フレーム目の左右逆極性の信号であることを確認した。実製品の多出力パッチによる聴感判定は含めない。
- 遅延試験は比較元・処理後ともサステインペダル適用後の音長を使用する。左右計376,922サンプル、無加工相当の処理との差は16bit整数で最大1。途中再生での制御値、ベンド幅、キー圧、全消音はRust単体試験でも検査した。
- MPEの独立ベンドと16音目の拒否、離鍵強度の継承と編集後の非継承、Type 2シーケンス分離はRust単体試験で検査した。MPE対応の外部機器での発音は未確認。
- 離鍵強度を含む再検査で、テンポ3件、MIDIイベント16,435件が一致し、欠落・追加とも0件だった。

## Mac・Linux版の窓

2026-12-25にUbuntu 24.04の仮想画面とWebKitGTK 4.1で、実行ファイルを起動して確認した。画面の表示、マウスでの音符の入力、再生位置の進行、「WAV 書き出し」から保存先を選んだ44.1 kHz・16 bit・ステレオのWAVの保存、「別窓」へのパネルの移動、二重起動で二つ目がすぐ終了することを含む。別窓は小さく開くので、手で広げる。

実機での発音、マイクやMIDI機器、日本語入力は未検証。Macは自動ビルドの中で、配布版を開いて操作画面の文字が出ることまでを確かめる。操作は未検証。VST3、Windows直接出力、波形分離はMacとLinuxでは使えない。

## 0.6.0(鍵盤、刻み、まとまりで伸ばす)

2026-12-27にUbuntu 24.04とChromiumで、一覧の65件とRustの28件が通った(`control` と `exchange` は、必要な追加ソフトがこの環境にないため除く)。0.4.1と0.6.0で `tests/old-song.theo` を開き、演奏データとWAVが一致した。

発音の聴こえ方、実物のMIDI鍵盤、使い心地は未検証。

## 0.7.0(仕上げと書き出し)

2026-12-27にUbuntu 24.04とChromiumで、一覧の71件とRustの30件が通った(`control` と `exchange` を除く)。`finish-song` は、白紙から旋律、ベース、刻み、8小節、残響、全体の音量、フェードアウト、WAVまでを画面だけで通し、全部取り消して白紙に戻る。

0.4.1と比べ、`tests/old-song.theo` は演奏データとWAVが一致した。効果とオートメーションを入れた2小節の曲は、WAVの4秒分が全標本で一致し、その後に余韻が0.1秒付いた。

聴こえ方、つまみを動かしている間の雑音、使い心地は未検証。

## 0.8.0(並べ替えと聴き取り)

2026-12-27にUbuntu 24.04とChromiumで、一覧の79件とRustの31件が通った(`control` と `exchange` を除く)。`arrange-song` は、白紙から旋律、ベース、刻みを作り、並べ替え、詰め、切り、WAVまでを画面だけで通す。

0.4.1と比べ、`tests/old-song.theo` は演奏データとWAVが一致した。

ゆっくり再生は、もとの成分に対して余分な成分が28dB以上低く、41Hzの音も揺れなかった。聴こえ方と使い心地は未検証。

## 0.9.0(曲の姿が見える)

2026-12-27にUbuntu 24.04とChromiumで、一覧の84件とRustの32件が通った(`control` と `exchange` を除く)。`see-song` は、広い高さの旋律を弾いて入れ、8小節に名前を付け、サビを頭へ動かし、全部の取り消しとやり直し、最近の曲から聴いて戻り、WAVまでを、4つの配色と2つの幅で通す。

0.4.1と比べ、`tests/old-song.theo` は演奏データとWAVが一致した。`bars_name` のある曲は、0.8.0以前では開けない。

聴こえ方、実物のMIDI鍵盤、使い心地は未検証。

## 0.11.0(音を替えて聴く)

2026-12-27にUbuntu 24.04とChromiumで、一覧の93件とRustの47件が通った(`control` と `exchange` を除く)。`choose-sound` は、白紙から旋律を入れ、音を次々に試し、決め、取り消し、WAVまでを画面だけで通す。0.4.1と比べ、`tests/old-song.theo` は演奏データとWAVが一致した。

32パート、200小節、51,200音の曲(`tests/long-song.js`)で、一つの音を直して画面に出るまでは、0.10.0の途中の393〜455msから、164〜199msになった。

本物のVST3とSoundFont、試聴の切り替わりの聴こえ方、使い心地は未検証。
