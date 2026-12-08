# Geminiによるレシピ取り込み

2026-12-08。Gemini無料枠の利用と専用キーのサーバー保存は承認済み。キーは再発行せず、Supabaseの保存済み秘密情報を使用する。有料プランへ移行しない。

## 実装

管理 → 資料を追加 → 「AIで読み取って確認」を選択 → Googleへの送信に同意 → 解析 → 確認画面で修正 → 原資料と照合して登録。
登録まではレシピ・食材を作らない。キャンセルすると作成しない。既存資料にも「AIで読み取る」を追加。
材料名、数量、単位、人数、時間、工程、原表記、抽出根拠、注意事項を保持する。不明値は空欄。登録時に基準人数・単位の確認を必要とする。価格・栄養をAIで補完しない。

## サーバー

新規Edge Function `koshirae-extract` がユーザーJWTを検証し、さらにAuthのuser APIで本人確認する。既存同期関数には変更しない。秘密情報 `KOSHIRAE_GEMINI_API_KEY`、`KOSHIRAE_AI_ENABLED` を使用。フロントに鍵を返さない。
専用 `koshirae.ai_requests` に利用者・環境・要求ID・入力ハッシュ・時刻のみを保持。元資料と解析結果は記録しない。7日超を次回受付時に削除。RLS有効、一般利用者の直接読取・書込・RPC実行は不可。service_role専用のSECURITY INVOKER関数で受付を直列化。
1利用者・各環境で解析成功100回/UTC日。失敗は成功回数に含めない。試行は各環境全体200回/UTC日、1利用者・各環境10回/分、同時1件。同一要求IDは再実行しない。実際のGoogle無料枠上限はこれより低い場合がある。429で停止、有料切替なし。明示的な503（一時利用不可）だけ1.2秒待って1回再試行し、再度失敗したら停止。通信タイムアウトは結果が不明なため自動再送しない。

## 入力と条件

- 最大4ファイル・合計6MiB。JPEG/PNG/WebP/PDF。本文30,000文字以内。
- 公開HTTPSのWebページはURL contextで取得を依頼。公開YouTubeは動画入力を使用。それ以外の動画サイトの動画解析は未対応（ページ本文だけの場合あり）。ログイン・有料公開制限は回避しない。
- `gemini-3.1-flash-lite`、本文・画像・PDFはステートレスのgenerateContent API、URL付き入力はInteractions APIの`store:false`。API側の保存を無効にしても、無料枠のサービス改善利用条件は別途適用される。
- 送信対象は選択した資料だけ。料理帖全体・他アプリのデータを送らない。

## 検証の区別

自動テストは認証・入力制限・利用上限・重複拒否・不明値保持・確認必須・キャンセル・登録・再読込を対象とする。模擬応答のテストを実Geminiの成功と同一視しない。
ログイン済み検証画面から実Geminiへ到達したが、503（一時利用不可）で解析未完了。限定再試行でも503が継続したため、本文・添付資料は同じモデルのgenerateContent APIに変更。URL入力の接続は従来のまま。安全な診断コードを追加。ユーザーによる再検証でgenerateContentも503が継続（限定再試行後）。両方式で実解析は未完了。キー再発行・課金変更は行っていない。Google全体の障害か、このモデル・プロジェクト・接続経路の問題かは未確定。本番へのAI反映は保留。Web、YouTube、画像、PDFそれぞれの実解析精度・処理時間は未検証。iPhone/iPad上のAI操作も確認待ち。

## 公式資料

- [モデル](https://aistudio.google.com/docs/models/gemini-3.1-flash-lite)
- [料金・無料枠条件](https://aistudio.google.com/docs/pricing)
- [Interactions API](https://aistudio.google.com/docs/interactions-overview)
- [公開URLの取得](https://aistudio.google.com/docs/url-context)
- [動画入力](https://aistudio.google.com/docs/video-understanding)


## 2026-12-08 実API再検証

専用プロジェクトの管理画面で無料枠を確認。Gemini 3.1 Flash Liteの表示値はRPM 2/15、TPM 434/250K、RPD 11/500（過去28日のピーク値、最大15分の表示遅延あり）。上限到達の証拠なし。同モデルの本文解析では503を再現。

ユーザーの明示承認により、`preview` のみ `gemini-3.5-flash-lite` に切替。本番は従来の `gemini-3.1-flash-lite` を保持。同プロジェクトの3.5にもRPM15・TPM250K・RPD500の無料枠が表示されることを確認。既存キーを再利用し課金設定は変更しない。

Chromeのログイン済み検証版で、実Geminiによる本文解析→原文照合→レシピ登録→同期済み表示→再読み込み→詳細表示まで成功。合成資料「塩ご飯。1人分。炊いたご飯100g、塩少々。ご飯に塩を加えて混ぜる。」を使用。ご飯100g、人数1、塩の不明分量、調理時間の空欄を保持。「【AI検証】塩ご飯」を検証環境だけに登録した。

これにより無料枠での本文解析・登録は実証済み。3.1が503を返した根本理由は未確定。画像・PDF・Web・YouTubeの実解析とiPhone/iPad上のAI操作は未検証。本番AIのモデル変更・公開は未実施。

## Preview public note retrieval (2026-12-08)

Preview note article requests now fetch public HTML on the server before calling
Gemini generateContent. Only exact `https://note.com/<author>/n/n<hex>` URLs are
supported by this retriever. Credentials are omitted, redirects fail closed,
HTML is limited to 2 MiB / 10 seconds, and only the balanced `note-body` region
is converted to text. Scripts, styles and navigation are excluded. Article text
is limited to 26,000 characters; combined prompt text to 30,000.

Other sites and production retain their previous provider retrieval path.
Unavailable note content returns an actionable 422 before Gemini; a supplied
excerpt or image can still be used. No login or paywall bypass is attempted.
No new service, key, paid plan, database policy or authentication change.
Provider failures log only status/category/retrieval method, never article text.

Validation: 30 Node tests and static build passed. Public article HTML extraction
was checked against the user-specified note page (3,339 body characters, no
navigation). Real authenticated preview URL-only run reached Gemini but returned
503 after its one bounded retry. End-to-end extraction therefore remains pending;
previous assisted-text success is not counted as URL-only success. The existing
saved recipe was not duplicated by this verification attempt.

### 本番公開への更新（2026-12-08）

ユーザーの明示指示により、AI取り込み・Gemini 3.5 Flash Lite・note公開本文取得を本番にも有効化する。上記の検証版限定記述は検証時点の履歴。503の残存は明示し、無料枠と環境別データ分離を維持する。

### AI利用回数の改善（2026-12-09）

- 成功した解析のみ、利用者ごと・本番と検証版それぞれ100回/UTC日。毎日日本時間9時にリセット。
- 成功とは、サーバーで材料・手順を検証し、確認用の抽出結果を返せる状態。確認画面のキャンセルは解析成功として扱う。ネットワーク切断により結果が端末へ届いたかはサーバーでは断定できない。
- 503・429・タイムアウト・本文取得失敗・不正な解析結果は日次成功回数に含めない。実行中のみ枠を予約し、異常終了時は3分で失効する。
- 予約と完了は同一DBロックで直列化。要求IDは成功・失敗とも重複防止のため保持。完了は所有者・環境を照合して冪等に確定。
- 無料枠保護は別枠：環境ごと全体200試行/UTC日、利用者・環境ごと10試行/分、同時1件。Google側の制限・実費用を取り消すものではない。追加課金はしない。
- 旧記録は成功/失敗が不明のためlegacyとして残し、新しい成功回数から除外。レシピ・写真・共有認証には変更なし。
- DB追加設定はdatabase/ai-quota-v2.sql。既存ai-schema.sqlの後に適用する。旧RPCはローリング更新互換用に残し、新サーバーはv2予約・完了RPCを使用。
- 検証：36件のNodeテスト成功。実DBでサービス権限・失敗返却・重複・成功上限・環境分離・期限切れ・連打制限をROLLBACK付きで確認。

実機検証（2026-12-09）：本番のログイン済み画面で、指定note記事のURLのみ（補助本文なし）から「基本のトマトソース」の確認画面へ到達。DBは本番succeeded=1、検証版の新方式成功数=0で、旧記録はlegacyのまま。登録操作はしていない。この1回の成功は503の恒久的解消を意味しない。

### AI確認中の保存競合（2026-12-09）

確認画面を開いた時点のデータを保持し、新規AIレシピ登録時に最新データへ変更分だけを適用する。別画面の買い物・写真同期メタデータなど無関係な変更は保持する。同じ資料の同時変更、参照食材の削除、初期化は競合として停止し、入力を保持する。保存の比較と書込みも同一IndexedDBトランザクションにして同期との競走を防ぐ。再試行時の添付保存は使い回す。

40件のNodeテスト、本番モードの模擬ブラウザでAI確認中の別保存→登録→再読込を検証。既存のクラウド競合方針・RLSは変更しない。

### AI上限の拡大（2026-12-09）

成功20→100回/人/環境/UTC日、試行100→200回/環境/UTC日、短時間5→10回/人/環境/分へ拡大。失敗の成功枠除外・環境分離・同時1件・中断時3分解除は維持。`database/ai-quota-expanded.sql`をv2の後に適用する。

Google側はプロジェクト共有の別制限。AI StudioでGemini 3.5 Flash Liteの無料枠15 RPM・250K TPM・500 RPDを確認。503時の1回再試行もGoogleへのリクエストを使うため、本番と検証版の200試行ずつがすべて保証されるわけではない。Googleの429や503はアプリ上限拡大では解消しない。Google RPDは太平洋時間0時、アプリの日次上限はUTC 0時にリセット。有料化・キー追加なし。
