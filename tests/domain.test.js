import test from "node:test";
import assert from "node:assert/strict";
import * as D from "../src/domain.js";
import { syncDecision, referencedMedia } from "../src/sync-core.js";
test('step attachments round trip in backups and remain discoverable for synchronization',()=>{
 const data=D.emptyData(), photo=D.id();
 data.recipes.push({id:D.id(),title:'Test',yieldAmount:1,lines:[],steps:['First','Second'],stepDetails:[{id:D.id(),photoIds:[photo]},{id:D.id(),photoIds:[]}]});
 assert.deepEqual(D.validateBackup(data).recipes[0].stepDetails,data.recipes[0].stepDetails);
 assert.ok(referencedMedia(data).includes(photo));
 const invalid=structuredClone(data);invalid.recipes[0].stepDetails.pop();assert.throws(()=>D.validateBackup(invalid));
 const legacy=structuredClone(data);delete legacy.recipes[0].stepDetails;assert.doesNotThrow(()=>D.validateBackup(legacy));
});
const purchase = (overrides = {}) => ({
  id: "p",
  ingredientId: "f",
  date: "2026-12-08",
  updatedAt: "2026-12-08T00:00:00Z",
  kind: "actual",
  content: 30,
  unit: "g",
  sets: 1,
  price: 150,
  taxIncluded: true,
  taxRate: 8,
  ...overrides,
});
const fixture = () => ({
  ...D.emptyData(),
  ingredients: [
    { id: "f", name: "ふりかけ" },
    {
      id: "rice",
      name: "ご飯",
      nutrition: {
        source: "テスト用表示",
        energy: 156,
        protein: 2.5,
        fat: 0.3,
        carbs: 37.1,
        salt: 0,
      },
    },
  ],
  purchases: [purchase()],
});
const recipe = {
  id: "r",
  title: "テスト",
  yieldAmount: 3,
  yieldUnit: "個",
  riceGrams: 600,
  minutes: 10,
  steps: ["混ぜる"],
  lines: [
    { ingredientId: "f", amount: 6, unit: "g" },
    {
      ingredientId: "rice",
      amount: 600,
      unit: "g",
      independentRice: true,
      excludeCost: true,
    },
  ],
};
test("税込・税抜・実際の税込合計と購入セット数", () => {
  assert.deepEqual(
    D.purchaseTotals(
      purchase({ content: 100, sets: 3, price: 300, taxIncluded: false }),
    ),
    { quantity: 300, total: 324, unitPrice: 1.08 },
  );
  assert.equal(
    D.purchaseTotals(
      purchase({ actualTotal: 310, price: 300, taxIncluded: false }),
    ).total,
    310,
  );
  assert.equal(
    D.purchaseTotals(purchase({ taxRate: 10, taxIncluded: false })).total,
    165,
  );
  assert.equal(
    D.purchaseTotals(purchase({ taxRate: 0, taxIncluded: false })).total,
    150,
  );
});
test("ゼロ価格は有効、ゼロ量・負数・不正税率は拒否", () => {
  assert.equal(D.purchaseTotals(purchase({ price: 0 })).total, 0);
  for (const p of [
    { sets: 0 },
    { content: -1 },
    { price: Infinity },
    { taxRate: 12 },
  ])
    assert.throws(() => D.purchaseTotals(purchase(p)));
});
test("単位変換は同次元または出典のある食材固有換算だけ", () => {
  assert.equal(D.convert(1, "kg", "g"), 1000);
  assert.equal(D.convert(1, "大さじ", "g"), null);
  assert.equal(
    D.convert(1, "大さじ", "g", {
      conversions: [
        { from: "大さじ", to: "g", factor: 15, source: "商品表示" },
      ],
    }),
    15,
  );
  assert.equal(
    D.convert(1, "大さじ", "g", {
      conversions: [{ from: "大さじ", to: "g", factor: 15 }],
    }),
    null,
  );
  assert.equal(D.convert(null, "g", "g"), null);
  assert.equal(D.convert(1, "適量", "適量"), null);
});
test("実績優先、未来購入を使わない、指定した購入日で再計算", () => {
  const d = fixture();
  d.purchases.push(
    purchase({ id: "future", price: 180, date: "2027-01-10" }),
    purchase({ id: "ref", price: 10, kind: "reference" }),
  );
  assert.equal(D.recipeCost(d, recipe, { asOf: "2026-12-31" }).subtotal, 30);
  assert.equal(D.recipeCost(d, recipe, { asOf: "2027-01-10" }).subtotal, 36);
  assert.equal(
    D.recipeCost(
      d,
      { ...recipe, lines: [{ ...recipe.lines[0], purchaseId: "p" }] },
      { asOf: "2027-01-10" },
    ).subtotal,
    30,
  );
});
test("平均・最安と参考→暫定のフォールバック", () => {
  const d = fixture();
  d.purchases.push(purchase({ id: "p2", price: 180 }));
  assert.equal(D.recipeCost(d, recipe, { strategy: "average" }).subtotal, 33);
  assert.equal(D.recipeCost(d, recipe, { strategy: "cheapest" }).subtotal, 30);
  d.purchases = [
    purchase({ kind: "provisional", price: 200 }),
    purchase({ id: "r", kind: "reference", price: 100 }),
  ];
  assert.equal(D.recipeCost(d, recipe).subtotal, 20);
});
test("不明は0と区別し部分小計、米代除外・栄養算入", () => {
  const d = fixture();
  const cost = D.recipeCost(d, {
    ...recipe,
    lines: [
      ...recipe.lines,
      { ingredientId: "unknown", amount: null, unit: "g" },
    ],
  });
  assert.equal(cost.subtotal, 30);
  assert.equal(cost.unknown, 1);
  assert.equal(cost.lines[2].cost, null);
  assert.equal(D.nutrition(d, recipe).totals.energy, 936);
  assert.equal(D.nutrition(d, recipe).unknown, 1);
});
test("ご飯重量と個数を独立換算し、時間は固定", () => {
  const d = fixture();
  const s = D.snapshot(d, recipe, { scale: 2, riceGrams: 900, portions: 6 });
  assert.equal(s.cost.lines[0].amount, 12);
  assert.equal(s.cost.lines[1].amount, 900);
  assert.equal(s.minutes, 10);
  assert.equal(s.portions, 6);
});
test("保存した原価は価格・レシピ変更後も変わらない", () => {
  const d = fixture();
  const s = D.snapshot(d, recipe);
  d.purchases[0].price = 999;
  recipe.steps.push("盛る");
  assert.equal(s.cost.subtotal, 30);
  assert.equal(s.cost.lines[0].prices[0].unitPrice, 5);
  assert.deepEqual(s.steps, ["混ぜる"]);
  recipe.steps.pop();
});
test("暦月の支出に参考価格・翌月・削除済みを含めない", () => {
  assert.equal(
    D.monthlyTotal(
      [
        purchase(),
        purchase({ kind: "reference" }),
        purchase({ date: "2027-01-01" }),
        purchase({ deletedAt: "x" }),
      ],
      "2026-12",
    ),
    150,
  );
});
test("購入チェックだけでは支出にならず、仕入れ登録は一度だけ", () => {
  let d = fixture();
  d.purchases = [];
  d.shopping = [{ id: "s", purchased: false }];
  assert.throws(() => D.confirmShopping(d, "s", purchase()));
  d.shopping[0].purchased = true;
  assert.equal(D.monthlyTotal(d.purchases, "2026-12"), 0);
  d = D.confirmShopping(d, "s", purchase());
  assert.equal(D.monthlyTotal(d.purchases, "2026-12"), 150);
  assert.throws(() => D.confirmShopping(d, "s", purchase()));
});
test("CSVは数式インジェクションを無効化、引用符をエスケープ", () => {
  assert.equal(
    D.csv([['=HYPERLINK("x")', "普通,値"]]),
    '\uFEFF"\'=HYPERLINK(""x"")","普通,値"',
  );
});
test("不正・重複IDの復元を拒否", () => {
  assert.throws(() => D.validateBackup({ schemaVersion: 2 }));
  const d = fixture();
  d.ingredients.push({ ...d.ingredients[0] });
  assert.throws(() => D.validateBackup(d));
});
test("同期: 初回・受信・送信・同時更新・一致を区別", () => {
  const a = D.emptyData(),
    b = fixture(),
    c = { ...fixture(), sources: [{ id: "x" }] };
  assert.equal(syncDecision(a, null, null), "push");
  assert.equal(syncDecision(a, null, { revision: 1, payload: b }), "pull");
  assert.equal(syncDecision(c, null, { revision: 1, payload: b }), "conflict");
  assert.equal(
    syncDecision(c, { revision: 1, payload: b }, { revision: 1, payload: b }),
    "push",
  );
  assert.equal(
    syncDecision(c, { revision: 1, payload: b }, { revision: 2, payload: a }),
    "conflict",
  );
  assert.equal(
    syncDecision(b, { revision: 1, payload: b }, { revision: 2, payload: c }),
    "pull",
  );
  assert.equal(syncDecision(b, null, { revision: 1, payload: b }), "equal");
});
test("同期対象は写真・資料の参照だけ、背景設定は含めない", () => {
  assert.deepEqual(
    referencedMedia({
      recipes: [{ photoIds: ["a", "b"] }],
      sources: [{ mediaIds: ["b", "c"] }],
      mediaManifest: { x: { photoIds: ["secret"] } },
    }),
    ["a", "b", "c"],
  );
});
test("手動単価を計算し履歴に残す", () => {
  const d = fixture(),
    r = {
      ...recipe,
      lines: [{ ...recipe.lines[0], manualPrice: { unitPrice: 8, unit: "g" } }],
    };
  const s = D.snapshot(d, r);
  assert.equal(s.cost.subtotal, 48);
  assert.equal(s.cost.lines[0].prices[0].kind, "manual");
});
test("CSV取込は引用符・改行を保持し、重複を除く", () => {
  const d = fixture();
  d.purchases[0].store = '店舗,"A"\n駅前';
  const text = D.purchaseCSV(d.purchases);
  const target = { ...d, purchases: [] };
  const result = D.importPurchaseCSV(text, target);
  assert.equal(result.purchases[0].store, d.purchases[0].store);
  assert.equal(D.importPurchaseCSV(text, d).skipped, 1);
  assert.throws(() => D.importPurchaseCSV("不正な列", d));
});
