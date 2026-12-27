Theorenone はコードだけで確認し、画面操作と出音は未確認です。

## 直す価値の高い順

1. **試奏で音が残る**。「ログ」では「試奏のみ・録音なし」。今は別の場所の「鳴らした音を入れる」を確認する。接続先の横にも同じスイッチと現在の状態を出し、弾く前に切り替えられるようにする。workspace.js、listening.js（小）
2. **一節だけ囲んで選ぶ**。今は空きマスを押すと音が入り、一音ずつ選ぶ。空きマスから囲んで選び、Esc なら元の選択に戻す。クリックでの入力は残す。app.js、selection.js（中）　クリックで音を置く今の動きと、同じ場所を引く動きが重なる。Live・Logic式の「引くと選ぶ」か、FL式の「Ctrlを押して引く」かで割れるが、クリックで置く、引くと囲む、に決めた(管理側。本人が後で変えられる)。
3. **選んだ音だけ聴く**。今は一音ずつ押すか、ほかの音も含めて聴く。「選択音を聴く」で元の間隔と強さのまま鳴らし、停止後も選択を残す。listening.js、app.js（中）
4. **拍の少し前に置く**。今は「ずれ (ms)」に数値を入れる。Alt を押して横に動かし、離した位置で鳴らす。既存のずれとの二重適用を避ける。app.js、feel-panel.js（中）
5. **一節をだんだん強くする**。今は一音ずつ数値を直す。選択中の音に始点から終点まで線を引き、「変更前」と「変更案」を聴いて適用する。listening.js、index.html（中）
6. **低音を一段上で試す**。今は ↑ を12回か「聴き比べ」で高さを指定する。選択音をキー一組で12半音動かす。割り当ては下表で相談。selection.js、commands.js（小）
7. **三連の長さをそろえる**。今は「グリッド」と「音の長さ」で別々に 1/12 を選ぶ。「八分三連」と併記し、長さに「グリッドと同じ」を用意する。index.html、app.js（小）

## 音を入れて直す

Live は Ableton Live 12、FL は FL Studio（ともに Windows）、Logic は Logic Pro（Mac）。製品名から公式の該当ページを開ける。「未確認」は開いた説明で裏を取れなかった所。キーを示さないマウス操作は修飾キー不要。専用の短縮キーは記載が確認できたものだけを示す。

場所は src/ 以下。「聴き比べ」を閉じ、編集できるクリップのマス目を開き、対象の選択や機器の接続は済んだ状態から数える。クリック、ドラッグ、キーの組み合わせ、数値入力、ホイール一刻みを各1手とし、修飾キー付きのマウス操作は合わせて1手。選択欄は開いて選ぶまで2手。数値は欄を押す、入力、Tab で3手。キーは初期設定。Ctrl+K の検索と割り当て（commands.js:2–8,77–175）、直接処理するキー（app.js:1989–2048、selection.js:90–165）の両方を確認した。

| 作る人がしたいこと | 定番の手順と出典のリンク | 今のTheorenoneの手順と場所 | 差 | 直すか |
|---|---|---|---|---|
| 再生中に鍵盤で入れる | [Live][R] 録音待機→[F9][K]で録音し弾く<br>[FL][F] 楽器を選び[R→Space][S]で弾く<br>[Logic][r1] 楽器を選び R で録音し弾く | 「鳴らした音を入れる」がオンなら再生中に弾いて離す1手。初回は「ログ」→「MIDI 鍵盤を検出」→機器選択で＋4手。workspace.js:99,123,1018、devices.js:49–115、listening.js:166–174,326–372 | 初期値はオン。「試奏のみ・録音なし」と食い違う | 直す。試奏が曲に残り得る |
| 一節を囲む | [Live][E] 空白からドラッグ<br>[FL][P] Ctrl＋ドラッグ<br>[Logic][a323] 空白からドラッグ | 空きマスは入力。代わりに各音を Shift＋クリック、8音なら8手。app.js:1906–1927、selection.js:90–115 | 囲む操作を確認できず。離れた行ほど手間 | 直す。聴き直す範囲をすぐ選びたい<br>**決めた(管理側。本人が後で変えられる)**　鍵盤のパートはクリックで置く、引くと囲む、Shiftを押して引くと足す。ドラムは引くと連続で置き、Shiftを押して引くと囲む |
| 選んだ音を聴く | [Live][E] Preview をオンにして音を選ぶ<br>[FL][b5] 再生中の試聴をオンにして音を押す。[左Alt＋右クリック][S]でも試聴<br>[Logic][b2] [Option＋O][b3]で MIDI Out をオンにして選ぶ | 通常音をクリックして離す1手。「聴き比べ」→「変更前」なら2手。選択の少し前から全トラックを聴く。app.js:1925–1937,1983、listening.js:24–27,620–639,697 | 一音は即時。複数選択だけを元の間隔で鳴らす操作は未確認。各社も選択だけの連続再生は未確認 | 直す。伴奏に隠れた響きを確かめたい |
| マス目から外す | [Live][K] Alt＋ドラッグ。Ctrl＋4 で切替<br>[FL][b5] Alt＋ドラッグか Snap の none<br>[Logic][a325] ドラッグ中に Control＋Shift で最小刻み | 「音符」→「ずれ (ms)」に入力3手。app.js:1272–1275,1463,1944–1948、index.html:2327–2332 | 発音だけずらせる。横ドラッグは常にマス単位 | 直す。少し早めた音をすぐ比較したい |
| 強さを線で変える | [Live][E] B→強さの欄を Alt＋ドラッグ<br>[FL][P] Shift＋左ドラッグで水平。傾いた直線は未確認<br>[Logic][a329] 強さのつまみは確認。直線は未確認 | 「音符」→「強さ」を個別入力。8音を順に選ぶと8×4＝32手。app.js:1273,1468、listening.js:531 | 一律の加減はあるが始点と終点の指定は未確認 | 直す。盛り上がりを何度も試せる |
| 1オクターブ動かす | [Live][E] Shift＋↑↓<br>[FL][b5] Ctrl＋↑↓<br>[Logic][b7] Option＋Shift＋↑↓ | ↑か↓を12手。または「聴き比べ」→「高さ」（初期）を±12までドラッグ→「このクリップに適用」3手。selection.js:91–105,153–165、listening.js:35,686–692,701–709 | Z/X は弾く鍵盤用。どちらの修飾キーも音の移動には効かない（「移調・変換」は配置用。studio.js:2106–2114） | 本人に聞く。Live 式の Shift か FL 式の Ctrl か<br>**決めた(管理側。本人が後で変えられる)**　Shift＋↑↓ |
| 三連で置く | [Live][K] Ctrl＋3→[B で描く][E]<br>[FL][b5] Snap を 1/3 Beat にして[P で置く][P]<br>[Logic][a324] Snap で三連の音価を選び[鉛筆で置く][A] | 「グリッド」「音の長さ」を各 1/12→3マスを押す7手。index.html:2327–2333、app.js:31,1908 | 八分三連。1/24 は一覧になく「ノリ」の十六分三連は表示用の換算（feel-panel.js:229） | 直す。刻みと長さを取り違えやすい |
| まとめて強さを変える | [Live][K] 強さの欄で選択後 Ctrl＋↑↓<br>[FL][P] 強さの欄で Shift＋左ドラッグしてそろえる<br>[Logic][a329] 複数選んで強さのつまみを動かす | 「聴き比べ」→「打つ強さ」を選ぶ→ドラッグ→「このクリップに適用」5手。listening.js:17–29,38,531,674–709 | 全音に同じ量を足し引き。適用前に聴ける。ドラムは「弱／通常／強」1手（index.html:2340、app.js:205–209） | 本人に聞く。強弱の差を保つか、同じ値にそろえるか<br>**決めた(管理側。本人が後で変えられる)**　差を保つ |
| 一音の強さを変える | [Live][K] 音を Alt＋ドラッグ<br>[FL][P] 強さを表示し音上で Alt＋ホイール<br>[Logic][a329] 一音選び強さのつまみを動かす | 「音符」の「強さ」へ数値入力3手。app.js:1272–1274,1468 | 値は正確。耳で探るには入力を繰り返す | 直す。欄を上下にドラッグして試聴できると速い |
| 選んだ所を拡大する | [Live][E] Z で選択に合わせ X で全体<br>[FL][S] Shift＋5 で時間選択に合わせ Shift＋4 で全体<br>[Logic][b3] Z で選択または全体に合わせる | 「横」「縦」の＋／−を各1手ずつ。縦は Ctrl または Alt＋ホイール1手。index.html:2334–2335、app.js:1656–1665,2050–2058 | 選択に合わせる操作は未確認。Z/X は鍵盤の高さ（listening.js:427） | 直す。長い曲で一節に戻りやすくする |
| 長さを伸ばす | [Live][E] Shift＋→<br>[FL][P] 右端を右へドラッグ<br>[Logic][a328] 右端を右へドラッグ | 音の右端を右へドラッグ1手。app.js:1839,1940–1946,1974–1982 | 複数も同じ量だけ伸びる。Shift＋→ は未対応 | 直さない。直接1手で済む |
| 長さを縮める | [Live][E] Shift＋←<br>[FL][P] 右端を左へドラッグ<br>[Logic][a328] 右端を左へドラッグ | 右端を左へドラッグ1手。app.js:1940–1946,1982 | 最短は1マス。Shift＋← は未対応 | 直さない。細かくするには刻みを替えられる |
| グリッドを替える | [Live][K] Ctrl＋1 で細かく、Ctrl＋2 で粗く<br>[FL][b5] Snap で刻みを選ぶ<br>[Logic][a324] Snap で音価を選ぶ | 「グリッド」を開き 1/4、1/8、1/16、1/32、1/12 から選ぶ2手。index.html:2327–2332、app.js:1666 | FL、Logic と同じ選び方。Ctrl＋1/2 は未確認 | 直さない。指定値に直接移れる |
| 見たい所に移る | [Live][E] 時間目盛を横ドラッグ。PageUp/Down で上下<br>[FL][S] 中ボタンでドラッグ。Shift＋0 で再生位置<br>[Logic][b1] Control＋Option で範囲を囲み拡大 | 「再生位置へ」1手。任意位置なら上の目盛→「再生位置へ」2手。index.html:2319、app.js:1866–1870,2070–2077 | 後者は再生位置も変える。再生位置への復帰は速い | 直さない。再生中の場所を追える |
| 再生中にPCで入れる | [Live][K] M で鍵盤化→[録音待機][R]→F9 で弾く<br>[FL][S] Ctrl＋T→R→Space で[録音][F]<br>[Logic][T] ⌘K で鍵盤を開き[R で録音][r1] | 「鳴らした音を入れる」オンで A、W、S などを押して離す1手。停止からなら Space も押し2手。commands.js:2、listening.js:361–371,417–429,467 | 鍵盤表示中は切替不要。「聴き比べ」中は「閉じる」が先（同:45–58） | 直さない。すぐ弾ける |
| 停止中に鍵盤で入れる | [Live][R] 録音待機→Preview→位置を押し、鍵を押したまま→<br>[FL][r6] [Ctrl＋E][S]で一音ずつ入力<br>[Logic][A] MIDI In をオンにし[鍵盤を弾く][a2002] | 「鳴らした音を入れる」オンで弾いて離す1手。長さ変更は「音の長さ」＋2手。devices.js:55、listening.js:326–338,372–380 | 離すと自動で進む。Live の→が不要 | 直さない。自分の速さで入る |
| 停止中にPCで入れる | [Live][R] [M][K]→録音待機と Preview→位置を押し、文字キーを押しながら→<br>[FL][r6] [Ctrl＋T、Ctrl＋E][S]→文字キー<br>[Logic][A] MIDI In→[⌘K][T]→文字キー | 「鳴らした音を入れる」オンで A 等を押して離す1手。「休み」1手、直前の入力は Backspace 1手。listening.js:13–14,227–238,373–380,422–429,467、app.js:2014–2017 | 休符も訂正も同じ場所で済む | 直さない。入力が途切れない |
| 和音を入れる | [Live][R] 複数の鍵を押したまま→<br>[FL][P] Chord Stamp で種類を選び根音を押す<br>[Logic][a2002] ステップ入力鍵盤の Chord をオンにし音を重ねる | 停止中「鳴らした音を入れる」で A・D・G を重ねて押し全部離す3手。listening.js:373–380,467 | 最後の鍵を離すまで同じ位置。種類を選ばず弾ける | 本人に聞く。自分で音を重ねるか、種類と根音から入れるか |
| ドラムを入れる | [Live][E] Drum Rack の行に B で描く<br>[FL][P] N で横になぞる<br>[Logic][b6] Step On/Off で行のマスを押す。Space で曲と聴く | ドラムの行で空きマスを押すか横になぞる1手。音からなぞると消す。app.js:1887–1896、pattern.js:359–378 | 「ステップ入力」を開かず連打を置ける。右クリックは選択 | 直さない。足すのも消すのも速い |
| マス目に置く | [Live][E] B で描画にして押す<br>[FL][P] P で描画にして左クリック<br>[Logic][A] 鉛筆で押す。Control＋クリックから作成も可 | 「音の長さ」を使い空きマスを押す1手。app.js:1671–1674,1906–1921 | 道具の切替不要。置いた音も鳴る | 直さない。最短で確かめられる |
| 消す | [Live][K] 選択→Delete<br>[FL][P] P で右クリック<br>[Logic][b4] 選択→Delete | 通常音を右クリック、または選択済みなら「削除」か Delete 1手。app.js:1272,1469–1473,1926、commands.js:7 | FL 式と Delete の両方が使える | 直さない。複数も一度で消せる |
| 横に動かす | [Live][E] ←→<br>[FL][S] Shift＋←→<br>[Logic][a325] 左右にドラッグ。Control で細かく動かす | 音の中央を横ドラッグ、または ←→ で1マス1手。app.js:1944–1948、selection.js:156–164 | Live と同じ。複数も動く | 直さない。拍をすぐ替えられる |
| 縦に動かす | [Live][E] 音を上下にドラッグ<br>[FL][P] P で上下にドラッグ<br>[Logic][a327] 音を上下にドラッグ | 音の中央を上下にドラッグ1手。app.js:1947–1956,1974–1983 | 同じ。離すとつかんだ音が鳴る | 直さない。高さを確認できる |
| 半音動かす | [Live][E] 通常の音階制限なしで ↑↓<br>[FL][b5] Shift＋↑↓<br>[Logic][b7] Option＋↑↓ | 選択音に ↑↓ 1手。selection.js:153–165 | Live と同じ。修飾キー不要 | 直さない。少しずつ直せる |
| 選択に足す | [Live][E] Shift＋ドラッグ<br>[FL][P] Ctrl＋Shift＋クリック<br>[Logic][a323] Shift＋クリック | Shift または Ctrl＋クリック1手。同じ高さ全部なら左の鍵を Shift＋クリック1手。app.js:1871–1881,1927、selection.js:15–22 | 一音も一行も1手 | 直さない。旋律から特定の高さを拾える |
| 全部選ぶ | [Live][E] Ctrl＋A<br>[FL][S] Ctrl＋A<br>[Logic][b3] ⌘A | マス目で Ctrl＋A 1手。selection.js:109–114 | 今のマス目が対象。曲全体には及ばない | 直さない。対象が絞れる |
| 直後に複製する | [Live][K] Ctrl＋D<br>[FL][S] Ctrl＋B<br>[Logic][a326] Option＋ドラッグで直後に置く | 選択音に Ctrl＋D 1手。selection.js:142–146、repeat-bars.js:95–99、index.html:2322 | 最後の音の末尾に並ぶ。「複製」はクリップ用。音が未選択だと Ctrl＋D は小節用 | 直さない。選択中は Live と同じ |
| コピーする | [Live][K] Ctrl＋C<br>[FL][S] Ctrl＋C<br>[Logic][a326] ⌘C | 選択音に Ctrl＋C 1手。selection.js:107–108,119–129 | 未選択だとクリップ。アプリ内に保持 | 直さない。定番と同じ |
| 貼り付ける | [Live][K] Ctrl＋V<br>[FL][S] Ctrl＋V<br>[Logic][a326] 再生位置で ⌘V | 上の目盛を押し Ctrl＋V で2手。位置指定済みなら1手。app.js:1866–1870、selection.js:133–139 | 再生位置を最寄りのマスに丸める | 直さない。拍に合わせやすい |
| 元に戻す | [Live][K] Ctrl＋Z<br>[FL][S] Ctrl＋Z。順に戻すなら Ctrl＋Alt＋Z<br>[Logic][r4] ⌘Z | 「↶ 元に戻す」か Ctrl＋Z 1手。index.html:2249、commands.js:3,13、app.js:121–130 | 一般的なキーで戻せる | 直さない。試す前に戻れる |

[R]: https://www.ableton.com/en/live-manual/12/recording-new-clips/
[K]: https://www.ableton.com/en/live-manual/12/live-keyboard-shortcuts/
[F]: https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/recording_scores.htm
[S]: https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/basics_shortcuts.htm
[r1]: https://support.apple.com/en-za/guide/logicpro/lgcpb1930718/10.7/mac/11.0
[E]: https://www.ableton.com/en/live-manual/12/editing-midi/
[P]: https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/pianoroll.htm
[a323]: https://support.apple.com/en-by/guide/logicpro/lgcpa906bc30/mac
[b5]: https://www.image-line.com/fl-studio-learning-content/fl-studio-online-manual/html/pianoroll_menu.htm
[b2]: https://support.apple.com/en-kg/guide/logicpro/lgcpa9111b0d/mac
[b3]: https://support.apple.com/en-tm/guide/logicpro/lgcp665bbccc/mac
[a325]: https://support.apple.com/en-by/guide/logicpro/lgcpa905f117/mac
[a329]: https://support.apple.com/en-by/guide/logicpro/lgcpa8fee137/mac
[b7]: https://support.apple.com/en-az/guide/logicpro/lgcpe8314fe2/mac
[a324]: https://support.apple.com/en-by/guide/logicpro/lgcpa9051d7a/mac
[A]: https://support.apple.com/en-by/guide/logicpro/lgcpa904cb3a/mac
[a328]: https://support.apple.com/en-by/guide/logicpro/lgcpa90a4474/mac
[b1]: https://support.apple.com/en-gu/guide/logicpro/lgcp5cbf2096/mac
[T]: https://support.apple.com/en-by/guide/logicpro/lgcpb19cbd34/mac
[r6]: https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/recording_step.htm
[a2002]: https://support.apple.com/en-by/guide/logicpro/use-step-input-recording-techniques-lgcpb19a8406/13.0/mac/27
[b6]: https://support.apple.com/en-gb/102117
[b4]: https://support.apple.com/en-asia/guide/logicpro/lgcpa9100075/mac
[a327]: https://support.apple.com/en-by/guide/logicpro/lgcpfa6e848c/mac
[a326]: https://support.apple.com/en-by/guide/logicpro/lgcpa917aaef/mac
[r4]: https://support.apple.com/en-is/guide/logicpro/lgcp1dbd67ab/mac
