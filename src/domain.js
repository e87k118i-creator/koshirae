// Pure, deterministic accounting. Unknown values are null, never inferred as zero.
export const collections = [
  "recipes",
  "ingredients",
  "products",
  "purchases",
  "shopping",
  "cooks",
  "sources",
];
export const id = () => crypto.randomUUID();
export const today = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(
    new Date(),
  );
export function emptyData() {
  return {
    schemaVersion: 1,
    ...Object.fromEntries(collections.map((k) => [k, []])),
    taxonomy: {
      categories: ["主食", "主菜", "副菜", "汁物", "おやつ"],
      tags: [],
      units: [
        "g",
        "kg",
        "ml",
        "L",
        "個",
        "枚",
        "本",
        "小さじ",
        "大さじ",
        "適量",
      ],
    },
  };
}
export function number(value, { positive = false, optional = false } = {}) {
  if (value === "" || value === null || value === undefined) {
    if (optional) return null;
    throw Error("数量・価格を入力してください");
  }
  const n = Number(value);
  if (!Number.isFinite(n) || (positive ? n <= 0 : n < 0))
    throw Error("数量・価格に有効な数値を入力してください");
  return n;
}
export function purchaseTotals(p) {
  const quantity =
    number(p.content, { positive: true }) * number(p.sets, { positive: true });
  const rate = Number(p.taxRate);
  if (![0, 8, 10].includes(rate)) throw Error("税率を確認してください");
  const total =
    p.actualTotal !== null &&
    p.actualTotal !== "" &&
    p.actualTotal !== undefined
      ? number(p.actualTotal)
      : Math.round(number(p.price) * (p.taxIncluded ? 1 : 1 + rate / 100));
  return { quantity, total, unitPrice: total / quantity };
}
const standard = {
  g: ["mass", 1],
  kg: ["mass", 1000],
  ml: ["volume", 1],
  L: ["volume", 1000],
};
export function convert(amount, from, to, ingredient = {}) {
  if (
    amount === null ||
    amount === "" ||
    amount === undefined ||
    from === "適量" ||
    to === "適量"
  )
    return null;
  amount = number(amount);
  if (from === to) return amount;
  if (standard[from] && standard[to] && standard[from][0] === standard[to][0])
    return (amount * standard[from][1]) / standard[to][1];
  const factors = ingredient.conversions || [];
  for (const c of factors) {
    if (!c.source?.trim() || !(c.factor > 0)) continue;
    if (c.from === from && c.to === to) return amount * c.factor;
    if (c.to === from && c.from === to) return amount / c.factor;
  }
  return null;
}
export function priceCandidates(data, ingredientId, asOf = "9999-12-31") {
  return data.purchases
    .filter(
      (p) => p.ingredientId === ingredientId && !p.deletedAt && p.date <= asOf,
    )
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt),
    );
}
export function ingredientCost(
  data,
  line,
  { scale = 1, asOf, strategy = "latest" } = {},
) {
  const ingredient =
    data.ingredients.find((i) => i.id === line.ingredientId) || {};
  const amount =
    line.amount === null || line.amount === ""
      ? null
      : number(line.amount) * scale;
  const base = {
    ingredientId: line.ingredientId,
    name: ingredient.name || line.name || "削除済み食材",
    amount,
    unit: line.unit,
    excluded: !!line.excludeCost,
  };
  if (line.excludeCost)
    return { ...base, cost: null, reason: "原価対象外", prices: [] };
  if (line.manualPrice != null) {
    const unitPrice = number(line.manualPrice.unitPrice),
      unit = line.manualPrice.unit;
    const used = convert(amount, line.unit, unit, ingredient);
    const cost = used === null ? null : used * unitPrice;
    return {
      ...base,
      cost,
      reason: "manual",
      prices: [
        {
          purchaseId: null,
          date: null,
          kind: "manual",
          unitPrice,
          unit,
          used,
          cost,
        },
      ],
    };
  }
  let candidates = priceCandidates(data, line.ingredientId, asOf);
  if (line.purchaseId)
    candidates = candidates.filter((p) => p.id === line.purchaseId);
  else {
    const tier = ["actual", "reference", "provisional"].find((t) =>
      candidates.some((p) => p.kind === t),
    );
    candidates = candidates.filter((p) => p.kind === tier);
  }
  const values = candidates.map((p) => {
    const used = convert(amount, line.unit, p.unit, ingredient);
    const totals = purchaseTotals(p);
    return {
      purchaseId: p.id,
      date: p.date,
      kind: p.kind,
      unitPrice: totals.unitPrice,
      unit: p.unit,
      used,
      cost: used === null ? null : used * totals.unitPrice,
      totalQuantity: totals.quantity,
      total: totals.total,
    };
  });
  if (!values.length || values[0].cost === null)
    return { ...base, cost: null, reason: "価格・換算が未確認", prices: [] };
  let selected = [values[0]];
  if (!line.purchaseId && strategy === "cheapest")
    selected = [
      values.filter((v) => v.cost !== null).sort((a, b) => a.cost - b.cost)[0],
    ];
  if (!line.purchaseId && strategy === "average")
    selected = values.filter((v) => v.cost !== null);
  return {
    ...base,
    cost: selected.reduce((s, v) => s + v.cost, 0) / selected.length,
    prices: selected,
    reason:
      strategy === "average" ? "仕入れごとの単価の単純平均" : selected[0].kind,
  };
}
export function recipeCost(data, recipe, options = {}) {
  const lines = recipe.lines.map((l) =>
    ingredientCost(data, l, {
      ...options,
      scale:
        l.independentRice && options.riceGrams != null
          ? number(options.riceGrams, { positive: true }) / recipe.riceGrams
          : options.scale || 1,
    }),
  );
  const unknown = lines.filter((l) => !l.excluded && l.cost === null).length;
  return {
    lines,
    subtotal: lines.reduce((s, l) => s + (l.cost ?? 0), 0),
    unknown,
    complete: unknown === 0,
  };
}
export function nutrition(data, recipe, options = {}) {
  const totals = { energy: 0, protein: 0, fat: 0, carbs: 0, salt: 0 };
  let unknown = 0;
  for (const line of recipe.lines) {
    const ingredient = data.ingredients.find((i) => i.id === line.ingredientId);
    const n = ingredient?.nutrition;
    const scale =
      line.independentRice && options.riceGrams != null
        ? options.riceGrams / recipe.riceGrams
        : options.scale || 1;
    const grams = convert(
      line.amount === null ? null : line.amount * scale,
      line.unit,
      "g",
      ingredient,
    );
    if (
      grams === null ||
      !n?.source ||
      Object.keys(totals).some((k) => n[k] == null)
    ) {
      unknown++;
      continue;
    }
    for (const k of Object.keys(totals)) totals[k] += (n[k] * grams) / 100;
  }
  return { totals, unknown };
}
export function monthlyTotal(purchases, month) {
  return purchases
    .filter(
      (p) =>
        !p.deletedAt && p.kind === "actual" && p.date.slice(0, 7) === month,
    )
    .reduce((s, p) => s + purchaseTotals(p).total, 0);
}
export function snapshot(data, recipe, options = {}) {
  return structuredClone({
    id: id(),
    recipeId: recipe.id,
    recipeTitle: recipe.title,
    date: options.asOf || today(),
    createdAt: new Date().toISOString(),
    cost: recipeCost(data, recipe, options),
    nutrition: nutrition(data, recipe, options),
    portions: options.portions || recipe.yieldAmount,
    riceGrams: options.riceGrams ?? recipe.riceGrams,
    minutes: recipe.minutes,
    steps: recipe.steps,
    rating: options.rating || null,
    note: options.note || "",
    photoIds: options.photoIds || [],
  });
}
export function confirmShopping(data, shoppingId, purchase) {
  const item = data.shopping.find((i) => i.id === shoppingId && !i.deletedAt);
  if (!item || !item.purchased || item.purchaseId)
    throw Error("購入済み・未登録の項目だけ仕入れ登録できます");
  purchaseTotals(purchase);
  const record = {
    ...purchase,
    id: id(),
    kind: "actual",
    updatedAt: new Date().toISOString(),
  };
  return {
    ...data,
    purchases: [...data.purchases, record],
    shopping: data.shopping.map((i) =>
      i.id === shoppingId
        ? { ...i, purchaseId: record.id, updatedAt: record.updatedAt }
        : i,
    ),
  };
}
export function validateBackup(value) {
  if (!value || value.schemaVersion !== 1)
    throw Error("対応していないバックアップ形式です");
  for (const k of collections) {
    if (!Array.isArray(value[k]) || value[k].length > 50000)
      throw Error(`${k} の形式が不正です`);
    const ids = new Set();
    for (const row of value[k]) {
      if (!row || typeof row.id !== "string" || ids.has(row.id))
        throw Error(`${k} のIDが不正です`);
      ids.add(row.id);
      if (row.updatedAt != null && typeof row.updatedAt !== "string")
        throw Error("更新日時が不正です");
      for (const field of ["photoIds", "mediaIds"])
        if (
          row[field] != null &&
          (!Array.isArray(row[field]) ||
            row[field].some(
              (id) => typeof id !== "string" || !/^[a-f0-9-]{36}$/i.test(id),
            ))
        )
          throw Error("写真IDが不正です");
      if (
        ["ingredients", "products", "shopping"].includes(k) &&
        typeof row.name !== "string"
      )
        throw Error("名前の形式が不正です");
      if (
        k === "sources" &&
        (typeof row.title !== "string" || typeof row.type !== "string")
      )
        throw Error("資料形式が不正です");
      if (
        k === "purchases" &&
        (!/^\d{4}-\d{2}-\d{2}$/.test(row.date) ||
          !["actual", "reference", "provisional"].includes(row.kind) ||
          typeof row.ingredientId !== "string" ||
          typeof row.unit !== "string")
      )
        throw Error("仕入れ形式が不正です");
      if (
        k === "cooks" &&
        (!row.cost ||
          !Array.isArray(row.cost.lines) ||
          !Number.isFinite(row.cost.subtotal) ||
          typeof row.recipeTitle !== "string" ||
          typeof row.date !== "string")
      )
        throw Error("調理記録が不正です");

      if (
        k === "recipes" &&
        (!Array.isArray(row.lines) ||
          !Array.isArray(row.steps) ||
          typeof row.title !== "string" ||
          !(row.yieldAmount > 0))
      )
        throw Error("レシピ形式が不正です");
      if (
        k === "recipes" &&
        (row.steps.some((step) => typeof step !== "string") ||
          row.lines.some(
            (line) =>
              !line ||
              typeof line.ingredientId !== "string" ||
              typeof line.unit !== "string" ||
              (line.amount != null &&
                (!Number.isFinite(line.amount) || line.amount < 0)),
          ))
      )
        throw Error("材料・工程の形式が不正です");
      if (k === "purchases") purchaseTotals(row);
      if(k === 'recipes' && row.stepDetails != null) {
        if(!Array.isArray(row.stepDetails) || row.stepDetails.length !== row.steps.length ||
          row.stepDetails.some(detail=>!detail || typeof detail.id!=='string' || !/^[a-f0-9-]{36}$/i.test(detail.id) ||
            !Array.isArray(detail.photoIds) || detail.photoIds.length>1 || detail.photoIds.some(id=>typeof id!=='string'||!/^[a-f0-9-]{36}$/i.test(id))) ||
          new Set(row.stepDetails.map(detail=>detail.id)).size!==row.stepDetails.length)
          throw Error('手順写真の形式が不正です');
      }
    }
  }
  if (
    !value.taxonomy ||
    !["categories", "tags", "units"].every(
      (k) =>
        Array.isArray(value.taxonomy[k]) &&
        value.taxonomy[k].every((s) => typeof s === "string"),
    )
  )
    throw Error("分類設定が不正です");
  return structuredClone(value);
}
export function csv(rows) {
  const cell = (v) => {
    let s = String(v ?? "");
    if (/^[=+@\-\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  };
  return "\uFEFF" + rows.map((row) => row.map(cell).join(",")).join("\r\n");
}
export const purchaseColumns = [
  "仕入れID",
  "食材ID",
  "商品ID",
  "日付",
  "店舗",
  "区分",
  "内容量",
  "内容単位",
  "セット数",
  "セット単位",
  "入力価格",
  "税込入力",
  "税率",
  "税込補正",
  "特売",
];
export function purchaseCSV(purchases) {
  return csv([
    purchaseColumns,
    ...purchases
      .filter((p) => !p.deletedAt)
      .map((p) => [
        p.id,
        p.ingredientId,
        p.productId || "",
        p.date,
        p.store,
        p.kind,
        p.content,
        p.unit,
        p.sets,
        p.setUnit,
        p.price,
        p.taxIncluded ? "true" : "false",
        p.taxRate,
        p.actualTotal,
        p.sale ? "true" : "false",
      ]),
  ]);
}
export function parseCSV(input) {
  const rows = [];
  let row = [],
    cell = "",
    quoted = false;
  input = input.replace(/^\uFEFF/, "");
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (c === '"') {
      if (quoted && input[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (quoted) quoted = false;
      else if (cell === "") quoted = true;
      else throw Error("CSVの引用符が不正です");
    } else if (c === "," && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((c === "\n" || c === "\r") && !quoted) {
      if (c === "\r" && input[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (quoted) throw Error("CSVの引用符が閉じていません");
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c !== ""));
}
export function importPurchaseCSV(text, data) {
  const rows = parseCSV(text);
  if (JSON.stringify(rows.shift()) !== JSON.stringify(purchaseColumns))
    throw Error("こしらえから出力した仕入れCSVの列を使用してください");
  const purchases = [];
  let skipped = 0;
  const seen = new Set(data.purchases.map((p) => p.id));
  for (const [i, r] of rows.entries()) {
    if (r.length !== purchaseColumns.length)
      throw Error(`${i + 2}行目の列数が不正です`);
    const [
      key,
      ingredientId,
      productId,
      date,
      store,
      kind,
      content,
      unit,
      sets,
      setUnit,
      price,
      taxIncluded,
      taxRate,
      actualTotal,
      sale,
    ] = r.map((v) => (/^'[=+@\-\t\r]/.test(v) ? v.slice(1) : v));
    if (key && seen.has(key)) {
      skipped++;
      continue;
    }
    if (!data.ingredients.some((x) => x.id === ingredientId && !x.deletedAt))
      throw Error(
        `${i + 2}行目の食材IDが見つかりません。先に同じ料理帖のJSONを復元してください`,
      );
    if (
      productId &&
      !data.products.some(
        (p) =>
          p.id === productId && p.ingredientId === ingredientId && !p.deletedAt,
      )
    )
      throw Error(`${i + 2}行目の商品と食材が一致しません`);
    if (
      !["true", "false"].includes(taxIncluded) ||
      !["true", "false"].includes(sale) ||
      !["actual", "reference", "provisional"].includes(kind) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date)
    )
      throw Error(`${i + 2}行目の区分・日付・真偽値が不正です`);
    const record = {
      id: key || id(),
      ingredientId,
      productId,
      date,
      store,
      kind,
      content: number(content, { positive: true }),
      unit,
      sets: number(sets, { positive: true }),
      setUnit,
      price: number(price),
      taxIncluded: taxIncluded === "true",
      taxRate: Number(taxRate),
      actualTotal: number(actualTotal, { optional: true }),
      sale: sale === "true",
      updatedAt: new Date().toISOString(),
    };
    purchaseTotals(record);
    purchases.push(record);
    seen.add(record.id);
  }
  return { purchases, skipped };
}

// Rebase an AI registration only; never merge conflicting edits to existing rows.
export function mergeAIRegistration(base, proposed, current) {
  const stable = (x) => JSON.stringify(x, function (key, value) {
    return value && !Array.isArray(value) && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]])) : value;
  });
  const same = (a,b) => stable(a) === stable(b);
  const conflict = () => { throw Error('同じ資料・食材が別の画面で変更されました。入力は保持しています。変更内容を確認してください'); };
  const merged = structuredClone(current);
  if (base.schemaVersion !== current.schemaVersion) conflict();
  // A reset or physical deletion must not be undone by a stale editor.
  for (const key of collections) {
    if (base[key].some(row => !current[key].some(x => x.id === row.id))) conflict();
    if (!['ingredients','sources','recipes'].includes(key) && !same(base[key],proposed[key])) conflict();
  }
  for (const key of ['ingredients','sources','recipes']) {
    for (const before of base[key]) if (!proposed[key].some(x => x.id === before.id)) conflict();
    for (const row of proposed[key]) {
      const before = base[key].find(x => x.id === row.id);
      if (same(before,row)) continue;
      const index = merged[key].findIndex(x => x.id === row.id);
      const latest = merged[key][index];
      if (!same(latest,before) && !same(latest,row)) conflict();
      if (index < 0) merged[key].push(structuredClone(row));
      else merged[key][index] = structuredClone(row);
    }
  }
  for (const recipe of proposed.recipes.filter(r => !base.recipes.some(x => x.id === r.id))) {
    if (recipe.lines.some(line => !merged.ingredients.some(i => i.id === line.ingredientId && !i.deletedAt))) conflict();
    if (recipe.sourceId && !merged.sources.some(s => s.id === recipe.sourceId && !s.deletedAt)) conflict();
  }
  return validateBackup(merged);
}
