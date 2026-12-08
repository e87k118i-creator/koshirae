# 初期公開の検証記録

確認日：2026-12-08

- 本番：https://e87k118i-creator.github.io/koshirae/
- 検証：https://e87k118i-creator.github.io/koshirae/preview/
- 公開コミット：01bdea7a37b910bfa458a622b4196bec720a459e
- PR：https://github.com/e87k118i-creator/koshirae/pull/1
- GitHub Actionsの検証・公開とも成功。

公開URLを新しい隔離Chromium環境で操作し、レシピ・食材・仕入れ・買い物、調理原価の固定、写真圧縮、写真付きJSON復元、設定保持、本番/検証のデータ分離、390px/1194px表示、オフライン再読込を確認した。ブラウザ内にだけ架空のテストデータを保存し、クラウドへは送信していない。JavaScriptの実行エラーなし。

共有Supabaseの最終比較でも既存テーブル構造・RLS・データ件数・内容ハッシュは変更前と一致。認証設定やメールテンプレート、他アプリの設定は変更していない。無料枠内を管理画面で確認し、有料プラン・課金APIは有効にしていない。

実際のメールOTP、実Storage通信、iPhone/iPad Safari/PWA間の同期は未検証。模擬同期テストおよび実SQLのアクセス制御テストとは区別する。実機での確認手順は [deployment.md](deployment.md)、機能と残存課題は [implementation-status.md](implementation-status.md)、AIの制約と費用試算は [ai-extraction.md](ai-extraction.md) を参照。
