import { createRequire } from "node:module";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url),
  { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || undefined,
});
const remote = new Map(),
  files = new Map();
let loseReply = false,
  writeCount = 0;
const owner = "11111111-1111-4111-8111-111111111111",
  origin = "https://qajwwulbrvdtbukxpvvy.supabase.co";
async function device() {
  const context = await browser.newContext({ serviceWorkers: "block" });
  await context.route("**/src/app.js", (r) =>
    r.fulfill({ body: "", contentType: "text/javascript" }),
  );
  await context.route(origin + "/**", async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      headers = {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "*",
      };
    const reply = (body, status = 200) =>
      route.fulfill({
        status,
        headers,
        contentType: "application/json",
        body: JSON.stringify(body),
      });
    if (req.method() === "OPTIONS")
      return route.fulfill({
        status: 204,
        headers: {
          ...headers,
          "access-control-allow-methods": "GET,POST,DELETE,OPTIONS",
        },
      });
    if (url.pathname === "/auth/v1/user")
      return reply({ id: owner, email: "fixture@example.invalid" });
    if (url.pathname === "/rest/v1/workspaces") {
      assert.equal(req.headers()["accept-profile"], "koshirae");
      return reply(remote.has("preview") ? [remote.get("preview")] : []);
    }
    if (url.pathname === "/rest/v1/rpc/save_workspace") {
      assert.equal(req.headers()["content-profile"], "koshirae");
      const p = req.postDataJSON();
      assert.equal(p.p_environment, "preview");
      const current = remote.get(p.p_environment);
      if (current?.mutation_id === p.p_mutation_id)
        return reply({
          revision: current.revision,
          mutation_id: current.mutation_id,
        });
      if ((current?.revision || 0) !== p.p_revision)
        return reply({ code: "40001" }, 409);
      const next = {
        revision: p.p_revision + 1,
        mutation_id: p.p_mutation_id,
        payload: p.p_payload,
      };
      remote.set(p.p_environment, next);
      writeCount++;
      if (loseReply) {
        loseReply = false;
        return route.abort("failed");
      }
      return reply({ revision: next.revision, mutation_id: next.mutation_id });
    }
    if (url.pathname.startsWith("/storage/v1/object/")) {
      assert.match(
        url.pathname,
        /koshirae-private\/11111111-1111-4111-8111-111111111111\/preview\//,
      );
      const id = url.pathname.split("/").pop();
      if (req.method() === "POST") {
        if (files.has(id)) return reply({ error: "Duplicate" }, 409);
        files.set(id, req.postDataBuffer());
        return reply({ Key: id });
      }
      if (!files.has(id)) return reply({}, 404);
      return route.fulfill({
        headers,
        contentType: "image/jpeg",
        body: files.get(id),
      });
    }
    throw Error("Unexpected remote call: " + url.pathname);
  });
  const page = await context.newPage();
  await page.goto(
    (process.env.TEST_URL || "http://127.0.0.1:4173/") + "preview/",
  );
  await page.evaluate(async (owner) => {
    const S = await import("./src/store.js");
    sessionStorage.setItem(
      S.namespace + "-auth",
      JSON.stringify({
        access_token: "fixture-access",
        refresh_token: "fixture-refresh",
        expires_in: 3600,
        expiresAt: Date.now() + 3600000,
        user: { id: owner },
      }),
    );
    const C = await import("./src/sync.js");
    await C.resume();
    await S.switchOwner(owner);
  }, owner);
  return { context, page };
}
const sync = (page) =>
  page.evaluate(async () => {
    const S = await import("./src/store.js"),
      C = await import("./src/sync.js");
    const result = await C.synchronize(await S.load());
    if (result.data && !result.persisted) await S.save(result.data);
    return result;
  });
try {
  const a = await device(),
    b = await device();
  await a.page.evaluate(async () => {
    const S = await import("./src/store.js");
    const data = await S.load();
    const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    await S.putMedia({
      id,
      name: "fixture.jpg",
      type: "image/jpeg",
      blob: new Blob(["private-image-fixture"], { type: "image/jpeg" }),
    });
    data.ingredients.push({
      id: "test-food",
      name: "同期テスト",
      photoIds: [id],
    });
    await S.save(data);
  });
  await sync(a.page);
  assert.equal(writeCount, 1);
  assert.equal(files.size, 1);
  const pull = await sync(b.page);
  assert.equal(pull.data.ingredients[0].name, "同期テスト");
  const photo = await b.page.evaluate(async () => {
    const C = await import("./src/sync.js");
    return (
      await C.downloadMedia("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")
    ).blob.text();
  });
  assert.equal(photo, "private-image-fixture");
  await b.page.evaluate(async () => {
    const S = await import("./src/store.js");
    const d = await S.load();
    d.ingredients[0].name = "端末B";
    await S.save(d);
  });
  await sync(b.page);
  await a.page.evaluate(async () => {
    const S = await import("./src/store.js");
    const d = await S.load();
    d.ingredients[0].name = "端末A";
    await S.save(d);
  });
  const conflict = await sync(a.page);
  assert.equal(conflict.conflict, true);
  assert.equal(remote.get("preview").payload.ingredients[0].name, "端末B");
  await a.page.evaluate(async (remote) => {
    const C = await import("./src/sync.js"),
      S = await import("./src/store.js");
    await C.acceptRemote(remote);
    await S.save(remote.payload);
  }, conflict.remote);
  await a.page.evaluate(async () => {
    const S = await import("./src/store.js");
    const d = await S.load();
    d.ingredients[0].name = "応答欠落テスト";
    await S.save(d);
  });
  loseReply = true;
  await assert.rejects(() => sync(a.page));
  const afterLost = writeCount;
  await sync(a.page);
  assert.equal(writeCount, afterLost);
  assert.equal(remote.get("preview").revision, 3);
  // A pull must not overwrite a concurrent local save.
  const protectedPull = await b.page.evaluate(async () => {
    const S = await import("./src/store.js");
    const original = await S.load(),
      changed = structuredClone(original);
    changed.ingredients[0].name = "保存中";
    await S.save(changed);
    try {
      await S.acceptSync(JSON.stringify(original), original, {});
      return false;
    } catch {
      return (await S.load()).ingredients[0].name === "保存中";
    }
  });
  assert.equal(protectedPull, true);
  assert.equal(remote.has("production"), false);
  console.log(
    "Mock two-device sync passed: photos, pull/push, conflict, lost-response idempotency, local CAS, preview isolation. This is not a real OTP/iOS test.",
  );
} finally {
  await browser.close();
}
