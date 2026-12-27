Theorenone はコードを読んだだけで、画面操作と再生音は確かめていません。

## 直す価値の高い順

1. **複製の表示とキーを合わせる（小）**　伴奏だけ増やすつもりで「複製」横の Ctrl+D を押すと全パートが増える。まず誤表示を外し、全パートのボタンに対象とキーを明記。割り当て変更は本人判断。clip-menu.js、repeat-bars.js、index.html
2. **選んだ小節をそのまま聴く（中）**　サビの手前から戻って聴きたい。今は「区間ループ」が選択クリップの長さを使う。定規を引く→「区間ループ」で両端を固定し、選択を変えても維持。app.js、repeat-bars.js、range-edit.js
3. **クリップの端で長さを試す（中）**　最後の一拍を残すか迷う。今は「長さ (小節)」に数値入力。端を引いてこの配置の鳴る範囲だけ変え、戻せば元の音が出るようにする。song-lanes.js、clip-edit.js、model.js
4. **切った断片を一つに戻す（中）**　つなぎを直すたびに個別移動が必要。隣り合う断片を選ぶ→「結合」で位置と音を保った一つのクリップにする。song-lanes.js、clip-menu.js、clip-edit.js
5. **名前を頼りに頭出しする（小）**　今は「サビ」を押しても範囲選択だけ。名前の横の再生ボタン、または「次の区間」で先頭から聴く。bar-names-ui.js、repeat-bars.js、app.js
6. **曲の頭に戻る（小）**　ループ中は解除してから先頭ボタンを押す。Home でループを解除して曲頭へ。区間頭に戻る操作も残す。app.js、commands.js、index.html
7. **曲全体を一度に見る（小）**　後半で構成を見直すたびに縮小し、左へ戻る。「曲全体」で先頭から末尾まで収め、もう一度で元の位置と倍率へ。app.js、index.html、commands.js
8. **パートを丸ごと複製する（中）**　別の音色で同じ伴奏を試すには追加と貼り付けを繰り返す。行の「音符ごと複製」で独立した行を作る。song-lanes.js、clip-edit.js、project.js

## 手順の比較

Live は Ableton Live 12、FL は FL Studio（ともに Windows）、Logic は Logic Pro（Mac）。各製品名が公式手順へのリンク。† は Logic 10.7 の説明で確認。手順中の「？」は割り当て未確認。マウスだけの手順にも付けた。

Theorenone は src/ 以下。曲のテキストを使う行は編集欄を開いた状態から数える（Ctrl+K→「曲のテキスト」を検索、commands.js:96）。通常の音符クリップで、対象は選択済み、音符と小節は未選択、停止中、ループは切った状態から数える。クリック・ドラッグ・キーの組み合わせ・入力は各1手。欄へ移るクリックも含む。数値は欄を空にする操作を除く。「—」は専用操作を確認できず手数不明。既定キーは commands.js:1–9。Ctrl+K はボタン名・別名も検索する（commands.js:61–100）。以下は改善案で、キー変更は未決定。

| 作る人がしたいこと | 定番の手順と出典のリンク | 今のTheorenoneの手順と場所 | 差 | 直すか |
|---|---|---|---|---|
| クリップだけ複製 | [Live][a] 選択→Ctrl+D<br>[FL][ff] 選択→Ctrl+B で右へ<br>[Logic†][o0] Option＋ドラッグで別位置へ | 「複製」1手で行末。右クリックの表示は Ctrl+D だが実際は全パート。clip-menu.js:6,157、app.js:1483,2019、clip-edit.js:66、repeat-bars.js:11,95 | 表示を信じると曲全体が変わる | 直す。対象の誤表示を解消<br>**決めた(管理側。本人が後で変えられる)**　Ctrl+Dは、音符を選んでいれば音符、小節の範囲なら全パートのその小節、どちらでもなければクリップを直後に複製 |
| 複製先を選ぶ | [Live][a] Ctrl+D で複製<br>[FL][ff] Shift＋ドラッグ<br>[Logic†][o0] Option＋ドラッグ | 直後なら Ctrl+C→Ctrl+V の2手。末尾なら「複製」1手。clip-edit.js:22–25,66、index.html:2322 | 直後と末尾で操作が分かれる | 本人に聞く。末尾へ追加か、直後へ挿入か。Ctrl+D をどちらに使うかも確認<br>**決めた(管理側。本人が後で変えられる)**　直後。次のクリップがあれば間に入り、後ろがずれる |
| 選んだ範囲を反復再生 | [Live][a] 範囲選択→Ctrl+L<br>[FL][f] 定規を Ctrl＋ドラッグして再生<br>[Logic][gg] [定規上部を引き][n273]、C で切替 | 「区間ループ」→Space の2手はクリップ区間。定規を引いても範囲は別。任意範囲は—。app.js:812–814,1002、repeat-bars.js:44–47 | 前後を含めた比較が難しい | 直す。選択範囲を使う |
| 端を引いて長さを変える | [Live][b] 左右の端を引く（？）<br>[FL][fl3] 描画中に Shift＋端を引く<br>[Logic][n273] 下端の角を引く（？） | 「長さ (小節)」をクリック→数値→欄外の3手。端を引く操作は—。app.js:1295,1445–1451、song-lanes.js:118–151 | クリップ自体の長さが変わる。配置だけの調整と違う | 直す。共有先を保つ |
| クリップを結合 | [Live][a] 範囲選択→Ctrl+J<br>[FL][shortcut] 複数選択→Ctrl+G<br>[Logic][ll] 同じ行で選択→J | —。「ここで切る」はある。clip-menu.js:5–7,157、clip-edit.js:35、commands.js:61–100 | 一緒に動かす単位へ戻せない | 直す。つなぎを再利用 |
| 次の目印へ飛ぶ | [Live][b] 次の目印ボタン（？）<br>[FL][shortcut] Alt＋/ または * で前後へ（方向未確認）<br>[Logic][gg] Option＋. で次へ、両端も設定 | —。名前を見て定規をクリックなら1手。bar-names-ui.js:91–92、repeat-bars.js:44–47、song-lanes.js:206 | 名前を押すと選択だけ | 直す。次の入りをすぐ聴く |
| 曲の頭へ戻る | [Live][a] Home<br>[FL][shortcut] Home<br>[Logic][gg] Return | 「曲の先頭へ」1手。ループ中は「区間ループ」を切ってから計2手。Home は—。index.html:2250、app.js:1001–1004 | ループ中のボタンはクリップ頭へ戻る | 直す。曲頭と区間頭を分ける |
| 曲全体を収める | [Live][a] W で横、H で縦<br>[FL][shortcut] Shift+4 で横全体<br>[Logic][o5] 横倍率を左へ。一発のキー？ | 配置欄で Ctrl＋ホイールを必要回数、左へスクロール。全体表示は—。app.js:2059–2065 | 最小幅があり長い曲は収まらない | 直す。構成を見渡す |
| パートを複製 | [Live][mix] 行見出し選択→編集メニューの複製（[Ctrl+D][a]。行への適用は未確認）<br>[FL][f] 行の Clone で含める物を選ぶ（？）<br>[Logic†][o0] 複製ボタンで設定を写し、Option＋ドラッグで内容を写す | 一括は—。1個なら Ctrl+C→「＋ トラックを追加」→Ctrl+V の3手が候補。song-lanes.js:185–192、clip-edit.js:22–25、clip-menu.js:157 | 音色や設定は別に合わせる | 直す。別の音色を試す |
| パートを並べ替える | [Live][mix] 見出しを上下に引く（？）<br>[FL][f] 行で Shift＋ホイール<br>[Logic][m147] 見出しの空白を上下に引く（？） | —。見出しクリックは行選択、クリップを引くと時間移動。song-lanes.js:58–62,130–151、commands.js:65–87 | 聴き比べる行を隣に置きにくい | 直す。離れた行の見比べに有効 |
| 目印を置く | [Live][b] Set→Ctrl+R で命名<br>[FL][f] Alt+T→名前を入力<br>[Logic][gg] Option＋' で追加、Shift＋' で命名 | 構成 A がある曲で曲のテキストの新しい行に「marker M at A」→「曲に反映」3手（入力位置クリック込み）。commands.js:96、language.js:318–345、index.html:2438 | 構成の端と小節差を使う。任意の拍に直接置く操作は— | 本人に聞く。小節名で足りるか、拍にも置くか<br>**決めた(管理側。本人が後で変えられる)**　今は作らない |
| パートをまとめる | [Live][a] 複数行→Ctrl+G<br>[FL][shortcut] 行を右クリック→G で上の行とまとめる<br>[Logic][ll] 複数行→Shift+Command+D | —。個々の行で消音・独奏。song-lanes.js:51–74、commands.js:65–100 | まとめて切替は未確認 | 本人に聞く。表示を畳むだけか、まとめて消音もするか<br>**決めた(管理側。本人が後で変えられる)**　今は作らない |
| 同じ一節を連ねる | [Live][live2] Loop を入れ[端を引く][b]（？）<br>[FL][f] B→横に引いて連続配置<br>[Logic][m271] L で次の断片か曲末まで | 「共有コピー」を追加回数分クリック。構成 A なら曲のテキストで配置行を選んで「at A use X fill=loop」と入力→「曲に反映」3手。app.js:1484–1498、model.js:723–730、language.js:377,482、index.html:2438 | 回数分の配置か文字編集 | 本人に聞く。端まで反復か、別々に動かせる共有コピーか<br>**決めた(管理側。本人が後で変えられる)**　今は作らない |
| パート名を変える | [Live][a] 行選択→Ctrl+R<br>[FL][f] 行の Rename/color→入力（？）<br>[Logic][m144] 行名をダブルクリック→入力（？） | 「名前と色」→「表示名」→入力→「保存」4手。app.js:1279,1400、project.js:783–797 | 表示名だけ変更できる | 直さない。識別用の名前を保てる |
| パートの色を変える | [Live][first] 設定で自動配色。個別変更とキーは未確認<br>[FL][f] Rename/color→色を選ぶ（？）<br>[Logic†][o1] Control＋行クリック→色の割当→選色 | 「名前と色」→「色」→選色→「保存」4手以上。project.js:787–797、app.js:1400 | 名前と同時に設定可能 | 直さない。試聴を妨げにくい |
| 途中でテンポを変える | [Live][auto] メイン行で Mixer→Song Tempo→線を編集（？）<br>[FL][ft] テンポを右クリック→変化用クリップを作り点を置く（？）<br>[Logic][o3] G→テンポ行に点を足し値を変更 | 変更位置をクリック→「テンポと拍子」→BPM 欄→入力→「追加・変更」5手。app.js:1200,1589–1594,1612–1623、index.html:2376–2389 | 小節を自動入力。瞬間と直線が選べる | 直さない。数値で狙える |
| 途中で拍子を変える | [Live][b] 位置を指定→作成メニューで拍子変更を挿入（？）<br>[FL][ff] Shift+Alt+T。範囲選択なら終点で元に戻る<br>[Logic†][o4] 拍子一覧で Time→追加→値を指定（？） | 2小節目以降をクリック→「テンポと拍子」→分子欄→入力→「拍子を設定」5手。分母変更はさらに2手。index.html:2365–2376、app.js:1589–1610 | 一時変更は戻す点も必要 | 直さない。曲中の変更は可能 |
| クリップを分割 | [Live][b] 切る位置→Ctrl+E<br>[FL][f] C→縦に引く<br>[Logic†][sp] 再生位置を合わせ編集メニューで分割（？） | 途中を右クリック→「ここで切る」か、定規クリック→Ctrl+E。各2手。clip-menu.js:19–24,140–143,157、song-lanes.js:206 | Live と同じキー。右クリックは刻みに丸める | 直さない。短い |
| クリップを動かす | [Live][b] 上帯を別の時間や行へ引く（？）<br>[FL][f] P で配置時に引いて位置調整<br>[Logic][m268] 左右に引く。Control で細かく移動 | 本体を左右に引く1手。別の断片上なら近い側へ挿入。song-lanes.js:118–175 | 同じ行は簡単。別の行へは Ctrl+X→行選択→Ctrl+V（3手、clip-menu.js:157、song-lanes.js:58） | 本人に聞く。上下移動も許すか、誤移動を防ぐか<br>**決めた(管理側。本人が後で変えられる)**　別のパートへも上下に引いて動かせる。Ctrlを押して引くと複製 |
| クリップをコピーして貼る | [Live][a] Ctrl+C→貼付位置→Ctrl+V<br>[FL][ff] Ctrl+C→Ctrl+V<br>[Logic][m267] Command+C→行と位置→Command+V | Ctrl+C→定規クリック→Ctrl+V の3手。同じ行の直後なら2手。clip-menu.js:31–39,157、clip-edit.js:22–25、app.js:788 | 続けて貼ると前の貼付先の末尾へ進む | 直さない。連続配置が楽 |
| 同じ音符を共有する | [Live][live2] Loop で同じ内容を反復。離れた配置の共有とキーは未確認<br>[FL][f] P で同じパターンを再配置（[独立との違い][ff]）<br>[Logic][m283] MIDI を Option+Shift＋ドラッグ | 「共有コピー」1手で行末へ。index.html:2321、app.js:1484–1498 | 共有する意図を明示できる | 直さない。原型をまとめて直せる |
| 一つだけ独立させる | [Live][a] 通常の複製は Ctrl+D。共有解除は未確認<br>[FL][ff] Ctrl+Shift+V で独立<br>[Logic][ll] 参照を選んで Control+A | 「共有を解除」1手。一部だけ変えるなら「この位置だけ編集」もある。index.html:2322、app.js:1342–1343,1499 | 共有を残したまま違いも試せる | 直さない。応用しやすい |
| パートを追加 | [Live][a] MIDI は Ctrl+Shift+T<br>[FL][f] 行メニューで Insert one（？）<br>[Logic][n137] Option+Command+N→種類→作成 | 「＋ トラックを追加」1手で新しい行を選択。song-lanes.js:185–191 | 種類選択を挟まない | 直さない。すぐ置ける |
| 空の小節を挿入 | [Live][a] Ctrl+I で空白を挿入<br>[FL][ff] 定規を Ctrl＋ドラッグ→Ctrl+Insert<br>[Logic][ll] 両端を設定→Control+Command+I | 定規を右クリック→数入力→「小節を空ける」3手。初期値4なら2手。range-edit.js:34,52–71 | 長さを数字で指定できる | 直さない。4小節が簡単 |
| 小節を消して詰める | [Live][a] 範囲→Ctrl+Shift+X で切り取り<br>[FL][ff] 定規を Ctrl＋ドラッグ→Ctrl+Delete<br>[Logic][ll] 両端を設定→Control+Command+X | 定規を引く→「消して詰める」または Delete の2手。range-edit.js:8–9,126–136,185–190 | 修飾キー不要。全パート対象 | 直さない。短い |
| 区間を全パートで複製 | [Live][a] 範囲→Ctrl+Shift+D<br>[FL][ff] 定規で長さを決め Ctrl+B。後続を押し出すか未確認<br>[Logic][ll] 両端を設定→Control+Command+R | 定規を引く→「この○小節をもう一回」または Ctrl+D の2手。range-edit.js:135、repeat-bars.js:28,55–57,93–98 | 選ばなければクリップを含む小節が対象 | 直さない。範囲選択時は簡単 |
| 区間に名前を付ける | [Live][b] 両端に目印→先頭を Ctrl+R。次までをループ可能<br>[FL][f] Alt+T で境界に名前。区間自体の命名は未確認<br>[Logic][gg] 範囲選択→Option+Shift+'→Shift+' で命名 | 定規を引く→「名前を付ける」→「サビ」なら3手。自由入力→Enter なら計4手。bar-names-ui.js:9,42–54、range-edit.js:136 | 候補なら文字入力不要 | 直さない。構成が読める |
| 好きな所から鳴らす | [Live][b] 背景クリック→[Space][a]<br>[FL][f] 定規クリック→[Space][shortcut]<br>[Logic][o6] 定規下半分クリック→[Space][gg] | 定規クリック→Space または「▶」の2手。song-lanes.js:206–212、app.js:788、commands.js:2、index.html:2250 | 同程度 | 直さない。すぐ聴ける |
| 配置を拡大・縮小 | [Live][a] W で横全体、H で縦全体<br>[FL][shortcut] Shift+5 で選択を拡大、Shift+4 で全体<br>[Logic][o5] 横・縦の倍率つまみを引く（？） | 配置欄で Ctrl＋ホイール1刻み1手。app.js:2050–2065。横「＋」「−」は音符用（app.js:1658–1664） | 横倍率は直接変えられる | 直さない。全体表示だけ別途直す |

[first]: https://www.ableton.com/en/live-manual/12/first-steps/
[gg]: https://support.apple.com/nl-nl/guide/logicpro/lgcp02bf31b6/mac
[ll]: https://support.apple.com/guide/logicpro/main-window-tracks-lgcpb99be9c5/mac
[ff]: https://www.image-line.com/fl-studio-learning-content/fl-studio-online-manual/html/playlist.htm
[a]: https://www.ableton.com/en/live-manual/12/live-keyboard-shortcuts/
[shortcut]: https://www.image-line.com/fl-studio-learning-content/fl-studio-online-manual/html/basics_shortcuts.htm
[o0]: https://support.apple.com/en-bh/guide/logicpro/lgcp9e2b7de4/10.7/mac/11.0
[f]: https://www.image-line.com/fl-studio-learning-content/fl-studio-online-manual/html/playlist.htm
[b]: https://www.ableton.com/en/live-manual/12/arrangement-view/
[fl3]: https://www.image-line.com/fl-studio-learning-content/fl-studio-online-manual/html/playlist.htm
[n273]: https://support.apple.com/guide/logicpro/lgcpf7c0c964/mac
[o5]: https://support.apple.com/guide/logicpro/scroll-and-zoom-in-the-tracks-area-lgcpf7c0b924/12.3/mac/15.6
[mix]: https://www.ableton.com/en/live-manual/12/mixing/
[m147]: https://support.apple.com/en-nz/guide/logicpro/lgcpc84d96bd/mac
[live2]: https://www.ableton.com/en/live-manual/12/clip-view/
[m271]: https://support.apple.com/en-nz/guide/logicpro/lgcpf7c0e0db/mac
[m144]: https://support.apple.com/en-nz/guide/logicpro/lgcp591273b9/mac
[o1]: https://support.apple.com/en-ie/guide/logicpro/lgcp7a5a5423/10.7/mac/11.0
[auto]: https://www.ableton.com/en/live-manual/12/automation-and-editing-envelopes/
[ft]: https://www.image-line.com/fl-studio-learning-content/fl-studio-online-manual/html/toolbar_panels.htm
[o3]: https://support.apple.com/en-mide/guide/logicpro/lgcpc0ba44af/mac
[o4]: https://support.apple.com/en-ng/guide/logicpro/lgcpb8ce8494/10.7/mac/11.0
[sp]: https://support.apple.com/en-ae/guide/logicpro/lgcpf7c0e886/10.7/mac/11.0
[m268]: https://support.apple.com/en-nz/guide/logicpro/lgcpf7c0d489/mac
[m267]: https://support.apple.com/en-nz/guide/logicpro/lgcpf7c0d424/mac
[m283]: https://support.apple.com/en-nz/guide/logicpro/lgcpf7c0cea3/mac
[n137]: https://support.apple.com/guide/logicpro/lgcpff5da064/mac
[o6]: https://support.apple.com/en-jo/guide/logicpro/lgcp0f34ca7a/mac
