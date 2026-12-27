Theorenoneはコードを読んだだけで、画面・実音・出力ファイルは確かめていません。

# 音を整えて出す

## 直す価値の高い順

1. **パンの線**（大）　一節だけ音を左右に動かしたい。今はパート全体のパンを変更。音量と同じ場所で「パン」を選び、点を引いて再生できるようにする。候補は model.js、volume-line.js、mixer.rs、bounce.js。
2. **区間の余韻**（大）　間奏の最後の響きを聴きたい。今は曲末まで延ばすと次の音も入る。終了位置で新しい発音を止め、残った響きだけを書き出す。候補は studio.js、bounce.js、export-tail.js。
3. **残響の線を曲の上で直す**（中）　響きの山を歌の直後に移したい。今は時刻と値を入力する。音量の線で残響も選べるようにし、点を引いて移す。候補は volume-line.js、studio.js。
4. **ソロとミュートの一括解除**（小）　数パートを聴いた後、全体に戻したい。今は一つずつ戻す。「ソロを全解除」「ミュートを全解除」を分け、片方の設定を保つ。候補は workspace.js、app.js、commands.js。
5. **外す効果の範囲を明記**（小）　効果なしの音を聴きたい。「すべて外す」でも挿入した効果は残る。「響き・EQ・コンプレッサーを外す」と表示し、一時的に切る操作と区別する。候補は studio.js。
6. **送り量を聴きながら調整**（中）　同じ部屋の響きを楽器ごとに加減したい。今は経路を開いて数値を更新。設定済みの送りはミキサーで直接引けるようにする。候補は workspace.js、studio.js、live-effects.js。
7. **保存した曲をキーで開く**（小）　別の仕上げを確かめたい。今は「開く」を押す。Ctrl+Oで同じ操作を呼び、既存の変更確認を通す。候補は commands.js、app.js。

## 手順の比較

好きな一節を曲の中で聴き比べ、元に戻せるか、聴いた響きを持ち出せるかで判断した。上の変更は提案。挿入一覧は「ミキサー」の「音源」→「エフェクト」で開く（2手、workspace.js:319–327、studio.js:215–223）。ファイルはすべて src/ 以下。

Live は Ableton Live 12、FL は FL Studio（ともに Windows）、Logic は Logic Pro（Mac）。製品名が公式手順へのリンク。製品名に続く「補」は追加の公式資料。キーは画面を開くものも含む。**— は専用キー未確認**。初回の案内や機器の許可は環境で異なり未確認。

手数はパートとクリップを選択済み、必要な欄が見える状態から。クリック・ドラッグ・キーの組み合わせ・入力を各1手とし、一覧を開いて選ぶと2手。数値の置換は欄を押す＋入力で2手。OSのファイル選択と追加確認は含めない。初期キーは commands.js:1–9。Ctrl+K→語句→結果を押すと3手（commands.js:64–87,130–136）。

| 作る人がしたいこと | 定番の手順と出典のリンク | 今のTheorenoneの手順と場所 | 差 | 直すか |
|---|---|---|---|---|
| パンの線を描く | [Live][l1] A→パン→線を押す<br>[FL][f2] パンを右クリック→Create automation clip→右クリックで点。—<br>[Logic][p28][補][p27] A→Pan→空白をダブルクリック | 「エフェクト」→「オートメーション」まで1手。パンは候補外。— model.js:8,1192、studio.js:1410 | 左右の位置は一定。線の作成は完了不可 | 直す。一節だけ広げたい |
| パンの点を直す | [Live][l1] A→点を引く<br>[FL][f2] 点を引く。Shiftで高さ固定<br>[Logic][p13][補][p28] A→点を縦横に引く | 代用は「パン」の数値→Enterで3手。 app.js:1288,1421–1440 | 全体が変わる。点の移動は未対応 | 直す。位置を拍に合わせる |
| パンの点を消す | [Live][l1] A→点を押す<br>[FL][f2] 右Alt＋クリック<br>[Logic][p3] 点を選びDelete | 「エフェクト」1手でも対象点なし。— studio.js:1410,1632–1645 | 一点だけ戻す操作も対象外 | 直す。線と一緒に用意 |
| 途中の区間の余韻を残す | [Live][l3] Ctrl+Shift+R→長さを延ばす。余韻だけの自動抽出は未確認<br>[FL][f3] 範囲指定→Ctrl+R→Leave remainder<br>[Logic][p5] 開始・終了→Include Audio Tail。— | 「区間書き出し」1手。曲末以外は「響きが消えるまで残す」が無効。— export-tail.js:1–5、bounce.js:45–46 | 終了を延ばすと後続音も入る | 直す。間奏だけで響きを判断したい |
| 効果の線を描く | [Live][l1] A→効果のつまみ→線を押す<br>[FL][f2] 対応つまみを右クリック→Create automation clip→右クリック。—<br>[Logic][p28][補][p27] A→効果と項目→鉛筆で引く | 「エフェクト」→「残響 %」選択→「時刻」「値」→「追加・更新」8手。— studio.js:1410–1414,1629 | ほかにディレイ、ドライブ、ローパス。再生中の操作記録もある（1614–1627） | 直す。音量と同じ場所で描く |
| 効果の点を直す | [Live][l1] A→点を引く<br>[FL][f2] 点を引く。Ctrlで横移動を止める<br>[Logic][p13][補][p28] A→点を引く | 残響の欄で同じ「時刻」と新しい「値」→「追加・更新」5手。— studio.js:1546–1550,1629 | 別時刻は追加。移動は「複数レーンの制御点をまとめて編集」→点→移動量→「選択に反映」5手（1564–1607） | 直す。拍を見ながら引きたい |
| 効果の点を消す | [Live][l1] A→点を押す<br>[FL][f2] 右Alt＋クリック<br>[Logic][p3] 点→Delete | 残響の欄で「目盛…×」1手。— studio.js:1632–1645 | 手数は同等。目盛から探す | 直す。曲の上でも消せるように |
| 一つのパートに残響を加える | [Live][l0][補][l4] Ctrl+Alt+M→残響の戻り先への送りを上げる<br>[FL][f1][補][f7] F9→枠で残響を選ぶ<br>[Logic][p2] Audio FX枠で残響を選ぶ。— | 「エフェクト」→「残響」を引く2手。— index.html:2244、live-effects.js:291–335 | 共有の送りを作らず試せる | 直さない。響きの量をすぐ聴ける |
| 送りで響きを共有する | [Live][l0][補][l4] Ctrl+Alt+M→残響を置いた戻り先へのSendを回す<br>[FL][f0][補][f7] F9→送り元→送り先下のスイッチ→量を回す<br>[Logic][p12][補][p16] Sendでバスを選び、送り量を回す。Shift＋クリックで送り先を表示 | 響きを設定済みのバスへ「エフェクト」→「出力経路・サイドチェイン」→「追加センド ／ リターン」→バス選択→「センド量 %」→「センドを追加・更新」8手。— studio.js:1396–1401,1456–1470 | 送り先の効果は「音源・素材」側のBusで別に指定（instruments.js:625–638） | 直す。送り量をすぐ試したい |
| 複数のソロを解除する | [Live][l0] Ctrlを押しながら対象のSを戻す。複数選択ならまとめて切替<br>[FL][f0] Ctrl＋右クリックで全消音解除。元の消音維持は設定次第<br>[Logic][p1] Option＋点灯中のS | 「ミキサー」で点灯中の「S」を順に押す。3個で3手。— workspace.js:307–334 | 消音を保ったまま一括で戻すキーは未確認 | 直す。すぐ全体に戻る |
| 複数のミュートを解除する | [Live][l0][補][l4] 対象を複数選択→0<br>[FL][f0] 消音ボタンをCtrl＋右クリック<br>[Logic][p1] 点灯中のMを⌘＋クリック | 「ミキサー」で点灯中の「M」を押す。3個で3手。— workspace.js:307–334 | 数に比例する | 直す。書き出し前の解除漏れを防ぐ |
| 曲を開く | [Live][l4] Ctrl+O→曲<br>[FL][f4] Ctrl+O→曲<br>[Logic][p14] ⌘O→曲 | 「開く」1手→ファイル選択。Ctrl+Oは初期割当外。index.html:2233、commands.js:1–9、songs.rs:140–182 | Windowsの共通キーが空いている | 直す。曲を切り替えやすい |
| 音量・パンを初期値に戻す | [Live][l4] Deleteまたはダブルクリック<br>[FL][f8] Alt＋クリック<br>[Logic][p0][補][p16] Option＋クリック | 「音量」に80、「パン」に0→各Enter、各3手。model.js:3–7、app.js:1421–1440 | 初期値を覚える必要がある | 本人に聞く。ダブルクリックかAlt＋クリックか。誤操作の起き方が違う |
| 音量・パンを細かく動かす | [Live][l4] Shift＋ドラッグ<br>[FL][f8] Ctrl＋ドラッグ<br>[Logic][p0] Shift＋音量をドラッグ。パンは未確認 | 各数値を1だけ変えEnter、各3手。app.js:1286–1288,1421–1440 | 整数刻み。修飾キーでドラッグの感度を下げる処理は未確認 | 本人に聞く。ShiftかCtrlか、数値入力を使うか |
| 効果の順を替える | [Live][l2][補][l4] Ctrl+Alt+Mでミキサー表示。効果の見出しを引く<br>[FL][f1] Shift＋ホイールで上下へ<br>[Logic][p2] 枠を目的地まで引く。Option併用は複製 | 挿入一覧の「↑」「↓」で1段1手。— instruments.js:892–905 | 3段なら3手。隣同士は楽 | 直さない。短い列なら順を試せる |
| 効果を切って比べる | [Live][l2] 効果のオン・オフを押す。—<br>[FL][f1] 枠の有効スイッチを押す。—<br>[Logic][p2] Option＋枠をクリック | 挿入一覧（「ミキサー」内の「音源」→「エフェクト」、workspace.js:319–327）で「バイパス」→「復帰」計2手。— instruments.js:888–891、studio.js:223 | 同等。試奏では挿入効果を通らないので曲を再生する | 直さない。設定を残して往復できる |
| パートの処理前後を聴く | [Live][l2] 各効果の有効ボタンを切り替える。—<br>[FL][f0][補][f7] F9→列のFXで一括切替<br>[Logic][p2] 枠を縦になぞって複数を切る。Option＋クリックで単独切替 | 「エフェクト」→「A 処理前」→「B 処理後」3手。— studio.js:1395、live-effects.js:355–366 | 停止中でも再生開始。バスと全体は共通で、他の比較中は使えない | 直さない。曲の中で違いを聴ける |
| 効果を外す | [Live][l2] 見出し→Delete<br>[FL][f1] 枠のメニュー→Delete。—<br>[Logic][p2] 枠の矢印→No Plug-in。— | 挿入一覧の「削除」1手。別の「エフェクト」→「エフェクトをすべて外す」は2手。— instruments.js:906–909、studio.js:1403、live-effects.js:347–353 | 後者は挿入効果を残す。説明はボタンの補足にある | 直す。何が残るか表示する |
| 効果を足す | [Live][l2][補][l4] 一覧で効果を選びEnter<br>[FL][f1][補][f7] F9→空き枠で効果を選ぶ<br>[Logic][p2] 空きAudio FX枠→効果。— | 「ミキサー」の「音源」→「エフェクト」→既定の「リミッター 上限」を「挿入」3手。— workspace.js:319–327、studio.js:215–223、instruments.js:716–734 | 挿入一覧は「FX」と別の場所 | 直す。「FX」からも挿入一覧を開く |
| 音量・パンを数値で決める | [Live][l4] 選んで数字キー<br>[FL][f8] 左ボタンを押したまま数値入力<br>[Logic][p0][補][p16] 音量とパンを引く。数値入力・キーは未確認 | 「音量」「パン」の数値→Enterで各3手。Escで取消。Ctrl+Kでも検索可。app.js:1286–1288,1421–1440、commands.js:48–59 | 入力欄が見える。ミキサー側は表示のみ（workspace.js:278–305） | 直さない。正確に戻せる |
| 曲全体の音量を変える | [Live][l0][補][l4] Ctrl+Alt+M→Main音量を引く<br>[FL][f15][補][f7] F9→Master音量を引く<br>[Logic][p20] 出力の音量を引く。— | 「ミキサー」→「全体」の「音量」を引く2手。Escで取消。index.html:2244、song-volume.js:28–69 | 右端に固定。個別の音量を保てる | 直さない。全体をすぐ調整できる |
| 音量の線を描く | [Live][l1] A→音量→線を押す<br>[FL][f2] 音量を右クリック→Create automation clip→右クリック。—<br>[Logic][p28][補][p27] A→Volume→空白をダブルクリック | 「音量の線」→線を引く2手。— volume-line.js:216–221,346–365 | 元の音量に対する割合。曲の上で描ける | 直さない。音の位置を見て試せる |
| 音量の点を直す | [Live][l1] A→点を引く<br>[FL][f2] 点を引く。Shiftで高さ固定<br>[Logic][p13][補][p28] A→点を引く | 線を表示中に点を引く1手。Escで取消。volume-line.js:312–330,346–365 | 同等。共有クリップの点は全配置に反映（268） | 直さない。やり直せる |
| 音量の点を消す | [Live][l1] A→点を押す<br>[FL][f2] 右Alt＋クリック<br>[Logic][p3] 点→Delete | 点を右クリック、または点にフォーカスしてDelete。各1手。volume-line.js:333–345 | Logicと同じキーも使える | 直さない。すぐ戻せる |
| 音の出始め・終わりをなだらかにする | [Live][l5] 音声の端を引く。取っ手を選びDeleteで解除か既定値<br>[FL][f16] 音声の上端の三角を横に引く。—<br>[Logic][p4] フェード用の道具で端を引く。— | 配置の「◢」を右か「◣」を左へ引く。片側1手。— volume-line.js:413–425。音声素材は「フェードイン」「フェードアウト」各数値→「反映」各3手（studio.js:849–866） | 配置は音量の点を使う。既存点と衝突すると中止（volume-line.js:92–105） | 直さない。元の点を守れる |
| 複数のパートだけ聴く | [Live][l0] Sでソロ、Ctrl＋クリックで追加<br>[FL][f0] Ctrl＋左クリックでソロ。任意の複数追加は未確認<br>[Logic][p1] Sでソロ。複数はSを横になぞる | 「ミキサー」→各「S」、2パートで3手。文字キーSは初期割当外。workspace.js:307–334、commands.js:1–9 | 修飾キーなしで追加できる | 本人に聞く。追加式を保つか、通常は一つでCtrl併用時だけ追加か |
| 複数のパートを消音する | [Live][l0][補][l4] 複数選択→0<br>[FL][f0] 各消音ボタンを左クリック。Ctrl＋右クリックで全解除<br>[Logic][p1] Mで消音。複数はMを横になぞる | 「ミキサー」→各「M」、2パートで3手。文字キーMは初期割当外。workspace.js:307–334、commands.js:1–9 | 離れたパートにも使える | 本人に聞く。Mと0のどちらを使うか、ボタンのままか |
| 左右の大きさを見る | [Live][l12][補][l4] Ctrl+Alt+M→各列のメーター<br>[FL][f0][補][f7] F9→各列のメーター<br>[Logic][p0][補][p33] Spaceで再生→音量横のメーター | Space→「ミキサー」2手。各列の左右にポインターを置くと数値。workspace.js:1077–1091、song-volume.js:93–105 | 曲全体は上部にも表示（index.html:2345） | 直さない。演奏中に確認できる |
| 音割れの恐れを見つける | [Live][l12] 外部出力の赤表示と超過量を見る。—<br>[FL][f15] Masterの橙色を見て下げる。—<br>[Logic][p26] 出力の最大値が赤なら下げる。— | 再生中の「音が大きすぎます」を確認0手。「全体」の最大値を押し記録を消す1手。— song-volume.js:70–115 | 0 dB以上で警告。短い山も保持。実際の歪みの判定ではない | 直さない。下げて再確認できる |
| 曲全体をWAVにする | [Live][l3] Ctrl+Shift+R→Main→全長とWAV→Export<br>[FL][f3][補][f7] Ctrl+R→範囲を外したSong→開始<br>[Logic][p5] ファイル→Bounce→Project or Section→全長とPCM→Bounce。— | 「WAV 書き出し」1手。— index.html:2240、app.js:646–655、bounce.js:5–19 | 44.1 kHz、余韻あり。設定を通らず短い | 直さない。すぐ聴き返せる |
| 区間だけ書き出す | [Live][l3] 区間を選択→Ctrl+Shift+R→開始と長さ→Export<br>[FL][f3] 時間範囲を選択→Ctrl+R→Song<br>[Logic][p5] Project or Sectionで開始と終了を指定→Bounce。— | 「区間書き出し」→「書き出し ↓」2手。初期範囲は選択クリップ。— app.js:1292,1404、studio.js:899–925,1063–1076 | 任意範囲は開始・終了フレームの入力でさらに4手。区間名でも選択可（935–951） | 直す。選んだ小節もそのまま使いたい |
| パート別に出す | [Live][l3] Ctrl+Shift+R→All Individual Tracks<br>[FL][f3] Ctrl+R→Split mixer tracks<br>[Logic][p6][補][p33] ⇧⌘E→形式と名前→保存 | 「区間書き出し」→「曲全体」→「各トラックを個別に」を選択→「書き出し ↓」5手。— studio.js:900–914、bounce.js:60–75,290–299 | 複数はZIP。FLはミキサー単位、Liveは戻り先と全体も含む | 直さない。一度で揃う |
| MP3などにする | [Live][l3] Ctrl+Shift+R→Encode MP3。PCM併用可<br>[FL][f3][補][f7] Ctrl+Shift+R→MP3。複数形式も可<br>[Logic][p5] MP3などの出力先を複数選べる。— | 「区間書き出し」→「曲全体」→「mp3」を選択→「書き出し ↓」5手。「全形式 ZIP」なら4手。— studio.js:903,1069–1076、bounce.js:1–16、encode.rs:8 | 7形式。MP3は48 kHz以下。Ctrl+Shift+Rは初期割当外 | 本人に聞く。共通の設定画面を開くか、MP3を直接出すか |
| 曲末の余韻を残す | [Live][l3] Ctrl+Shift+R→長さを延ばす。Render as Loopは余韻を先頭に回す<br>[FL][f3] Ctrl+R→Leave remainder<br>[Logic][p5] Include Audio Tailを選ぶ。— | 「WAV 書き出し」1手。詳細は「区間書き出し」→「曲全体」で「響きが消えるまで残す」が自動で入る→「書き出し ↓」3手。— app.js:654、export-tail.js:1–30、bounce.js:85–89 | 画面経由は最長10秒延長、全長900秒などの制限あり。小さい末尾は切る | 直す。長い響きが上限に届いたら知らせる |
| 曲を保存する | [Live][l4] Ctrl+S<br>[FL][f4] Ctrl+S<br>[Logic][p7][補][p33] ⌘S | 「保存」またはCtrl+S、1手。index.html:2239、app.js:499–544,2000–2006 | 同等。失敗時は別名保存の確認が出る | 直さない。作業を保てる |
| 別名で保存する | [Live][l4] Ctrl+Shift+S→名前<br>[FL][f4] Ctrl+Shift+S→名前<br>[Logic][p7][補][p33] ⇧⌘S→名前 | 「別名で保存」またはCtrl+Shift+S、1手→名前を指定。commands.js:5、app.js:2000–2006、songs.rs:164–182 | 同等。元の版を残せる | 直さない。比較用の版を作れる |
| 最近の曲を開く | [Live][l3] ファイル→Open Recent Set→曲。—<br>[FL][f4] ファイル下部の履歴、またはAlt＋1〜0<br>[Logic][p14] ファイル→Open Recent→曲。— | 「最近の曲」→曲名2手。試聴を挟むと3手。— index.html:2233、recent-songs.js:127–136、songs.rs:66–78 | 開く前に音で探せる。素材不足などで試聴不可の場合あり（recent-songs.js:68–77） | 直さない。曲名を忘れても探せる |
| 異常終了後に戻す | [Live][l8] Liveを再起動→復元を承認。—<br>[FL][f4] ファイル→Revert to last backup。—<br>[Logic][p7] 曲を開き直し自動保存版を選ぶ。— | 再起動後は自動で0手。端末の新しい下書きを検査し、読めなければ画面側の保存も確認。— recovery.js:36–67、app.js:5,2085–2103 | 比較案も元の曲が一致すれば復帰。破損時は「プロジェクト」→「読めない自動保存から曲のテキストを取り出す」2手（project.js:266） | 直さない。採用前の案も区別する |
| キーを割り当てる | [Live][l7][補][l4] Ctrl+K→対象→キー→終了<br>[FL][f14] 一般設定→Manage shortcutsで対象を変更。対象限定。—<br>[Logic][p8] キーコマンドで項目→Learn by Key Label→キー→学習終了。— | Ctrl+K→操作名入力→「キーを割り当てる」→キー、4手。Esc取消。commands.js:136–164,182–188 | 検索と割当が同じ場所。重複は警告 | 直さない。不足するキーを自分で補える |
| 音声出力を替える | [Live][l6][補][l4] Ctrl+,→Audio→ドライバーと機器<br>[FL][f5] Audio settings→Device。—<br>[Logic][p9] 設定→オーディオ→デバイス。— | 「ログ」→「音声出力」の登録済み機器を選択→「音声出力に再接続」4手。新規は「出力先を選択」。— workspace.js:123–149、devices.js:138–168 | 「ログ」から機器設定を想像しにくい。新規選択は環境依存 | 直す。「音声・MIDI」を入口に併記 |
| MIDI鍵盤を選ぶ | [Live][l10][補][l4] Ctrl+,→Tempo & MIDI→入力のTrackを有効化<br>[FL][f6][補][f7] F10→Inputで機器→Enable<br>[Logic][p34] 設定→MIDI→入力で機器をオン。— | 「ログ」→「MIDI 鍵盤を検出」→機器選択4手。— workspace.js:123、devices.js:87–115 | 弾いた音は「鳴らした音を入れる」がオンなら曲に入る。複数を同時に有効化する手順は未確認 | 直す。音声設定と同じ入口で見つけたい |
| 初めて音を出す | [Live][l10][補][l2] 楽器をMIDIトラックに置き入力を聴ける状態にする→M→中央段の文字キー<br>[FL][f7][補][f12] F6→楽器の行のマスを押し、パターンをSpaceで再生<br>[Logic][p21] ソフトウェア音源を選択→⌘K→文字キー | 初期の「ピアノロール」で左の鍵盤を押す1手。— model.js:3–7、recovery.js:56、workspace.js:912、index.html:2243、app.js:1859–1883 | 初期音色Keys。空の4小節なのでSpaceだけでは鳴らない。各社の初回起動直後の表示は未確認 | 直す。空の曲だけ鍵盤で試せると示す |
| 説明を探す | [Live][l6] ?→知りたい箇所にポインターを置く<br>[FL][f7] F1でヘルプ<br>[Logic][p10][補][p33] Shift+/→対象にポインターを置く | Ctrl+K→「パン」などを入力して候補を見る2手。対象を押せば3手。commands.js:48–59,95–114,130–136 | 操作は探せる。補足は個別にあるがF1の説明画面は未確認 | 直す。検索結果に音への効き方を添える |

[f0]: https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/mixer.htm
[f1]: https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/mixer_plugin.htm
[f12]: https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/channelrack.htm
[f14]: https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/envsettings_general.htm
[f15]: https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/mixer_levelsandmixing.htm
[f16]: https://www.image-line.com/fl-studio-learning-content/fl-studio-online-manual/html/playlist_audioclip.htm
[f2]: https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/playlist_automationclip.htm
[f3]: https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/fformats_save_export.htm
[f4]: https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/menu_file.htm
[f5]: https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/envsettings_audio.htm
[f6]: https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/envsettings_midi.htm
[f7]: https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/basics_shortcuts.htm
[f8]: https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/basics_interface.htm
[l0]: https://www.ableton.com/en/live-manual/12/mixing/
[l1]: https://www.ableton.com/en/live-manual/12/automation-and-editing-envelopes/
[l10]: https://www.ableton.com/en/live-manual/12/routing-and-i-o/
[l12]: https://www.ableton.com/en/live-manual/12/the-mixer/
[l2]: https://www.ableton.com/en/live-manual/12/working-with-instruments-and-effects/
[l3]: https://www.ableton.com/en/live-manual/12/managing-files-and-sets/
[l4]: https://www.ableton.com/en/live-manual/12/live-keyboard-shortcuts/
[l5]: https://www.ableton.com/en/live-manual/12/arrangement-view/
[l6]: https://www.ableton.com/en/live-manual/12/first-steps/
[l7]: https://www.ableton.com/en/live-manual/12/midi-and-key-remote-control/
[l8]: https://help.ableton.com/hc/en-us/articles/115001878844-Recovering-a-Set-manually-after-a-crash
[p0]: https://support.apple.com/en-asia/guide/logicpro/lgcp8ec34eec/mac
[p1]: https://support.apple.com/en-ke/guide/logicpro/lgcpbc21a09d/mac
[p10]: https://support.apple.com/en-eg/guide/logicpro/lgcpa0902aeb/12.3/mac/15.6
[p12]: https://support.apple.com/en-am/guide/logicpro/lgcp8ea0091c/10.7/mac/11.0
[p13]: https://support.apple.com/guide/logicpro/adjust-automation-points-track-lgcp5d5e5427/mac
[p14]: https://support.apple.com/en-lamr/guide/logicpro/lgcpce1280f1/13.0/mac/27
[p16]: https://support.apple.com/en-au/guide/logicpro/lgcpeea2e44c/10.7/mac/11.0
[p2]: https://support.apple.com/en-tm/guide/logicpro/lgcpbc218a22/mac
[p20]: https://support.apple.com/en-qa/guide/logicpro/lgcp4bf56954/mac
[p21]: https://support.apple.com/en-mo/guide/logicpro/lgcpb19cbd34/12.3/mac/15.6
[p26]: https://support.apple.com/en-lamr/guide/logicpro/lgcp8ec1ad64/mac
[p27]: https://support.apple.com/guide/logicpro/add-and-adjust-automation-points-lgcpb1a3327b/10.7/mac/11.0
[p28]: https://support.apple.com/en-euro/guide/logicpro/lgcpb1a3f099/10.7/mac/11.0
[p3]: https://support.apple.com/en-ca/guide/logicpro/lgcpb1a5cb14/mac
[p33]: https://support.apple.com/en-nz/guide/logicpro/lgcp02bf31b6/mac
[p34]: https://support.apple.com/en-ph/guide/logicpro/inputs-settings-lgcp418a5bbb/13.0/mac/27
[p4]: https://support.apple.com/en-afri/guide/logicpro/lgcpf7c0ee6c/10.7/mac/11.0
[p5]: https://support.apple.com/en-is/guide/logicpro/lgcp785a41c3/mac
[p6]: https://support.apple.com/en-ke/guide/logicpro/lgcpb27f70f9/10.7/mac/11.0
[p7]: https://support.apple.com/en-mo/guide/logicpro/lgcpce128e82/mac
[p8]: https://support.apple.com/en-bw/guide/logicpro/lgcp41ff6979/mac
[p9]: https://support.apple.com/en-is/guide/logicpro/lgcpebe7fb26/mac
