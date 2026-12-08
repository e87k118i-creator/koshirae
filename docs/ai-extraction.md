# Geminiによるレシピ取り込み

2026-12-08。Gemini無料枠の利用と専用キーのサーバー保存は承認済み。キーは再発行せず、Supabaseの保存済み秘密情報を使用する。有料プランへ移行しない。

## 実装

管理 → 資料を追加 → 「AIで読み取って確認」を選択 → Googleへの送信に同意 → 解析 → 確認画面で修正 → 原資料と照合して登録。
登録まではレシピ・食材を作らない。キャンセルすると作成しない。既存資料にも「AIで読み取る」を追加。
材料名、数量、単位、人数、時間、工程、原表記、抽出根拠、注意事項を保持する。不明値は空欄。登録時に基準人数・単位の確認を必要とする。価格・栄養をAIで補完しない。

## サーバー

新規Edge Function `koshirae-extract` がユーザーJWTを検証し、さらにAuthのuser APIで本人確認する。既存同期関数には変更しない。秘密情報 `KOSHIRAE_GEMINI_API_KEY`、`KOSHIRAE_AI_ENABLED` を使用。フロントに鍵を返さない。
専用 `koshirae.ai_requests` に利用者・環境・要求ID・入力ハッシュ・時刻のみを保持。元資料と解析結果は記録しない。7日超を次回受付時に削除。RLS有効、一般利用者の直接読取・書込・RPC実行は不可。service_role専用のSECURITY INVOKER関数で受付を直列化。
1利用者20回/UTC日、アプリ全体100回/UTC日（失敗した解析も含む）。同一要求IDは再実行しない。実際のGoogle無料枠上限はこれより低い場合がある。429で停止、有料切替なし。明示的な503（一時利用不可）だけ1.2秒待って1回再試行し、再度失敗したら停止。通信タイムアウトは結果が不明なため自動再送しない。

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
