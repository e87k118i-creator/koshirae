# こしらえ

暮らしの料理帖。レシピ、食材、仕入れ、買い物、調理の記録を扱う個人用PWA。

## 開発

Node.js 24を使用。アプリ本体に外部ランタイム依存はありません。

```sh
node --test tests/*.test.js
node scripts/build.mjs
node scripts/build.mjs --preview
node scripts/serve.mjs
```

`http://127.0.0.1:4173/` が本番用、`/preview/` が検証用。端末内・クラウドともデータを分離します。

ブラウザ検証はPlaywrightとChromeを利用します。利用環境のモジュールパスを指定できます。

```sh
PLAYWRIGHT_PATH=/absolute/path/to/playwright CHROME_PATH=/absolute/path/to/chrome node tests/browser.mjs
PLAYWRIGHT_PATH=/absolute/path/to/playwright CHROME_PATH=/absolute/path/to/chrome node tests/sync-browser.mjs
```

## データ保護

- 個人のレシピ・写真・資料はGitへ保存しません。公開するのは `scripts/build.mjs` の許可リストにあるアプリファイルだけです。
- 同期は既存のSupabase認証を共用し、専用スキーマと非公開Storageに隔離します。
- `src/sync.js` のキーは公開を前提とするpublishable keyです。秘密鍵、service-role key、パスワード、認証トークンはコミットしません。
- 未ログインの料理帖とログイン後のアカウント用料理帖は別です。移行には写真付きJSONバックアップと復元を利用します。
- ブラウザのデータ消去に備え、定期的にJSONバックアップを非公開の場所へ保管してください。
- AI自動抽出は未接続。資料保存と元資料を見ながらの登録が利用できます。

仕様は [docs/specification.md](docs/specification.md)、検証と制約は [docs/implementation-status.md](docs/implementation-status.md)、公開手順は [docs/deployment.md](docs/deployment.md) を参照。
