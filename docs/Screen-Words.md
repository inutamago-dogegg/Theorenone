# 画面に出したままにする文

画面に説明の文は置かない。操作の意味は、形、色、動き、置く場所で伝え、細かい説明はカーソルを乗せた時だけ出す。

どうしても残す文は、この表に理由を書く。`tests/screen-words.cjs` が33の画面を開いて出ている文を全部書き出し、表に無い文があれば止める。表にあって画面に出ない文も止める。画面を足したら、試験の一覧にも足す。

|文|誰が、どの瞬間に要るか|無いと何ができないか|作曲ソフトの定番ではどう見せるか|置き場所|
|---|---|---|---|---|
|送る物 依頼文・譜面・小節の名前|曲を外へ出したくない人が、Codexに頼む直前|何が渡るかを知って、頼むかどうかを決められない|曲を外へ送る機能が無いため、比べる物が無い|AI編集の頼む先のすぐ下|
|渡す物 曲のテキスト全部|曲を外へ出したくない人が、ほかのAIをつなぐ直前|範囲を絞っていても全部渡ると分からず、つなぐか決められない|曲を外へ渡す機能が無いため、比べる物が無い|AI編集の「外部接続」を開いた中|
|Python 3.12 が必要です。https://www.python.org/downloads/windows/ から入れ、配布ZIPを展開して、使うアプリと同じ場所で Setup-VST.ps1 を実行してください。|VST3の音源を使いたいのに、必要な部品がパソコンに無い人が、音源の欄を開いた時|何を入れればVST3を読めるか分からず、先へ進めない|Ableton LiveやLogic Proは、読めないプラグインを設定の一覧に理由付きで出す|足りない時だけ、VST3の欄に出る|

## 参考にした見せ方

|伝えたいこと|定番の見せ方|Theorenone|
|---|---|---|
|弾いた音が曲に入る|Ableton Liveはトラックの録音待機ボタン、Logic ProはピアノロールのMIDI Inボタン、FL Studioはステップ入力と録音のボタンを押す。文は無い|鍵盤の横の「弾いて入力」。入る時は赤い丸が光り、入らない時は消える|
|次の音が入る場所|Ableton Liveは挿入マーカー、Logic Proは再生ヘッド、FL Studioは次の目盛へ動くカーソル|マス目の赤い線。弾くと次へ動く。再生中は再生位置の線が赤くなる|
|パソコンのどのキーで鳴るか|Logic Proは文字の付いた鍵盤を画面に出す|下の鍵盤に文字を書き、押した鍵を光らせる|
|操作の説明|Ableton LiveはInfo View、FL StudioはHint Bar。どちらもカーソルを乗せた時だけ|ボタンの上で止めた時だけ|
|音が一つも無い曲|どれも空のマス目だけ|空のマス目だけ|

出典は [Live 録音](https://www.ableton.com/en/manual/recording-new-clips/)、[Live Info View](https://www.ableton.com/en/live-manual/12/first-steps/)、[FL Studio ツールバー](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/toolbar_panels.htm)、[FL Studio ステップ入力](https://www.image-line.com/fl-studio-learning-content/fl-studio-online-manual/html/recording_step.htm)、[Logic ステップ入力](https://help.apple.com/logicpro/mac/9.1.6/en/logicpro/usermanual/chapter_14_section_30.html)、[Logic ミュージックタイピング](https://support.apple.com/guide/logicpro/lgcpb19a8406/mac)。
