import { createRequire } from "node:module";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || undefined,
});
const base = process.env.TEST_URL || "http://127.0.0.1:4173/";
try {
  for (const width of [390, 834, 1194]) {
    const context = await browser.newContext({
      viewport: { width, height: 844 },
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base);
    await page.locator('a[href="#manage"]:visible').first().click();
    const settings = async () => {
      await page.locator("[data-action=settings]").click();
      await page.locator("#background-preview").waitFor();
    };
    const save = async () => {
      await page.locator("#editor button[type=submit]").click();
      await page.locator("#dialog").waitFor({ state: "hidden" });
    };
    await settings();
    const encoded = await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 1200;
      c.height = 600;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#c99969";
      ctx.fillRect(0, 0, 1200, 600);
      ctx.fillStyle = "#335342";
      ctx.fillRect(0, 0, 200, 600);
      ctx.fillStyle = "#fff";
      ctx.font = "70px sans-serif";
      ctx.fillText("BACKGROUND CHECK", 250, 300);
      return c.toDataURL("image/png").split(",")[1];
    });
    await page.locator("#editor [name=photos]").setInputFiles({
      name: "test.png",
      mimeType: "image/png",
      buffer: Buffer.from(encoded, "base64"),
    });
    await page
      .locator("#background-preview img")
      .evaluate((img) => img.decode());
    await page.locator("[name=backgroundFit]").selectOption("contain");
    await save();
    await page.locator("#app-background img").evaluate((img) => img.decode());
    const measure = () =>
      page.locator("#app-background").evaluate((frame) => {
        const img = frame.querySelector("img"),
          f = frame.getBoundingClientRect(),
          i = img.getBoundingClientRect();
        return {
          x: f.x,
          y: f.y,
          w: f.width,
          h: f.height,
          iw: i.width,
          ih: i.height,
          left: i.left,
          top: i.top,
          position: getComputedStyle(frame).position,
          count: frame.querySelectorAll("img").length,
        };
      });
    const first = await measure();
    assert.equal(first.position, "fixed");
    assert.equal(first.count, 1);
    assert.ok(first.iw <= first.w + 1 && first.ih <= first.h + 1);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    assert.deepEqual(await measure(), first);
    await page.reload();
    await page.locator("#app-background img").evaluate((img) => img.decode());
    assert.deepEqual(await measure(), first);
    await settings();
    await page.locator("[name=backgroundFit]").selectOption("cover");
    await page.locator("[name=backgroundScale]").fill("150");
    await page.locator("#background-preview").scrollIntoViewIfNeeded();
    await page
      .locator("#background-preview img")
      .evaluate((img) => img.decode());
    const box = await page.locator("#background-preview").boundingBox();
    const before = await page.locator("[name=backgroundX]").inputValue();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      box.x + box.width / 2 + 35,
      box.y + box.height / 2 + 10,
      { steps: 5 },
    );
    await page.mouse.up();
    assert.notEqual(
      await page.locator("[name=backgroundX]").inputValue(),
      before,
    );
    const preview = await page.locator("#background-preview").evaluate((f) => {
      const img = f.querySelector("img");
      return {
        width: parseFloat(img.style.width) / f.clientWidth,
        left: parseFloat(img.style.left) / f.clientWidth,
      };
    });
    await save();
    const cropped = await measure();
    if (process.env.BACKGROUND_SCREENSHOT && width === 1194)
      await page.screenshot({ path: process.env.BACKGROUND_SCREENSHOT });
    assert.ok(cropped.iw >= cropped.w && cropped.ih >= cropped.h);
    assert.ok(Math.abs(cropped.iw / cropped.w - preview.width) < 0.03);
    assert.ok(Math.abs(cropped.left / cropped.w - preview.left) < 0.03);
    await settings();
    await page.locator("[name=backgroundX]").fill("99");
    await page.getByRole("button", { name: "キャンセル", exact: true }).click();
    assert.deepEqual(await measure(), cropped);
    await page.setViewportSize({ width: 844, height: width });
    await page.waitForTimeout(100);
    const rotated = await measure();
    assert.equal(rotated.w, 844);
    assert.equal(rotated.h, width);
    assert.ok(rotated.iw >= rotated.w - 1 && rotated.ih >= rotated.h - 1);
    await settings();
    await page.locator("[name=removeBackground]").check();
    await save();
    assert.equal(await page.locator("#app-background").isVisible(), false);
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log(
    "Background checks passed: one image, fixed scroll, contain/cover, drag and zoom, preview agreement, cancel, reload, rotation and removal at phone/tablet sizes.",
  );
} finally {
  await browser.close();
}
