import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || undefined,
});
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 1,
});
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.setDefaultTimeout(15000);
const base = process.env.TEST_URL || "http://127.0.0.1:4173/";
await mkdir("artifacts", { recursive: true });
const action = async (name) =>
  page.locator(`[data-action="${name}"]`).first().click();
const fill = async (name, value) =>
  page.locator(`#editor [name="${name}"]`).fill(value);
const save = async () => {
  await page.locator("#editor button[type=submit]").click();
  await page
    .locator("#dialog")
    .waitFor({ state: "hidden" })
    .catch(async (e) => {
      console.log(
        "FORM ERROR",
        await page.locator("#editor .error").textContent(),
      );
      throw e;
    });
};
try {
  await page.goto(base);
  await page
    .getByRole("heading", { name: "今日も、ひとつこしらえよう。" })
    .waitFor();
  await page.screenshot({ path: "artifacts/home-mobile.png", fullPage: true });
  await page.locator('a[href="#ingredients"]').first().click();
  await action("ingredient-new");
  await fill("name", "検証用ふりかけ");
  await save();
  await action("purchase-new");
  await fill("content", "30");
  await fill("price", "150");
  await fill("store", "検証店舗");
  await save();
  await page.locator('a[href="#recipes"]').first().click();
  await action("recipe-new");
  await fill("title", "検証用おにぎり");
  await fill("lineAmount", "6");
  await fill("steps", "混ぜる\n握る");
  await page.locator("#editor [name=onigiri]").check();
  const png = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 20;
    c.height = 20;
    const x = c.getContext("2d");
    x.fillStyle = "#63815a";
    x.fillRect(0, 0, 20, 20);
    return c.toDataURL("image/png").split(",")[1];
  });
  await page
    .locator("#editor [name=photos]")
    .setInputFiles({
      name: "fixture.png",
      mimeType: "image/png",
      buffer: Buffer.from(png, "base64"),
    });
  await save();
  await action("recipe-detail");
  await page
    .getByText(/^[¥￥]30$/)
    .first()
    .waitFor();
  await action("price-history");
  await fill("manualUnitPrice", "7");
  await action("manual-price");
  await page
    .getByText(/^[¥￥]42$/)
    .first()
    .waitFor();
  await action("price-history");
  await action("price-select");
  await action("cook-save");
  await fill("note", "写真と原価の保存テスト");
  await save();
  await page.reload();
  await page.locator('a[href="#recipes"]').first().click();
  await page.locator('[data-action="recipe-tab"][data-id="history"]').click();
  await page.getByText("検証用おにぎり", { exact: false }).first().waitFor();
  await page.locator('a[href="#shopping"]').first().click();
  await action("shopping-new");
  await fill("name", "追加のふりかけ");
  await save();
  await page.locator("[data-shopping]").check();
  await action("shopping-register");
  await fill("content", "30");
  await fill("price", "180");
  await save();
  await page.getByText("買うものをメモして、買い物を気持ちよく。").waitFor();
  await page.locator('a[href="#manage"]').first().click();
  await action("settings");
  await page.locator("#editor [name=theme]").selectOption("C");
  await save();
  assert.match(await page.locator("body").getAttribute("class"), /theme-C/);
  await page.reload();
  assert.match(await page.locator("body").getAttribute("class"), /theme-C/);
  const exported = await page.evaluate(async () => {
    const store = await import("./src/store.js");
    return JSON.parse(await store.exportBackup(await store.load()));
  });
  assert.equal(exported.media.length, 1);
  assert.equal(exported.media[0].type, "image/jpeg");
  assert.equal(exported.data.purchases.length, 2);
  assert.equal(exported.data.cooks[0].cost.subtotal, 30);
  assert.equal(
    exported.data.shopping[0].purchaseId,
    exported.data.purchases[1].id,
  );
  await action("restore");
  await page
    .locator("#editor [name=backup]")
    .setInputFiles({
      name: "backup.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(exported)),
    });
  await page.locator("#editor [name=confirm]").check();
  await page.locator("#editor button[type=submit]").click();
  await page.locator("#editor [name=final]").check();
  await save();
  const preview = await context.newPage();
  await preview.goto(base + "preview/");
  await preview
    .getByRole("heading", { name: "今日も、ひとつこしらえよう。" })
    .waitFor();
  const previewData = await preview.evaluate(async () => {
    const s = await import("./src/store.js");
    return s.load();
  });
  assert.equal(previewData.recipes.length, 0);
  await preview.close();
  await page.setViewportSize({ width: 1194, height: 834 });
  await page.locator('a[href="#home"]').first().click();
  await page.screenshot({ path: "artifacts/home-ipad.png", fullPage: true });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
  );
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  await page.reload();
  await page
    .getByRole("heading", { name: "今日も、ひとつこしらえよう。" })
    .waitFor();
  await page.locator('a[href="#recipes"]').first().click();
  await page.getByText("検証用おにぎり", { exact: false }).first().waitFor();
  await context.setOffline(false);
  assert.deepEqual(errors, []);
  console.log(
    "Browser E2E passed: CRUD, purchase confirmation, immutable cost, settings, reload, environment isolation, offline, phone/tablet layout.",
  );
} catch (error) {
  await page.screenshot({ path: "artifacts/failure.png", fullPage: true });
  console.log((await page.locator("body").innerText()).slice(-2500));
  throw error;
} finally {
  await writeFile("artifacts/browser-errors.json", JSON.stringify(errors));
  await browser.close();
}
