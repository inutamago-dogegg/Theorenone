# 開いている曲を Codex と直すための bridge

## 一段目の実装

返事を失った人が、同じ変更を重ねずに一度だけ聴き比べられるようにする。[呼び出し例と結果](../API.md#返事が切れたとき)。

1. 従来の run と新しい status が一件の待ち行列を共有する。接続キーが一致する画面の poll で初めて State を照合する。配送 UUID と依頼番号は別。番号なしは従来の経路。番号付きは propose、unfreeze、undo、redo が対象。非同期ジョブや再生操作への採番は未実装。
2. Rust は番号・時刻を除いた操作 JSON の SHA-256 を照合する。既知なら画面へ渡さず前の結果を返す。新規なら JS が版・範囲・固定と全候補を検査し、比較なら元の score と pending、直接反映なら変更後の score を用意する。
3. 画面は同期 POST /control/commit に配送 UUID とキー、下書き、返事を渡す。Rust は有効な配送を確認し、下書きの排他中に番号を再照合する。版競合や書込失敗なら画面を変えない。成功後はブラウザーの控えと画面を更新し、二度目の下書き保存を省く。返信消失で確定を戻さない。
4. 別ファイルへの二重書きは途中で片方だけ残るため、draft.json に任意の文字列 controlState を足して一度で置換する。history で公開済みの State を使い、二段目で bridge も有効化。sha2 は既存の間接依存を直接参照する。記録は全曲共通で、曲替え・採否・履歴復元・通常保存で引き継ぐ。曲ごとの保持枠はない。旧形式はそのまま読め、壊れた記録や新形式なら書込を止める。通常編集は検査済みの末尾とバイト比較し、一致時に State を解析し直さない。ファイル全体の置換負荷は未計測。

## 二段目の実装

接続ボタンで初めてアプリの管理領域 bridge/ポート番号 に認証必須の Owner を一つ開く。切断、曲替え、終了で Lock を閉じ、同一プロセスでは窓口を再利用する。同時接続は一画面で、最後に「接続」を押した画面が引き継ぐ。前の画面は切れたことを知らせて止まる。落ちた画面が次の接続を妨げない。HTTP は待機を別スレッド一件に制限する。画面専用の通信は同一 Origin に限る。配送後も同期 start で鍵・期限・一回限りの配送番号を確認する。番号付きの変更を開始後に返信を失った場合は pending と番号を返す。

共通 CLI の操作は下表のとおり。変更の base は input の外に置く。Tool は一件の Call を保持し、commit から HTTP と同じ配送処理に渡す。previous と preview で独立の記録や案は作らない。照合は従来の JSON と State、検査は画面の operate、確定は従来の /control/commit だけを使う。status も同じ照会を使う。

旧 HTTP は番号のない昔の呼び方のため従来の転送を残す。上限は共通 IPC も HTTP と同じ 16,000,000 バイト。画面が受け取るまで8秒、受け取った後は22秒待つ。8 秒を超える音声生成などは完了を待たず従来のジョブで追う。再生、比較、固定開始、書き出しと取消は共通形式で番号を要求されても記録されないため自動再送しない。

## 初期提案と今後の検討（以下は現行仕様ではない）

作品別の所有、全操作への自動採番、ジョブの確定は未実装。下記の共通側への依頼のうち Lock と既定上限は取り込み済み。

## 目的と採用範囲

「Codexに、開いている曲を直接直してもらう。画面はそのまま、聴いてから決める。返事が切れても、同じ直しが二度入らない」。
気に入った旋律を固定したまま伴奏の変更だけを聴き分け、残す部分を自分で選べることが、製品目標の「自分の手で再現・応用」に結び付く。
判断の順は今回の依頼、[第01章](../Theorenone-Implementation-Kit/Theorenone-Implementation-Spec.md#part-01)、[作曲支援](../Theorenone-Implementation-Kit/Composition-Needs.md)、[12月27日の取り決め](Theocore-Fit.md)。以下は実装前の提案。

現状でも CLI・MCP から未保存の譜面や選択を読み、範囲と固定を検査し、同じ画面で A/B、項目選択、一括 Undo ができる。
ただし src/control.rs の PENDING は全画面で一件。300 ms ごとの poll で一度だけ受け取り、8秒で破棄する。id は配送ごとの UUID。返信消失後に古い版を拒否できても、誰の変更が通ったかは分からない。

|案|返事が切れたときと二画面での違い|判断|
|---|---|---|
|現行に再送だけ足す|同じ変更の検出、照会、画面ごとの排他を自前で維持する必要がある|配送だけ残す|
|共通の所有者と番号照合を使う|対象の画面を固定し、返事を失っても案を増やさず受付結果を確認できる。閉じていれば開くよう案内できる|採用。下記の認証対応が切替条件|
|共通 CLI・MCP へ全面移行、Rust で単独編集|既存の呼び方が変わり、未保存の音や保護条件を再現できない|替えない|

譜面解析、試聴、採否、保存先選択、Ctrl+S、ポート17846とブラウザーの保存領域、画面から Codex を起動する assist は維持。曲や素材の隣に管理ファイルを作らない。

## 外から見える操作

Tool::operations() -> Vec<Operation>。name は下表、description は日本語、input は JSON Schema (serde_json::Value)。R は Kind::Read、C は Kind::Change。全て destructive=false、undoable=true は propose・freeze・unfreeze の曲への反映と undo・redo のみ。初版は calls 一件に限定し、複数行は一つの changes で扱う。
各行の Operation.timeout は Some(Duration::from_secs(8))。現行の画面応答待ちを踏襲し、全段階で一つの期限を共有する。試聴、音声生成、ダウンロードの完了は待たない。IPC の開始待ちと転送は別枠で各5秒、Request::Status は5秒。往復全体が8秒という保証はない。

|method|種別|現行の入力（? は省略可）|返すもの|
|---|---|---|---|
|inspect|R|なし|methods, revision, approval, scope, comparing, playback, source, position, selection, notes|
|validate|R|base, changes|valid, notes。版も検査|
|propose|C|base, changes, name?, alternatives?:[{name,changes}], preview?|pending, revision|
|compare|C|base, side: A または B|side|
|transport|C|base, play?:bool, tick?:整数|playing, tick|
|undo / redo|C|base|revision|
|freeze|C|base, track, preview?|id, state, track|
|unfreeze|C|base, track, preview?|pending, revision|
|freeze_status|R|なし|freezeJob の写し、なければ state=idle|
|export|C|base, game?, master?, intro?, rate?, stem?, formats?, from?, to?, dry?, tail?|既存の書き出しジョブ（id, total 等）|
|export_status|R|なし|lastBounce、なければ state=idle|
|export_cancel|C|base, id|cancelled|

export の rate/stem/from/to は整数、formats は wav/flac/mp3/ogg/aiff/aac/m4a の配列、ほかは真偽値。track・id・base は文字列。preview は真偽値。
changes は元の1始まりの {line,before:string[],after:string[],purpose,group?} の配列（1〜500件、MCP では purpose 必須）。または {action,track,placement,targetTrack?,tick?,name?}（split/duplicate/paste/delete/rename）、{action,first,count,name}（bars_name）、{action,first,count}（remove_bar_name）。placement/first/count は正整数、配置用 tick は非負整数。
追加案は最大7件。生 JSON で使える namedProposal、summary、prompt、各案の summary も落とさない。現行の clipProposal と compileChanges で全案を検査する。

## 接続、作品、互換性

1. 画面で「CLI / MCP を接続」を押した時だけ crypto.randomUUID() のキーを発行。曲全体を読める旨を残す。Rust にキー、画面固有の乱数、songIdentity、作品番号を登録。画面側の登録・poll・reply・切断は同一 Origin 必須。キーはログ、URL、曲、下書き、Call.input に入れない。
2. 履歴と同じ作品番号を使う。保存済み .theo/.theopack は登録パス、次に最後に保存した内容の一意一致で探し、候補なし・複数なら新規。未保存は新規 UUID を draftKey に対応付けて復旧時も引き継ぐ。題名やタブの共有 localStorage だけでは同一視しない。
3. 初回保存は同じ番号にパスを登録。別名保存で独立させるときは新番号・新接続。draftKey が file.id に変わっても既発行番号の照会先を失わない。アプリ管理下の既存または新設の専用ディレクトリ bridge/<作品UUID> を work: &Path に使う。外部からパスを受け取らない。
4. 外部編集を有効にする前に Owner::acquire_with_wake(work, Duration::ZERO, wake) を取得し、画面の版とディスクを再確認。本人の同じ曲を開く二画面目は外部接続を拒否。別曲は別 Owner。下書き自体は全曲で一つなので別曲でも競合時は停止。通常の手編集は既存の保存競合検出を維持する。
5. tools/control.mjs は引数、--mcp、theorenone_*、--check-file、--propose-file、THEORENONE_SESSION、THEORENONE_PORT（既定17846）を維持。既存版も POST /control/run {token,data} のまま動く。src/main.rs:897–969 の Host、指定された Origin、POST、X-Theorenone: 1 を維持。CLI は Origin なし可。キーの長さだけで通さず登録先と照合。
6. 更新版は変更を送る前に request（UUID）と time（初送の Unix ms）を確保し、再送用に呼出元へ渡す。任意指定も可能にし、HTTP では {token,data,request?,time?}。CLI は送信前に番号と時刻を stderr に出し、MCP は呼出元で番号を指定できるようにする。照会は追加の --status / theorenone_status から {token,request,time?} を /control/status に送る。ファイル差分も再送時は元の入力を再利用し、再計算前に照会する。
7. 旧版の番号なし変更には受信時に採番。旧版の別の呼び出しを同一依頼と断定できない。自動再送せず inspect で確認。毎回同じ再生指示もあり得るので入力のハッシュだけで番号を決めない。確実に再送したい場合は初送前から同じ番号を保持する。

## Rust と画面の往復

共通側への依頼は後述。認証済みの転送で bridge::route 相当を呼び、Owner の通知は専用スレッドを起こすだけにする。Owner::poll(&mut tool, Duration::ZERO) を false まで回す。待機中に画面スレッド、下書きロック、接続表のロックを保持しない。
serve の4ワーカーを /run 待ちで埋めない。待つ HTTP 応答は上限付きの別処理へ渡し、画面用の経路を空ける。画面への配送は既存の poll/reply を使い、画面・世代・段階ごとの一回限りの id で遅着を捨てる。

- Tool::APP_ONLY=true。Tool::open は Err(Error::AppRequired) とし、画面登録から実体を作る。アプリなしで曲を読まない。Call {name,input} は method を name に、残りを input に置く。Request::Read {call} の validate は input.base を残す。
- Request::Change {base,request,time,mode,calls} に変更の base を移す。mode は通常 None。Request::Status {request,time} も同じ接続で認証する。配送 id、ジョブ id、request、画面の revision、下書きの数値 version はそれぞれ別物。
- Tool::policy は接続と権限を開始時、確定前、返信前に検査。初期 automatic=false。曲の提案は Mode::Auto の実行内容を画面設定でさらに制限し、承認あり、preview=true、名前付き候補や複数案なら必ず試聴待ち。Mode::Alternative は履歴の別案であり A/B には流用しない。明示的な Alternative・Diff は初版 Unsupported。差分検査は validate。
- 開始時の automatic と approvalEpoch を保持し、途中で緩めても適用しない。変更時は再検査し、安全に試聴へ戻せない処理は Denied。外部に approve、設定変更を公開しない。undo/redo は自動反映時のみ、戻り先も protect と enforceScope に通す。
- Tool::read は画面の operate で読む。Tool::previous は版検査より先に State::previous(id,body) を呼ぶ。照合値は共通側が (base,mode,calls) の JSON から作る。時刻と接続キーは含めない。同じ番号と内容なら以前の Confirmation、異なる内容なら Reused。比較中の再送もここで解決する。
- Tool::check は最新の画面 revision と base を比較。Tool::Draft は画面内の作業用複製を指す一時ハンドルと世代、版、権限、期限を持つ製品側の型。draft → stage で JS に複製と検査を頼む。現行 operate の検査と反映を分離し、DOM、再生、履歴、下書きはまだ変えない。
- Tool::preview で次の revision やジョブ id を予約し従来の返答を組み立てる。Tool::commit(draft,mode,record) で画面に最終確認を依頼。画面は同じイベント内で世代・版・範囲・固定・承認・閉じる状態を再検査し、同期 POST で一回限りの確定券と下書きを返す。Rust の別ワーカーが保留中の Record と照合して書く。待機中の Tool に再入しない。
- 成功後だけ画面に反映し、mirrorDraft と版を更新。二度目の persist は抑止。画面の反映確認までに切れたら再読込で復旧し、それまで次の編集を止める。書き込み前の失敗は複製を破棄。戻り値は実際に確定した Confirmation。決定後に返信できなくても巻き戻さない。
- 試聴時は A に元の曲、B に候補を置く。選択、再生位置、開いた画面を維持し、既存の比較欄で項目・グループを選ぶ。本人の採用で一回の Undo にまとめ、取消で A に戻す。どちらも比較欄を閉じ、番号は残す。pending:true は案を置いた時点の返事。後日の再送で案を開き直さない。

## 一回の書き込みと復旧

%LOCALAPPDATA%\Theorenone\draft.json の既存トップレベルに任意の bridge を追加する例。state の値は State::text() の文字列。例の省略部分は実データで置き換える。

    {"base":41,"version":42,"score":"元の譜面","pending":"{\"base\":\"元の譜面\",\"candidate\":\"候補\",\"review\":{}}",
     "bridge":{"work":"作品UUID","revision":"画面の版","records":{"作品UUID":"…"}}}

比較中は app.js:49–53 と同じ直列化。自動反映では score が変更後、pending は null。旧版は追加項目を無視できる。通常保存、採否、履歴復元（takes.rs:315–344）、曲切替も Rust が既存 records を保持し、画面からの記録差し替えは拒否。別曲の結果を返さない。記録のない旧データはそのまま開く。

1. songs::draft（src/songs.rs:81–110）の WRITER と draft.lock 内で現物を読み直す。対象作品の State::parse → previous を再確認。一致なら書かず前の返事を返す。不一致は拒否。新規のみ数値 base == 現 version と次版の単調増加を検査する。
2. 初期化は State::new_record()。State::confirm(&record.id,&record.body,record.time,stamp,record.result) の (State,Confirmation) を取り、stamp は今回の画面版。次の score、pending、版、State::text() をまとめて既存 replace 一回で入れ替える。曲ファイルや別の番号台帳へは書かない。
3. 同期保存の失敗を握りつぶす saveDraft は確定判定に使わない。ディスク成功後にブラウザーの控えが失敗しても成功を保持。再起動はディスクの確定版と pending を優先し、控えと食い違えば編集を止めて復旧を案内。再接続では新しい revision を発行し、古い番号の照会は許す。
4. Tool::status は State::request_status(parsed, |_| false, id, time) を使う。waiting/running は同じ番号で待つ。applied は stamp と result を返す（案の受付と本人の採用を区別）。not_applied はその時点で未確定。同じ版・番号・時刻・内容だけ再送可。unknown は再実行せず画面を確認。
5. state.rs:110–161,186–235 の保持は追加時に30日・256件・256 KiBまで。作品別に保持し、非アクティブ作品も期限で整理する。削除済みや旧版の再保存による欠落は unknown。破損・新形式は上書きしない。初回登録時に記録を初期化してから新規番号を発行し、忘却境界以前の未照合依頼は止める。時刻なし旧入力には受信時刻を付ける。無期限の重複防止は保証しない。
6. 8 KiB 超の結果は再送で omitted:true。stamp と inspect で確認。番号の記録は元の受付結果を保持し、採否や Undo に合わせて書き換えない。

## 途中の操作と終了

|場面|振る舞い|
|---|---|
|比較中・編集中|inspect.source は original ?? src。比較中も状態読取、対象のある compare、transport、該当 export_cancel は可。新規提案、validate、履歴操作、freeze 系、比較中の export は止める。通常の非ドックダイアログ中も現行 operate の制限を守る|
|書き出し中|開始時の曲の写しで続行。状態と該当 id の取消を許し、二重開始は拒否。別曲に結果を表示しない。再送でダウンロードを再開しない|
|freeze 中|一件だけ。開始を記録してジョブを返す。完了時に元の token、songIdentity、src、base、approvalEpoch を再確認し、同じ提案経路で一度だけ候補化。完了印と候補を同時保存し、失効したら failed。unfreeze は同期提案|
|音声・再生など外部効果|受付を記録した後に一度だけ実行。applied は開始指示の受付。実行前の異常終了で再生や出力まで保証できない。再起動後に自動再開せず、状態不明なら出力先を確認。受領と完了を画面で区別する|
|曲替え・切断|先に新規受付を止め、未使用の確定券を失効。確定中なら書込み結果を回収してから Owner を解放。setSong は現行どおり token、automatic、範囲、版をリセット。比較中は採否を決めてから切替。旧画面の返信・ジョブを新曲へ渡さない|
|閉じる|theoTakes.closing と連動し、新規受付停止、未開始分破棄、同期確定と finishWrites を処理して Owner を解放。pagehide や強制終了の通知だけに頼らず、接続消失時は期限で失効。確定済みなら開き直して新キーで照会|

## 失敗時の返答と表示

外向きの新形式は {error:Error,message}（kind は snake_case、下表の数字は共通 CLI 終了値）。旧 /run は成功時 result を展開し、失敗時は {error:日本語文字列,detail:Error}。旧 MCP は isError と text を維持し、更新版は structuredContent にも詳細を返す。画面の通知は対象のあるときだけ既存の表示欄へ出し、解消または次の操作で消す。未接続や不正な送信元には外だけに案内する。

|Error と詳細|画面または呼出元への文|
|---|---|
|Invalid {field} 2 / Unknown {name} 3|入力項目を確認してください／この操作は使えません|
|Stale {current,changed} 4|曲や編集範囲が変わりました。今の曲を読み直してください（分かるときだけ変更箇所を添える）|
|Reused 5|同じ操作番号で内容が違います。元の依頼を確認してください|
|Missing 6 / AppRequired 14|曲が見つかりません／Theorenone で対象の曲を開き、外部接続を開始してください|
|Busy 7|別の画面で接続中です／比較または書き出しを終えてからお試しください（原因に合わせる）|
|Denied 8 / HTTP 403|接続キーを確認してください／この操作は画面で行ってください。送信元違反は 403 で遮断|
|Unsupported 9|この反映方法は使えません。変更案を送ってください|
|Tool {code,message} 10|scope・protected・parse は「許可範囲外です」「固定した音が変わります」「譜面の該当行を確認してください」。検査理由を添える|
|Tool 10 の changed / full / io / denied|別の画面で下書きが変わりました。別名で保存してください／下書きを残せません。空き容量と保存先を確認してください|
|Tool 10 の expired / corrupt / newer / too_large|操作の記録を確認できません。曲を確認してください／依頼が大きすぎます。対象を絞ってください|
|Disconnected 11 / Pending {request} 13|返事が途切れました。同じ操作番号で結果を確認しています（照会できなければ「曲を開き直して確認してください」）|
|Timeout 12|画面から応答がありません。接続を確認してください。未開始分は後から実行しない|
|Failed {index,reason} は原因の値|「○件目」の後に原因の文を表示。番号は1始まり。変更はまとめて見送る|

APP_ONLY の送信後に受信が切れた変更は ipc.rs:327–337 で Pending。未起動で HTTP 自体につながらない場合はラッパーが起動を案内し、送信済みの成否不明と区別する。照会不能なら成功・失敗を断定しない。

## 共通側との境界と実装順

行番号は指定された theoreate-src/crates/theocore/src 基準。以下の追加案は未実装。

- **共通側へ依頼**　bridge.rs:46–61 の Request に認証欄がなく、bridge/ipc.rs:85–97,127–137 の Activity::status は Tool::policy より先に返る。route と Owner に任意の認証付き転送を追加し、全要求を待ち行列・照会より前に検証できるようにする。既存の未認証経路も認証必須の Owner では拒否。キーを本文ハッシュに混ぜず、登録世代を実行時にも照合する。対応前に無認証 IPC を開かない。
- **大きな曲**　bridge/ipc.rs:18,56–77 の send/receive は4 MiB。現行 HTTP は16,000,000バイト、JS は変更後800万文字。inspect の返答も超え得る。共通側に送受信上限を製品ごとに指定する手段を依頼。対応までは上限超過を明示し、切り詰めない。旧経路を廃止する前に大曲の往復試験を通す。
- **製品側で吸収**　ipc.rs:30–41 canonical はディレクトリ限定。bridge/protocol.rs:28–101 schema/invoke は input を入れ子にし、変更に request を要求。bridge.rs:174–201 の Tool は同期、220–304 の execute は非公開で preview が commit より先。専用ディレクトリ、互換ラッパー、専用スレッドと予約済みの結果で対応。APP_ONLY は既にある（ipc.rs:312–365 route）。追加依頼不要。
- **推測と要検証**　JS 往復をまとめれば8秒に収まる見込みだが、大曲、バックグラウンド画面、終了競合は未計測。全作品分の records を毎回書く負荷も測る。実測前に速度改善は約束しない。

実装は二回に分ける。共通側の変更は別途取り込み、既存の試験は書き換えない。

1. **下書きと画面**　Cargo.toml/Cargo.lock、src/songs.rs、takes.rs、recovery.js、takes-store.js、app.js、control.js、review.js、bounce.js。現行経路で検査と反映を分離し、版・番号と候補の同時確定、採否、復旧まで試す。旧版読込と再保存、履歴復元、通常編集、別曲、同時書込、容量不足、置換直前・直後の強制終了、返信消失、同番号異内容、期限切れ、Undo 一回を試験。
2. **入口の切替**　src/main.rs、control.rs、製品側 Tool 実装、tools/control.mjs、API.md、CHATGPT.md、追加の Rust・ブラウザー試験。認証、別利用者、二画面、別ポート、4ワーカー飽和、未起動、失効キー、遅着、読み取り期限、waiting → running → applied、再起動照会、承認切替、範囲・固定、比較、freeze、書き出し取消、大曲、旧 CLI・Python・MCP と実 Codex での読取・提案・拒否を検証。
3. 両段階で cargo test --release --locked、clippy、tests/control.cjs、save-server、keep-played、recovery、media-recovery、codex-assist、codex-model、native-save、履歴関連を回帰確認。共通 tests/bridge.rs と examples/bridge_mock.rs の異常終了・再送試験も比較する。本人が同じ区間で A/B を聴き、選んだ変更だけを残せることを実機で確認する。

依存は既存のローカル theocore の history に bridge を追加。serde、serde_json、sha2 は history と共用。Windows は windows の Pipes、IO、FileSystem、Security_Authorization、Threading 等の機能を有効化。新規 Node 依存は予定しない。実行ファイル増分は未計測。
