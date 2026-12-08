import { createRequire } from "node:module";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url),
  { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH,
});
const context = await browser.newContext({ serviceWorkers: "block" });
const owner = "11111111-1111-4111-8111-111111111111";
const environment = process.env.AI_TEST_ENV || "preview";
let requests = 0;
await context.route(
  "https://qajwwulbrvdtbukxpvvy.supabase.co/**",
  async (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname;
    const reply = (body, status = 200) =>
      route.fulfill({
        status,
        contentType: "application/json",
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "*",
        },
        body: JSON.stringify(body),
      });
    if (req.method() === "OPTIONS") return reply({});
    if (path === "/auth/v1/user") return reply({ id: owner });
    if (path === "/rest/v1/workspaces") return reply([]);
    if (path === "/rest/v1/rpc/save_workspace")
      return reply({
        revision: 1,
        mutation_id: req.postDataJSON().p_mutation_id,
      });
    if (path === "/functions/v1/koshirae-extract") {
      requests++;
      const input = req.postDataJSON();
      assert.equal(input.environment, environment);
      assert.equal(input.consent, true);
      return reply({
        model: "fixture",
        draft: {
          title: "検証用混ぜご飯",
          yieldAmount: 1,
          yieldUnit: "人分",
          minutes: null,
          ingredients: [
            {
              name: "ご飯",
              amount: 100,
              unit: "g",
              original: "100g",
              evidence: "ご飯100g",
            },
            {
              name: "塩",
              amount: null,
              unit: "",
              original: "少々",
              evidence: "塩少々",
            },
          ],
          steps: [{ text: "混ぜる", evidence: "混ぜる" }],
          warnings: ["塩の量は不明"],
        },
      });
    }
    throw Error("Unexpected request " + path);
  },
);
const page = await context.newPage();
await page.goto("http://127.0.0.1:4173/" + (environment === "preview" ? "preview/" : ""));
await page.evaluate(
  ({owner, environment}) =>
    sessionStorage.setItem(
      `koshirae-${environment}-v1-auth`,
      JSON.stringify({
        user: { id: owner },
        access_token: "fixture",
        refresh_token: "fixture",
        expiresAt: Date.now() + 3600000,
      }),
    ),
  {owner, environment},
);
await page.reload();
await page.getByRole("link", { name: "管理", exact: true }).click();
async function extract() {
  await page.getByRole("button", { name: "＋ Webサイト", exact: true }).click();
  await page.getByLabel("資料・料理の名前").fill("検証用混ぜご飯");
  await page
    .getByLabel("原文・確認メモ")
    .fill("1人分。ご飯100g、塩少々。混ぜる。");
  await page.getByLabel("取り込み方法").selectOption("ai");
  await page.getByLabel("選択した資料をGoogleへ送信することに同意する").check();
  await page.getByRole("button", { name: "保存する", exact: true }).click();
  await page.getByRole("heading", { name: "AI抽出結果を確認" }).waitFor();
}
await extract();
await page.getByRole("button", { name: "キャンセル", exact: true }).click();
let saved = await page.evaluate(async () =>
  (await import("./src/store.js")).load(),
);
assert.equal(saved.recipes.length, 0);
assert.equal(saved.ingredients.length, 0);
assert.equal(saved.sources.length, 0);
await extract();
await page
  .getByRole("button", { name: "確認してレシピを登録", exact: true })
  .click();
await page.getByText("原資料との照合確認が必要です", { exact: true }).waitFor();
// Another editor/sync persists an unrelated change while the review is open.
await page.evaluate(async () => {
  const store = await import("./src/store.js");
  const latest = await store.load();
  latest.shopping.push({id:"concurrent-shopping",name:"別画面の買い物"});
  latest.mediaManifest = {existing: {name:"existing-photo"}};
  await store.save(latest);
});
await page.getByLabel("原資料と照合し、内容を確認しました").check();
await page
  .getByRole("button", { name: "確認してレシピを登録", exact: true })
  .click();
await page.getByRole("dialog").waitFor({ state: "hidden" });
saved = await page.evaluate(async () =>
  (await import("./src/store.js")).load(),
);
assert.equal(saved.recipes.length, 1);
assert.equal(saved.shopping[0].name, "別画面の買い物");
assert.equal(saved.mediaManifest.existing.name, "existing-photo");
assert.equal(saved.ingredients.length, 2);
assert.equal(saved.sources.length, 1);
assert.equal(saved.recipes[0].lines[1].amount, null);
assert.equal(saved.sources[0].originalRecipe.title, "検証用混ぜご飯");
assert.equal(requests, 2);
await page.reload();
await page.getByRole("button", { name: "ログアウト", exact: true }).waitFor();
saved = await page.evaluate(async () =>
  (await import("./src/store.js")).load(),
);
assert.equal(saved.recipes.length, 1);
assert.equal(saved.shopping[0].name, "別画面の買い物");
assert.equal(saved.mediaManifest.existing.name, "existing-photo");
await browser.close();
console.log(
  "AI review, consent, cancellation, registration, unknown quantities and persistence passed (mock provider)",
);
