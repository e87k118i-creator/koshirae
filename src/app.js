import * as D from "./domain.js";
import * as S from "./store.js";
import * as Cloud from "./sync.js";
import * as AI from "./ai.js";
import { prepareAttachments } from "./video.js";
import { recipePaper } from "./recipe-print.js";
import { createRecipePdf } from "./recipe-pdf.js";
const $ = (s, root = document) => root.querySelector(s);
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const yen = (n) =>
  n == null
    ? "未算出"
    : new Intl.NumberFormat("ja-JP", {
        style: "currency",
        currency: "JPY",
        maximumFractionDigits: 1,
      }).format(n);
const qty = (n) => (n == null ? "未確認" : Number(n.toFixed(2)));
const live = (key) => data[key].filter((x) => !x.deletedAt);
const find = (key, id) => data[key].find((x) => x.id === id);
const name = (key, id) => find(key, id)?.name || "未指定";
const ingredientCategories = () =>
  data.taxonomy.ingredientCategories ?? [
    "野菜",
    "果物",
    "肉",
    "魚介",
    "卵・乳製品",
    "豆・豆製品",
    "米・穀類・麺",
    "乾物・海藻",
    "調味料",
    "加工食品",
    "その他",
    ...new Set(data.ingredients.map((item) => item.category).filter(Boolean)),
  ];
const opt = (values, selected) =>
  values
    .map((v) => {
      const [value, label] = Array.isArray(v) ? v : [v, v];
      return `<option value="${esc(value)}" ${String(value) === String(selected) ? "selected" : ""}>${esc(label)}</option>`;
    })
    .join("");
const button = (text, action, id = "", cls = "") =>
  `<button type="button" class="${cls}" data-action="${action}" data-id="${esc(id)}">${text}</button>`;
const field = (label, name, value = "", type = "text", extra = "") =>
  `<label class="field">${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
const select = (label, name, values, value = "", extra = "") =>
  `<label class="field">${label}<select name="${name}" ${extra}>${opt(values, value)}</select></label>`;
const area = (label, name, value = "") =>
  `<label class="field wide">${label}<textarea name="${name}">${esc(value)}</textarea></label>`;
const check = (label, name, value = false) =>
  `<label class="check"><input type="checkbox" name="${name}" ${value ? "checked" : ""}>${label}</label>`;
const photoInput = (label = "写真を追加（複数可・最初が代表写真）") =>
  `<label class="field wide">${label}<input name="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple></label>`;
const photoEditor = (record = {}) =>
  `${photoInput()}${(record.photoIds || []).length ? `<div class="wide"><p class="subtle">代表写真と、取り除く写真を選択</p><div class="gallery">${record.photoIds.map((id, i) => `<div><img data-media="${esc(id)}" alt="保存済み写真"><label><input type="radio" name="coverId" value="${esc(id)}" ${i === 0 ? "checked" : ""}>代表</label><label><input type="checkbox" name="removePhoto" value="${esc(id)}">外す</label></div>`).join("")}</div></div>` : ""}`;
async function photos(f, previous = []) {
  const removed = f.getAll("removePhoto");
  const ids = [
    ...previous.filter((id) => !removed.includes(id)),
    ...(await S.addFiles(f.getAll("photos").filter((x) => x.size))),
  ];
  const cover = f.get("coverId");
  return cover && ids.includes(cover)
    ? [cover, ...ids.filter((id) => id !== cover)]
    : ids;
}
const empty = (text, action, label = "追加する") =>
  `<div class="empty"><div class="empty-symbol">◌</div><p>${text}</p>${action ? button(label, action, "", "secondary") : ""}</div>`;
const tabs = (items, selected, action) =>
  `<div class="tabs">${items.map(([key, label]) => button(label, action, key, key === selected ? "active" : "")).join("")}</div>`;
const icons = {
  home: "M3 11 12 3l9 8v10h-6v-7H9v7H3z",
  recipes: "M4 3h14a2 2 0 0 1 2 2v16H6a2 2 0 0 1-2-2zm0 14h16M8 3v14",
  ingredients:
    "M12 21C2 17 2 7 5 5c3-1 5 1 7 1s4-2 7-1c3 2 3 12-7 16zM12 6c0-4 3-5 5-4",
  shopping: "M3 8h18l-2 12H5zM8 8l4-6 4 6",
  manage: "M4 6h16M4 12h16M4 18h16M8 3v6M16 9v6M10 15v6",
};
const pages = [
  ["home", "ホーム"],
  ["recipes", "レシピ"],
  ["ingredients", "食材"],
  ["shopping", "買い物"],
  ["manage", "管理"],
];
let data = await S.load();
let settings;
try {
  settings = JSON.parse(
    localStorage.getItem(S.namespace + "-settings") || "{}",
  );
} catch {
  settings = {};
}
let view = {
  recipeTab: "all",
  ingredientTab: "ingredients",
  shoppingTab: "all",
  query: "",
  category: "",
  sort: "new",
  store: "",
  from: "",
  to: "",
  ingredient: "",
  kind: "",
  product: "",
  purchaseSort: "date",
  compareUnit: "",
  month: D.today().slice(0, 7),
  grid: settings.grid || "grid",
};
let activeRecipe = null,
  cooking = false,
  cookOptions = {},
  mediaUrls = new Map(),
  pendingDelete = null;
let localRevision = JSON.stringify(data);
let syncing = false,
  syncMessage = "同期するには管理からログイン";
function toast(message) {
  $("#toast").textContent = message;
  $("#toast").style.display = "block";
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => ($("#toast").style.display = "none"), 4500);
}
function close() {
  $("#dialog").close();
}
function dialog(title, body, submit, saveLabel = "保存する") {
  $("#dialog-content").innerHTML =
    `<div class="dialog-head"><h2 id="dialog-title">${esc(title)}</h2>${button("×", "close", "", "icon-button")}</div><form id="editor">${body}<p class="error" role="alert"></p>${submit ? `<div class="form-actions">${button("キャンセル", "close", "", "secondary")}<button class="primary" type="submit">${saveLabel}</button></div>` : ""}</form>`;
  if (!$("#dialog").open) $("#dialog").showModal();
  if (submit)
    $("#editor").addEventListener("submit", async (e) => {
      e.preventDefault();
      const form = e.currentTarget;
      const submitButton = $("[type=submit]", form);
      submitButton.disabled = true;
      try {
        await submit(new FormData(form), form);
      } catch (error) {
        $(".error", form).textContent = error.message;
      } finally {
        submitButton.disabled = false;
      }
    });
  hydrateMedia($("#dialog"));
}
async function commit(next, message = "保存しました", aiBase = null) {
  await navigator.locks.request(S.namespace, async () => {
    const current = await S.load();
    if (aiBase) next = D.mergeAIRegistration(aiBase, next, current);
    else if (JSON.stringify(current) !== localRevision)
      throw Error(
        "別の画面で更新されました。再読み込みしてから保存してください（入力内容は残っています）",
      );
    next = await S.saveIfUnchanged(JSON.stringify(current), next);
    data = next;
    localRevision = JSON.stringify(next);
  });
  close();
  render();
  toast(message);
  scheduleSync();
}
async function upsert(key, record) {
  const next = structuredClone(data);
  record = {
    ...record,
    id: record.id || D.id(),
    updatedAt: new Date().toISOString(),
  };
  const i = next[key].findIndex((x) => x.id === record.id);
  if (i < 0) next[key].push(record);
  else next[key][i] = record;
  await commit(next);
}
function heading(title, subtitle, action = "", label = "＋ 追加") {
  return `<div class="page-head"><div><h1>${title}</h1><p>${subtitle}</p></div>${action ? button(label, action, "", "primary") : ""}</div>`;
}
function page() {
  return location.hash.split("/")[0].slice(1) || "home";
}
function navigation() {
  $("#navigation").innerHTML = pages
    .map(
      ([key, label]) =>
        `<a href="#${key}" ${page() === key ? 'aria-current="page"' : ""}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${icons[key]}"/></svg>${label}</a>`,
    )
    .join("");
}
function render() {
  navigation();
  $("#app").innerHTML = (
    {
      home: home,
      recipes: recipes,
      ingredients: ingredients,
      shopping: shopping,
      manage: manage,
    }[page()] || home
  )();
  hydrateMedia();
  $("#date-label").textContent = new Intl.DateTimeFormat("ja-JP", {
    month: "long",
    day: "numeric",
    weekday: "short",
  }).format(new Date());
  $("#network").textContent = navigator.onLine ? "" : "· オフライン";
}
const art = `<svg class="hero-art" viewBox="0 0 320 200" fill="none" aria-hidden="true"><ellipse cx="166" cy="165" rx="125" ry="15" fill="#c6d0b5" opacity=".45"/><path d="M74 109h175l-15 49q-4 15-25 15H111q-20 0-24-15z" fill="#faf8ec" stroke="#8e9a78" stroke-width="2"/><path d="M60 108h204M123 94h90M168 78v16" stroke="#6e7e5e" stroke-width="5" stroke-linecap="round"/><path d="m238 46-26 53" stroke="#a88a62" stroke-width="9" stroke-linecap="round"/><ellipse cx="244" cy="33" rx="13" ry="24" transform="rotate(23 244 33)" fill="#bca17b"/><path d="M97 83c-18-25-38-12-27 5 12 17 28 7 20-8m1-1c1-30 22-38 27-18 4 18-23 30-23 30" fill="#a1b48b"/><path d="M144 62c-12-13 13-21 0-34m31 35c-12-13 13-21 0-34" stroke="#a6b08e" stroke-width="2" stroke-linecap="round"/></svg>`;
function home() {
  const month = D.today().slice(0, 7),
    favorites = live("recipes").filter((r) => r.favorite),
    recent = live("cooks").slice().reverse().slice(0, 3);
  const panels = {
    favorites: `<section class="panel"><div class="panel-head"><h2>お気に入りの料理</h2><a href="#recipes">料理帖へ →</a></div>${
      favorites.length
        ? favorites
            .slice(0, 3)
            .map(
              (r) =>
                `<div class="row"><div class="row-main">${esc(r.title)}<small>${esc(r.category)}</small></div>${button("開く", "recipe-detail", r.id, "secondary")}</div>`,
            )
            .join("")
        : empty(
            "また作りたい料理を、お気に入りに。",
            "recipe-new",
            "レシピを登録",
          )
    }</section>`,
    spending: `<section class="panel"><div class="panel-head"><h2>今月の仕入れ</h2><small>${esc(month)}</small></div><div class="stats"><span class="stat">${yen(D.monthlyTotal(data.purchases, month))}</span><small>税込・購入実績のみ</small></div><p class="subtle">参考価格と買い物の予定額は含みません。</p>${
      live("purchases")
        .filter((p) => p.kind === "actual")
        .slice(-3)
        .reverse()
        .map(
          (p) =>
            `<div class="row"><div>${esc(name("ingredients", p.ingredientId))}<small>${esc(p.date)} · ${esc(p.store)}</small></div><span class="money">${yen(D.purchaseTotals(p).total)}</span></div>`,
        )
        .join("") ||
      empty(
        "仕入れを記録すると、ここに日々の実績が並びます。",
        "purchase-new",
        "仕入れを記録",
      )
    }</section>`,
    recent: `<section class="panel"><div class="panel-head"><h2>最近つくったもの</h2><small>台所の記録</small></div>${recent.length ? recent.map((c) => `<div class="row"><div>${esc(c.recipeTitle)}<small>${esc(c.date)} · ${"★".repeat(c.rating || 0)}</small></div>${button("記録を見る", "cook-detail", c.id, "secondary")}</div>`).join("") : empty("料理の写真や感想を、少しずつ残しましょう。")}</section>`,
    prices: `<section class="panel"><div class="panel-head"><h2>食材の価格メモ</h2><a href="#ingredients">食材へ →</a></div>${
      live("purchases")
        .slice(-3)
        .reverse()
        .map(
          (p) =>
            `<div class="row"><div>${esc(name("ingredients", p.ingredientId))}<small>${esc(p.store)} · ${kindLabel(p.kind)}</small></div><span class="money">${yen(D.purchaseTotals(p).unitPrice)}<small> / ${esc(p.unit)}</small></span></div>`,
        )
        .join("") ||
      empty("いつもの食材の値段を、比べやすく。", "purchase-new", "価格を記録")
    }</section>`,
  };
  const order = settings.panels || [
    "favorites",
    "spending",
    "recent",
    "prices",
  ];
  return `<section class="hero"><div><p class="eyebrow">A LITTLE NOTE FROM YOUR KITCHEN</p><h1>今日も、ひとつこしらえよう。</h1><p>いつもの料理も、はじめての味も。<br>あなたの台所を、一冊の料理帖に。</p><div class="hero-actions">${button("＋ レシピを書く", "recipe-new", "", "primary")}${button("仕入れを記録", "purchase-new", "", "secondary")}</div></div>${art}</section><div class="grid">${order
    .filter((k) => !settings.hiddenPanels?.includes(k))
    .map((k) => panels[k] || "")
    .join("")}</div>`;
}
function recipeCards(rows) {
  return `<div class="recipe-grid ${view.grid === "list" ? "list" : ""}">${rows.map((r) => `<article class="recipe-card">${r.photoIds?.length ? `<img class="cover" data-media="${esc(r.photoIds[0])}" alt="${esc(r.title)}">` : '<div class="cover" aria-hidden="true">♧</div>'}<div class="body"><div class="panel-head"><span class="tag">${esc(r.category || "未分類")}</span>${button(r.favorite ? "♥" : "♡", "favorite", r.id, "icon-button")}</div><h3>${button(esc(r.title), "recipe-detail", r.id)}</h3><small>${r.minutes ? `${esc(r.minutes)}分 · ` : ""}${esc(r.yieldAmount)}${esc(r.yieldUnit)}${r.onigiri ? ` · ご飯${esc(r.riceGrams)}g` : ""}</small></div></article>`).join("")}</div>`;
}
function recipes() {
  if (activeRecipe && find("recipes", activeRecipe))
    return recipeDetail(find("recipes", activeRecipe));
  let rows = live("recipes").filter(
    (r) =>
      (view.recipeTab !== "favorites" || r.favorite) &&
      (!view.query ||
        [r.title, r.category, ...(r.tags || [])]
          .join(" ")
          .includes(view.query)) &&
      (!view.category || r.category === view.category),
  );
  rows.sort(
    view.sort === "name"
      ? (a, b) => a.title.localeCompare(b.title, "ja")
      : (a, b) => b.updatedAt.localeCompare(a.updatedAt),
  );
  return (
    heading(
      "料理帖",
      "ひとつずつ、自分の味に。",
      "recipe-new",
      "＋ レシピを書く",
    ) +
    tabs(
      [
        ["all", "すべてのレシピ"],
        ["favorites", "お気に入り"],
        ["history", "調理履歴"],
      ],
      view.recipeTab,
      "recipe-tab",
    ) +
    (view.recipeTab === "history"
      ? `<div class="panel">${
          live("cooks")
            .slice()
            .reverse()
            .map(
              (c) =>
                `<div class="row"><div>${esc(c.recipeTitle)}<small>${esc(c.date)} · ${yen(c.cost.subtotal)}${c.cost.unknown ? "（部分小計）" : ""}</small></div>${button("記録を見る", "cook-detail", c.id, "secondary")}</div>`,
            )
            .join("") || empty("調理モードで、完成した料理を記録できます。")
        }</div>`
      : `<div class="toolbar"><input aria-label="レシピを検索" data-filter="query" value="${esc(view.query)}" placeholder="料理名・分類・タグで検索">${select("分類", "category", [["", "すべての分類"], ...data.taxonomy.categories], view.category, 'data-filter="category"')}${select(
          "並び順",
          "sort",
          [
            ["new", "更新順"],
            ["name", "名前順"],
          ],
          view.sort,
          'data-filter="sort"',
        )}${button(view.grid === "grid" ? "☷ リスト" : "▦ グリッド", "grid", "", "secondary")}</div>${rows.length ? recipeCards(rows) : empty("まだ料理帖にレシピがありません。最初の一品を登録しましょう。", "recipe-new", "最初のレシピを書く")}`)
  );
}
const kindLabel = (k) =>
  ({ actual: "実績", reference: "参考", provisional: "暫定", manual: "手動" })[
    k
  ] || "未確認";
function ingredients() {
  const rows = live("ingredients").filter(
    (i) =>
      (!view.query || i.name.includes(view.query)) &&
      (view.ingredientTab !== "staples" || i.staple),
  );
  let purchases = live("purchases")
    .filter(
      (p) =>
        (!view.store || p.store === view.store) &&
        (!view.ingredient || p.ingredientId === view.ingredient) &&
        (!view.kind || p.kind === view.kind) &&
        (!view.product || p.productId === view.product) &&
        (!view.from || p.date >= view.from) &&
        (!view.to || p.date <= view.to) &&
        (!view.query ||
          [
            name("ingredients", p.ingredientId),
            name("products", p.productId),
            p.store,
          ]
            .join(" ")
            .includes(view.query)),
    )
    .sort((a, b) =>
      view.purchaseSort === "price"
        ? D.purchaseTotals(a).unitPrice - D.purchaseTotals(b).unitPrice
        : view.purchaseSort === "store"
          ? (a.store || "").localeCompare(b.store || "", "ja")
          : b.date.localeCompare(a.date),
    );
  return (
    heading(
      "食材と仕入れ",
      "食材・商品・仕入れを、それぞれの記録に。",
      "ingredient-new",
      "＋ 食材を追加",
    ) +
    tabs(
      [
        ["ingredients", "食材一覧"],
        ["products", "商品"],
        ["purchases", "仕入れ・参考価格"],
        ["trends", "価格動向"],
        ["staples", "常備食材"],
      ],
      view.ingredientTab,
      "ingredient-tab",
    ) +
    `<div class="toolbar"><input data-filter="query" aria-label="食材を検索" placeholder="食材・商品・店舗で検索" value="${esc(view.query)}">${button("＋ 仕入れ・価格", "purchase-new", "", "primary")}${button("＋ 商品", "product-new", "", "secondary")}</div>` +
    (["ingredients", "staples"].includes(view.ingredientTab)
      ? `<div class="panel">${rows.map((i) => `<div class="row"><div class="row-main"><strong>${esc(i.name)}</strong><small>${esc(i.category)} ${i.staple ? " · 常備" : ""} ${i.nutrition?.source ? " · 栄養登録済" : " · 栄養未確認"}</small></div>${button("編集", "ingredient-edit", i.id, "secondary")}</div>`).join("") || empty("料理に使う食材を登録してください。", "ingredient-new")}</div>`
      : view.ingredientTab === "products"
        ? `<div class="panel">${
            live("products")
              .map(
                (p) =>
                  `<div class="row"><div class="row-main">${esc(p.name)}<small>${esc(name("ingredients", p.ingredientId))} · ${esc(p.content)}${esc(p.unit)}</small></div>${button("仕入れ", "product-purchase", p.id, "primary")}${button("編集", "product-edit", p.id, "secondary")}</div>`,
              )
              .join("") ||
            empty(
              "同じ食材でも、商品ごとに内容量や写真を管理できます。",
              "product-new",
            )
          }</div>`
        : `<div class="panel"><div class="fields">${select("食材", "ingredient", [["", "すべて"], ...live("ingredients").map((i) => [i.id, i.name])], view.ingredient, 'data-filter="ingredient"')}${select(
            "店舗",
            "store",
            [
              ["", "すべて"],
              ...new Set(
                live("purchases")
                  .map((p) => p.store)
                  .filter(Boolean),
              ),
            ],
            view.store,
            'data-filter="store"',
          )}${field("開始日", "from", view.from, "date", 'data-filter="from"')}${field("終了日", "to", view.to, "date", 'data-filter="to"')}${select("商品", "product", [["", "すべて"], ...live("products").map((p) => [p.id, p.name])], view.product, 'data-filter="product"')}${select(
            "並び順",
            "purchaseSort",
            [
              ["date", "日付が新しい順"],
              ["price", "単価が安い順（同じ単位内で比較）"],
              ["store", "店舗順"],
            ],
            view.purchaseSort,
            'data-filter="purchaseSort"',
          )}${field("集計月（暦月）", "month", view.month, "month", 'data-filter="month"')}${select("比較単位", "compareUnit", [["", "購入時の単位"], ...data.taxonomy.units], view.compareUnit, 'data-filter="compareUnit"')}${select(
            "記録区分",
            "kind",
            [
              ["", "すべて"],
              ["actual", "実績"],
              ["reference", "参考"],
              ["provisional", "暫定"],
            ],
            view.kind,
            'data-filter="kind"',
          )}</div><p class="subtle">${esc(view.month)}の実績合計（全店舗）：${yen(D.monthlyTotal(data.purchases, view.month))} · 参考価格は集計対象外</p>${view.ingredientTab === "trends" ? priceTrends(purchases) : purchases.map((p) => `<div class="row"><div class="row-main"><span class="tag">${kindLabel(p.kind)}</span>${p.sale ? '<span class="tag">特売</span>' : ""}<strong>${esc(name("ingredients", p.ingredientId))}</strong><small>${esc(p.date)} · ${esc(p.store)} · ${esc(name("products", p.productId))}<br>${qty(D.purchaseTotals(p).quantity)}${esc(p.unit)} · ${yen(D.purchaseTotals(p).unitPrice)}/${esc(p.unit)}</small></div><div><span class="money">${yen(D.purchaseTotals(p).total)}</span><div class="row-actions">${button("再購入", "repurchase", p.id)}${button("編集", "purchase-edit", p.id)}</div></div></div>`).join("") || empty("仕入れ実績や参考価格を登録してください。", "purchase-new")}</div>`)
  );
}
function priceTrends(rows) {
  const groups = new Map();
  for (const p of rows) {
    const ingredient = find("ingredients", p.ingredientId),
      unit = view.compareUnit || p.unit,
      quantity = D.convert(
        D.purchaseTotals(p).quantity,
        p.unit,
        unit,
        ingredient,
      );
    const record = {
      ...p,
      comparisonUnit: unit,
      comparisonPrice:
        quantity === null ? null : D.purchaseTotals(p).total / quantity,
    };
    const key = p.ingredientId + ":" + unit;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  }
  return (
    [...groups.values()]
      .map((group) => {
        const max = Math.max(...group.map((p) => p.comparisonPrice || 0), 1);
        return `<h3>${esc(name("ingredients", group[0].ingredientId))} / ${esc(group[0].comparisonUnit)}</h3>${group.map((p) => `<div class="row"><div class="row-main">${esc(p.store || "店舗未指定")}<small>${esc(p.date)} · ${kindLabel(p.kind)}${p.comparisonPrice === null ? " · 換算根拠なし" : ""}</small><div class="chart-bar"><span style="width:${((p.comparisonPrice || 0) / max) * 100}%"></span></div></div><span>${yen(p.comparisonPrice)}</span></div>`).join("")}`;
      })
      .join("") ||
    empty(
      "価格を記録すると店舗・日付ごとに比較できます。換算できない値は未算出です。",
    )
  );
}

function shopping() {
  let rows = live("shopping").filter((s) => !s.purchaseId);
  if (view.shoppingTab === "purchased") rows = rows.filter((s) => s.purchased);
  if (view.shoppingTab === "stores")
    rows.sort((a, b) => (a.store || "").localeCompare(b.store || ""));
  return (
    heading(
      "買い物メモ",
      "買うものと、買ったものを。",
      "shopping-new",
      "＋ 買い物を追加",
    ) +
    tabs(
      [
        ["all", "買い物一覧"],
        ["stores", "店舗別"],
        ["purchased", "購入済み・未登録"],
      ],
      view.shoppingTab,
      "shopping-tab",
    ) +
    `<p class="notice">購入チェックと仕入れ登録は別です。購入済みの項目は、内容を確認して登録するまで残ります。</p><div class="panel">${rows.map((s) => `<div class="row"><label class="check"><input type="checkbox" data-shopping="${esc(s.id)}" ${s.purchased ? "checked" : ""} aria-label="${esc(s.name)}を購入済みにする"></label><div class="row-main"><strong>${esc(s.name)}</strong><small>${esc(s.quantity)}${esc(s.unit)} · ${esc(s.store || "店舗未定")}${s.purchased ? " · 購入済み・仕入れ未登録" : ""}</small></div><div class="row-actions">${s.purchased ? button("内容を確認・登録", "shopping-register", s.id, "primary") : button("編集", "shopping-edit", s.id, "secondary")}${!s.purchased ? button("削除", "delete-shopping", s.id, "danger") : ""}</div></div>`).join("") || empty("買うものをメモして、買い物を気持ちよく。", "shopping-new", "買い物を追加")}</div>`
  );
}
function manage() {
  return (
    heading("管理", "料理帖を、あなたらしく整える。") +
    '<p><a href="./update.html">アプリを最新版に更新</a></p>' +
    `<section class="panel"><div class="panel-head"><h2>レシピを取り込む</h2><small>資料から、料理帖へ</small></div><p class="subtle">動画・Webの出典、写真・複数ページ・PDFを保存し、元資料と照合して手入力できます。ログイン後はGemini無料枠でAI抽出し、内容を確認・修正して登録できます。Instagram・Facebookは「＋ 動画URL」から公開投稿のURLを指定できます。取得制限のある投稿は、説明文の貼り付けや画像添付が必要です。</p><div class="toolbar">${["動画URL", "動画ファイル", "Webサイト", "画像・写真", "PDF"].map((t) => button("＋ " + t, "source-new", t, "secondary")).join("")}</div>${live(
      "sources",
    )
      .map(
        (s) =>
          `<div class="row"><div>${esc(s.title)}<small>${esc(s.type)} · ${esc(s.updatedAt.slice(0, 10))} · ${s.recipeId ? "登録済み" : "確認待ち"}</small></div>${button("照合・登録", "source-view", s.id, "secondary")}</div>`,
      )
      .join(
        "",
      )}</section><div class="grid"><section class="panel"><h2>同期とバックアップ</h2><p class="notice" id="sync-status">${esc(syncMessage)}</p><div class="toolbar">${Cloud.signedIn() ? button("今すぐ同期", "sync", "", "primary") + button("ログアウト", "logout", "", "secondary") : button("メールでログイン", "login", "", "primary")}${button("JSONバックアップ", "backup", "", "secondary")}${button("JSONから復元", "restore", "", "secondary")}${button("仕入れCSV出力", "csv", "", "secondary")}${button("仕入れCSV取込", "csv-import", "", "secondary")}</div><p class="subtle">バックアップは写真・元資料を含みます。個人データが入るため、非公開の場所に保管してください。端末の表示設定は同期しません。</p><p class="subtle" id="media-size"></p></section><section class="panel"><h2>表示と使い心地</h2><p class="subtle">この端末だけに適用されます。</p>${button("テーマ・背景・文字", "settings", "", "secondary")}${button("ホームのパネル", "home-settings", "", "secondary")}</section><section class="panel"><h2>分類・タグ・単位</h2><p class="subtle">食材固有の換算根拠は食材の編集画面で管理できます。</p>${button("分類を整える", "taxonomy", "", "secondary")}</section><section class="panel"><h2>削除・初期化</h2><p class="subtle">こしらえの現在の環境だけが対象です。たくわえと共有アカウントは削除しません。</p>${button("こしらえを初期化", "reset", "", "danger")}</section></div>`
  );
}
function ingredientEditor(record = {}) {
  const n = record.nutrition || {},
    c = record.conversions?.[0] || {};
  dialog(
    record.id ? "食材を編集" : "食材を追加",
    `<div class="fields">${field("食材名", "name", record.name, "text", 'required maxlength="100"')}${select("分類", "category", [["", "未分類"], ...new Set([...ingredientCategories(), record.category].filter(Boolean))], record.category)}<p class="subtle">分類の候補は「管理 → 分類を整える」で編集できます。</p>${select("比較単位", "unit", data.taxonomy.units, record.unit || "g")}${check("常備食材・調味料", "staple", record.staple)}${photoEditor(record)}<h3 class="wide">単位の換算（この食材だけ）</h3>${field("換算前の単位", "from", c.from)}${field("換算後の単位", "to", c.to)}${field("換算前1単位あたりの量", "factor", c.factor, "number", 'min="0.0001" step="any"')}${field("根拠・出典（必須）", "conversionSource", c.source)}<div class="wide" id="extra-conversions">${(record.conversions || []).slice(1).map(conversionRow).join("")}</div><div class="wide">${button("＋ 換算根拠を追加", "conversion-add", "", "secondary")}</div><h3 class="wide">100gあたりの栄養（不明は空欄）</h3>${field("エネルギー kcal", "energy", n.energy, "number", 'min="0" step="any"')}${field("たんぱく質 g", "protein", n.protein, "number", 'min="0" step="any"')}${field("脂質 g", "fat", n.fat, "number", 'min="0" step="any"')}${field("炭水化物 g", "carbs", n.carbs, "number", 'min="0" step="any"')}${field("食塩相当量 g", "salt", n.salt, "number", 'min="0" step="any"')}${field("食品成分表・商品表示の出典", "nutritionSource", n.source)}</div>${record.id ? button("この食材を削除", "delete-ingredients", record.id, "danger") : ""}`,
    async (f) => {
      const conversions = f.get("factor")
        ? [
            {
              from: f.get("from").trim(),
              to: f.get("to").trim(),
              factor: D.number(f.get("factor"), { positive: true }),
              source: f.get("conversionSource").trim(),
            },
          ]
        : [];
      for (const row of document.querySelectorAll(".conversion-row"))
        conversions.push({
          from: $("[name=extraFrom]", row).value.trim(),
          to: $("[name=extraTo]", row).value.trim(),
          factor: D.number($("[name=extraFactor]", row).value, {
            positive: true,
          }),
          source: $("[name=extraSource]", row).value.trim(),
        });
      if (conversions.some((c) => !c.from || !c.to || !c.source))
        throw Error("すべての換算に単位と根拠を入力してください");
      if (
        conversions.length &&
        (!conversions[0].from || !conversions[0].to || !conversions[0].source)
      )
        throw Error("換算の単位と根拠を入力してください");
      const nutrition = Object.fromEntries(
        ["energy", "protein", "fat", "carbs", "salt"].map((k) => [
          k,
          D.number(f.get(k), { optional: true }),
        ]),
      );
      nutrition.source = f.get("nutritionSource").trim();
      await upsert("ingredients", {
        ...record,
        name: f.get("name").trim(),
        category: f.get("category"),
        unit: f.get("unit"),
        staple: f.has("staple"),
        conversions,
        nutrition,
        photoIds: await photos(f, record.photoIds || []),
      });
    },
  );
}
function productEditor(record = {}) {
  if (!live("ingredients").length) return ingredientEditor();
  dialog(
    record.id ? "商品を編集" : "商品を追加",
    `<div class="fields">${field("商品名", "name", record.name, "text", "required")}${select(
      "食材",
      "ingredientId",
      live("ingredients").map((i) => [i.id, i.name]),
      record.ingredientId,
    )}${field("1セットの内容量", "content", record.content || "", "number", 'min="0.0001" step="any" required')}${select("内容量の単位", "unit", data.taxonomy.units, record.unit || "g")}${field("セット単位", "setUnit", record.setUnit || "袋")}${photoEditor(record)}</div>${record.id ? button("商品を削除", "delete-products", record.id, "danger") : ""}`,
    async (f) => {
      await upsert("products", {
        ...record,
        name: f.get("name"),
        ingredientId: f.get("ingredientId"),
        content: D.number(f.get("content"), { positive: true }),
        unit: f.get("unit"),
        setUnit: f.get("setUnit"),
        photoIds: await photos(f, record.photoIds || []),
      });
    },
  );
}
function purchaseEditor(record = {}, shoppingId = null) {
  if (!live("ingredients").length) {
    toast("最初に食材を登録してください");
    return ingredientEditor();
  }
  dialog(
    shoppingId
      ? "購入内容を確認・仕入れ登録"
      : record.id
        ? "仕入れ・価格を編集"
        : "仕入れ・価格を記録",
    `<div class="fields">${select(
      "食材",
      "ingredientId",
      live("ingredients").map((i) => [i.id, i.name]),
      record.ingredientId,
    )}${select("商品（任意）", "productId", [["", "指定なし"], ...live("products").map((p) => [p.id, p.name])], record.productId)}${select(
      "記録の区分",
      "kind",
      [
        ["actual", "購入実績"],
        ["reference", "参考価格（支出対象外）"],
        ["provisional", "暫定価格（支出対象外）"],
      ],
      shoppingId ? "actual" : record.kind || "actual",
      shoppingId ? "disabled" : "",
    )}${field("購入日・確認日", "date", record.date || D.today(), "date", "required")}${field("店舗", "store", record.store)}${check("特売価格", "sale", record.sale)}<label class="field">1セットの内容量<div class="quantity"><input name="content" type="number" min="0.0001" step="any" value="${esc(record.content || "")}" required aria-label="1セットの内容量"><select name="unit" aria-label="内容量の単位">${opt(data.taxonomy.units, record.unit || "g")}</select></div></label><label class="field">購入セット数<div class="quantity"><input name="sets" type="number" min="0.0001" step="any" value="${esc(record.sets || 1)}" required aria-label="購入セット数"><input name="setUnit" value="${esc(record.setUnit || "袋")}" aria-label="セット単位"></div></label>${field("全セットの合計価格 円", "price", record.price, "number", 'min="0" step="any" required')}${select(
      "価格の入力方式",
      "taxIncluded",
      [
        ["yes", "税込"],
        ["no", "税抜"],
      ],
      record.taxIncluded === false ? "no" : "yes",
    )}${select(
      "税率",
      "taxRate",
      [
        ["8", "8%"],
        ["10", "10%"],
        ["0", "0%"],
      ],
      record.taxRate ?? 8,
    )}${field("実際の税込合計で補正 円（任意）", "actualTotal", record.actualTotal, "number", 'min="0" step="any"')}${photoEditor(record)}<p class="notice wide" id="purchase-preview">内容量・数量・価格を入力すると合計を表示します。</p></div>${record.id ? button("この記録を削除", "delete-purchases", record.id, "danger") : ""}`,
    async (f) => {
      const p = purchaseForm(f, record);
      const product = find("products", p.productId);
      if (product && product.ingredientId !== p.ingredientId)
        throw Error("商品と食材の組み合わせを確認してください");
      p.photoIds = await photos(f, record.photoIds || product?.photoIds || []);
      if (shoppingId)
        await commit(
          D.confirmShopping(data, shoppingId, p),
          "仕入れ実績に登録しました",
        );
      else await upsert("purchases", p);
    },
  );
  $("#editor").addEventListener("input", purchasePreview);
  $("#editor [name=productId]").addEventListener("change", (e) => {
    const p = find("products", e.target.value);
    if (p) {
      for (const k of ["ingredientId", "content", "unit", "setUnit"])
        $("#editor").elements[k].value = p[k];
      purchasePreview();
    }
  });
  purchasePreview();
}
function purchaseForm(f, record = {}) {
  const p = {
    ...record,
    ingredientId: f.get("ingredientId"),
    productId: f.get("productId"),
    kind: f.get("kind") || "actual",
    date: f.get("date"),
    store: f.get("store"),
    content: D.number(f.get("content"), { positive: true }),
    unit: f.get("unit"),
    sets: D.number(f.get("sets"), { positive: true }),
    setUnit: f.get("setUnit"),
    price: D.number(f.get("price")),
    taxIncluded: f.get("taxIncluded") === "yes",
    taxRate: Number(f.get("taxRate")),
    actualTotal: D.number(f.get("actualTotal"), { optional: true }),
    sale: f.has("sale"),
  };
  D.purchaseTotals(p);
  return p;
}
function purchasePreview() {
  try {
    const p = purchaseForm(new FormData($("#editor"))),
      t = D.purchaseTotals(p);
    $("#purchase-preview").textContent =
      `合計 ${qty(t.quantity)}${p.unit} / 税込 ${yen(t.total)} / ${yen(t.unitPrice)}・${p.unit}あたり`;
  } catch {
    $("#purchase-preview").textContent =
      "内容量・数量・価格を入力すると合計を表示します。";
  }
}
function shoppingEditor(record = {}) {
  dialog(
    record.id ? "買い物メモを編集" : "買い物を追加",
    `<div class="fields">${field("買うもの", "name", record.name, "text", "required")}${select("商品（任意）", "productId", [["", "指定なし"], ...live("products").map((p) => [p.id, p.name])], record.productId)}${select("食材（任意）", "ingredientId", [["", "指定なし"], ...live("ingredients").map((i) => [i.id, i.name])], record.ingredientId)}${field("数量", "quantity", record.quantity || 1, "number", 'min="0.0001" step="any" required')}${field("単位", "unit", record.unit || "袋")}${field("店舗", "store", record.store)}${photoEditor(record)}</div>`,
    async (f) => {
      const p = find("products", f.get("productId"));
      await upsert("shopping", {
        ...record,
        name: f.get("name"),
        productId: p?.id || "",
        ingredientId: p?.ingredientId || f.get("ingredientId"),
        quantity: D.number(f.get("quantity"), { positive: true }),
        unit: f.get("unit"),
        store: f.get("store"),
        purchased: record.purchased || false,
        photoIds: await photos(f, record.photoIds || p?.photoIds || []),
      });
    },
  );
}
function materialRow(line = {}) {
  return `<div class="material-row"><div class="material-top"><select name="lineIngredient" aria-label="材料の食材" required>${opt(
    live("ingredients").map((i) => [i.id, i.name]),
    line.ingredientId,
  )}</select><input name="lineAmount" type="number" min="0" step="any" value="${esc(line.amount)}" placeholder="不明は空欄" aria-label="材料の分量"><select name="lineUnit" aria-label="材料の単位">${opt(data.taxonomy.units, line.unit || "g")}</select>${button("×", "material-remove", "", "icon-button")}</div><div class="inline-options">${check("原価から除外", "excludeCost", line.excludeCost)}${check("ご飯量と連動（おにぎり）", "independentRice", line.independentRice)}</div></div>`;
}
function stepEditorRow(text='', detail={}) {
  return `<fieldset class="step-editor-row" data-step-id="${esc(detail.id||D.id())}"><legend class="step-number">手順</legend><label class="field">説明<textarea name="stepText" rows="3" required>${esc(text)}</textarea></label><label class="field">この手順の写真（1枚・任意）<input type="file" name="stepPhoto" accept="image/jpeg,image/png,image/webp"></label>${detail.photoIds?.[0]?`<img class="step-photo" data-media="${esc(detail.photoIds[0])}" alt="この手順の写真">${check('この写真を外す','removeStepPhoto')}`:''}<div class="toolbar">${button('↑','step-up','','secondary')}${button('↓','step-down','','secondary')}${button('手順を削除','step-remove','','secondary')}</div></fieldset>`;
}
function numberSteps() {
  document.querySelectorAll('#recipe-steps .step-editor-row').forEach((row,index)=>{$('.step-number',row).textContent=`手順 ${index+1}`;});
}
function recipeEditor(record = {}, source = null) {
  if (!live("ingredients").length) {
    toast("材料を選べるよう、先に食材を1つ登録してください");
    return ingredientEditor();
  }
  dialog(
    record.id ? "レシピを編集" : "レシピを書く",
    `<div class="fields">${field("料理名", "title", record.title || source?.title, "text", 'required maxlength="150"')}${select("分類", "category", data.taxonomy.categories, record.category)}${field("基準の分量", "yieldAmount", record.yieldAmount || 3, "number", 'min="0.0001" step="any" required')}${select("基準の単位", "yieldUnit", ["人分", "g", "ml", "個"], record.yieldUnit || "個")}${field("調理時間（分・換算対象外）", "minutes", record.minutes, "number", 'min="0" step="any"')}${field("タグ（カンマ区切り）", "tags", (record.tags || []).join(","))}${check("おにぎりレシピ", "onigiri", record.onigiri)}${field("炊飯後のご飯 g（おにぎり基準）", "riceGrams", record.riceGrams || 600, "number", 'min="0.0001" step="any"')}<div class="wide"><h3>材料・分量</h3><p class="subtle">おにぎりの米・ラップは「原価から除外」にチェック。米の栄養は計算に含みます。</p><div id="materials">${(record.lines?.length ? record.lines : [{}]).map(materialRow).join("")}</div>${button("＋ 材料を追加", "material-add", "", "secondary")}</div><div class="wide"><h3>調理手順・手順写真</h3><p class="subtle">写真は各手順に1枚。並べ替えると写真も一緒に移動します。</p><div id="recipe-steps">${(record.steps?.length ? record.steps : [""]).map((text,index)=>stepEditorRow(text,record.stepDetails?.[index])).join("")}</div>${button("＋ 手順を追加", "step-add", "", "secondary")}</div>${area("覚書・工夫", "note", record.note)}${field("出典URL（任意）", "sourceUrl", record.sourceUrl || source?.url, "url")}${photoEditor(record)}</div>${record.id ? button("このレシピを削除", "delete-recipes", record.id, "danger") : ""}`,
    async (f, form) => {
      const lines = [...form.querySelectorAll(".material-row")].map((row) => ({
        ingredientId: $("[name=lineIngredient]", row).value,
        amount: D.number($("[name=lineAmount]", row).value, { optional: true }),
        unit: $("[name=lineUnit]", row).value,
        excludeCost: $("[name=excludeCost]", row).checked,
        independentRice: $("[name=independentRice]", row).checked,
      }));
      if (!lines.length) throw Error("材料を1つ以上追加してください");
      const stepRows=[...form.querySelectorAll('.step-editor-row')];
      const steps = stepRows.map(row=>$('[name=stepText]',row).value.trim());
      if (!steps.length) throw Error("調理手順を入力してください");
      if(steps.some(step=>!step)) throw Error('空の手順は説明を入力するか、削除してください');
      const stepDetails=[];
      for(const row of stepRows){
        const prior=record.stepDetails?.find(detail=>detail.id===row.dataset.stepId);
        const file=$('[name=stepPhoto]',row).files[0];
        const photoIds=file?await S.addFiles([file]):$('[name=removeStepPhoto]',row)?.checked?[]:prior?.photoIds||[];
        stepDetails.push({id:row.dataset.stepId,photoIds});
      }
      const recipe = {
        ...record,
        id: record.id || D.id(),
        title: f.get("title").trim(),
        category: f.get("category"),
        yieldAmount: D.number(f.get("yieldAmount"), { positive: true }),
        yieldUnit: f.get("yieldUnit"),
        minutes: D.number(f.get("minutes"), { optional: true }),
        tags: f
          .get("tags")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        onigiri: f.has("onigiri"),
        riceGrams: D.number(f.get("riceGrams"), { positive: true }),
        lines,
        steps,
        stepDetails,
        note: f.get("note"),
        sourceUrl: f.get("sourceUrl"),
        sourceId: source?.id || record.sourceId,
        photoIds: await photos(f, record.photoIds || []),
        updatedAt: new Date().toISOString(),
      };
      if (source) {
        const next = structuredClone(data);
        next.recipes.push(recipe);
        const s = next.sources.find((s) => s.id === source.id);
        s.recipeId = recipe.id;
        s.originalRecipe = structuredClone(recipe);
        s.reviewedAt = new Date().toISOString();
        await commit(next, "原典を保存してレシピを登録しました");
      } else await upsert("recipes", recipe);
    },
  );
  numberSteps();
}
async function recipePrint(recipe) {
  if (!recipe) throw Error("レシピが見つかりません");
  const snapshot = structuredClone(recipe), ingredients = structuredClone(data.ingredients);
  const citation = find("sources", recipe.sourceId)?.citation || "";
  dialog("PDF・印刷", '<p>料理帖を整えています…</p>', null);
  const form = $("#editor");
  const photo = snapshot.photoIds?.[0] ? await media(snapshot.photoIds[0]) : null;
  const stepPhotos = [];
  for (const detail of snapshot.stepDetails || []) stepPhotos.push(detail.photoIds?.[0] ? await media(detail.photoIds[0]) : null);
  if (!form.isConnected || !$("#dialog").open) return;
  form.innerHTML = `<p class="notice">保存済みの基準分量で、代表写真・材料・手順・覚書・出典を出力します。画面で変更した調理分量や仕入れ価格は含みません。</p><p>PDFを端末内で作成します。「PDFを保存・共有」で「ファイルに保存」や送信先を選んでください。iPhone・iPadの「印刷」は、開いた共有画面で「プリント」を選びます。共有非対応のブラウザではPDFをダウンロードできます。</p>${snapshot.photoIds?.length && !photo ? '<p class="notice warning">代表写真を取得できませんでした。写真なしで出力します。写真を含める場合は同期後に開き直してください。</p>' : ''}<button type="button" class="primary" id="recipe-print-button" disabled>写真と文字を準備中…</button><p class="error" role="alert"></p>${recipePaper(snapshot, ingredients, {photoUrl:photo?.url, citation, stepPhotoUrls:stepPhotos.map(photo=>photo?.url || '')})}`;
  const printButton = $("#recipe-print-button", form);
  const missing = (snapshot.stepDetails || []).filter((detail,index)=>detail.photoIds?.length && !stepPhotos[index]).length;
  if(missing) printButton.insertAdjacentHTML('beforebegin', `<p class="notice warning">手順写真${missing}枚を取得できませんでした。写真を含める場合は同期後に開き直してください。</p>`);
  const shareButton = document.createElement('button');
  shareButton.type='button';shareButton.className='primary';shareButton.disabled=true;shareButton.textContent='PDFを作成中…';
  printButton.before(shareButton);
  const downloadLink=document.createElement('a');downloadLink.textContent='PDFをダウンロード';downloadLink.hidden=true;printButton.after(downloadLink);
  const controller=new AbortController();let pdfUrl;
  $('#dialog').addEventListener('close',()=>{controller.abort();if(pdfUrl)URL.revokeObjectURL(pdfUrl);},{once:true});
  try {
    await Promise.all([document.fonts.ready, ...[...form.querySelectorAll('.recipe-paper img')].map(img => img.decode())]);
    const photoData = photo ? await new Promise((resolve, reject) => {
      const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(photo.blob);
    }) : '';
    const stepPhotoData = await Promise.all(stepPhotos.map(photo=>photo ? new Promise((resolve,reject)=>{
      const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(photo.blob);
    }) : ''));
    const pdfFile = await createRecipePdf(snapshot, ingredients, {photoBlob:photo?.blob,stepPhotoBlobs:stepPhotos.map(photo=>photo?.blob),citation,signal:controller.signal});
    if (!form.isConnected) return;
    if(controller.signal.aborted)return;
    pdfUrl=URL.createObjectURL(pdfFile);downloadLink.href=pdfUrl;downloadLink.download=pdfFile.name;downloadLink.hidden=false;
    const canShare = () => Boolean(navigator.share && navigator.canShare?.({files:[pdfFile]}));
    const share = purpose => {
      $('.error',form).textContent=purpose==='print'?'共有画面で「プリント」を選んでください。':'共有画面で「ファイルに保存」や送信先を選んでください。';
      // The PDF is already prepared: call the native sheet directly within the tap gesture.
      navigator.share({files:[pdfFile],title:snapshot.title}).catch(error=>{
        if(error.name==='AbortError')$('.error',form).textContent='共有をキャンセルしました。PDFはもう一度保存できます。';
        else $('.error',form).textContent='共有画面を開けませんでした。「PDFをダウンロード」から保存してください。';
      });
    };
    shareButton.disabled=false;shareButton.textContent='PDFを保存・共有';
    shareButton.addEventListener('click',()=>{if(canShare())share('save');else downloadLink.click();});
    printButton.disabled = false; printButton.textContent = "印刷";
    printButton.addEventListener("click", () => {
      if(canShare()){share('print');return;}
      const token = crypto.randomUUID(); let popup, timer;
      const cleanup = () => {clearTimeout(timer); window.removeEventListener('message', receive);};
      const receive = event => {
        if(event.source !== popup || event.origin !== location.origin || event.data?.token !== token) return;
        if(event.data.type === 'koshirae-print-ready') {
          const fields = ['title','category','yieldAmount','yieldUnit','minutes','onigiri','riceGrams','lines','steps','note','sourceUrl'];
          const output = Object.fromEntries(fields.map(key => [key,snapshot[key]]));
          popup.postMessage({type:'koshirae-print-data', token, recipe:output,
            ingredients:ingredients.filter(i=>snapshot.lines.some(line=>line.ingredientId===i.id)).map(i=>({id:i.id,name:i.name})),
            options:{photoUrl:photoData,stepPhotoUrls:stepPhotoData,citation}}, location.origin);
        } else if(event.data.type === 'koshirae-print-received') cleanup();
      };
      window.addEventListener('message', receive);
      popup = window.open('./print.html#'+token, '_blank');
      if(!popup) {cleanup(); $('.error', form).textContent='出力画面を開けませんでした。Safariのポップアップ制限を確認して、もう一度押してください。'; return;}
      $('.error', form).textContent='別画面を開きました。そちらの「PDF保存・印刷」を押してください。';
      timer=setTimeout(cleanup,45000);
    });
  } catch(error) {if(!controller.signal.aborted)$(".error", form).textContent = "PDFを作成できませんでした。"+(error.message||"写真の同期状態を確認して開き直してください");}
}
function recipeDetail(recipe) {
  const scale =
    (cookOptions.portions || recipe.yieldAmount) / recipe.yieldAmount;
  const lines = recipe.lines.map((l, i) => ({
    ...l,
    purchaseId: cookOptions.purchases?.[i] || null,
    manualPrice: cookOptions.manual?.[i] || null,
  }));
  const r = { ...recipe, lines };
  const options = {
    scale,
    riceGrams: cookOptions.riceGrams ?? recipe.riceGrams,
    asOf: cookOptions.asOf || D.today(),
    strategy: cookOptions.strategy || "latest",
  };
  const cost = D.recipeCost(data, r, options),
    nut = D.nutrition(data, r, options);
  return `<div class="${cooking ? "cooking" : ""}">${button("← 料理帖に戻る", "recipe-back", "", "secondary")}<div class="page-head"><div><p class="eyebrow">${esc(recipe.category)} ${recipe.originalId ? "· 自分用改良版" : ""}</p><h1>${esc(recipe.title)}</h1><p>${recipe.minutes ? esc(recipe.minutes) + "分 · " : ""}${esc(recipe.note || "")}</p></div><div>${button("PDF・印刷", "recipe-print", recipe.id, "secondary")}${button("編集", "recipe-edit", recipe.id, "secondary")}${button("複製して改良", "recipe-copy", recipe.id, "secondary")}</div></div>${recipe.photoIds?.length ? `<img class="detail-cover" data-media="${esc(recipe.photoIds[0])}" alt="${esc(recipe.title)}">` : ""}<div class="grid"><section class="panel"><h2>${cooking ? "調理する分量" : "分量と概算原価"}</h2><div class="fields">${field("分量 " + recipe.yieldUnit, "portions", cookOptions.portions || recipe.yieldAmount, "number", 'data-cook="portions" min="0.0001" step="any"')}${recipe.onigiri ? field("炊飯後のご飯 g（個数と独立）", "riceGrams", options.riceGrams, "number", 'data-cook="riceGrams" min="0.0001" step="any"') : ""}${field("調理日（この日までの価格を参照）", "asOf", options.asOf, "date", 'data-cook="asOf"')}${select(
    "原価の選び方",
    "strategy",
    [
      ["latest", "直近"],
      ["average", "平均（単純平均）"],
      ["cheapest", "最安"],
    ],
    options.strategy,
    'data-cook="strategy"',
  )}</div><div class="stats"><span class="stat">${yen(cost.subtotal)}</span><small>${cost.unknown ? `部分小計 · ${cost.unknown}品未算出` : "材料費合計"}</small></div><p class="subtle">1${esc(recipe.yieldUnit)}あたり ${yen(cost.subtotal / (cookOptions.portions || recipe.yieldAmount))} · 除外材料を含みません</p><div class="nutrition">${button(nut.unknown ? "栄養：未確認の材料あり" : `${qty(nut.totals.energy)} kcal · 詳細`, "nutrition", recipe.id, "secondary")}</div></section><section class="panel"><h2>材料・分量</h2>${cost.lines.map((line, i) => `<div class="row"><div class="row-main"><strong>${esc(line.name)}</strong>${button("◷", "price-history", String(i), "icon-button")}<small>${line.excluded ? "原価対象外" : line.prices.length ? line.prices.map((p) => `${esc(p.date)} ${kindLabel(p.kind)}`).join(" / ") : "価格・換算未確認"}</small></div><div class="money">${qty(line.amount)}${esc(line.unit)}<small>${line.excluded ? "―" : yen(line.cost)}</small></div></div>`).join("")}</section></div><section class="panel"><div class="panel-head"><h2>調理手順</h2>${button(cooking ? "通常表示に戻る" : "調理モード", "cooking", recipe.id, "primary")}</div><ol class="steps">${recipe.steps.map((s,i) => `<li><div class="step-content${recipe.stepDetails?.[i]?.photoIds?.[0]?' has-photo':''}">${recipe.stepDetails?.[i]?.photoIds?.[0]?`<img class="step-photo" data-media="${esc(recipe.stepDetails[i].photoIds[0])}" alt="手順${i+1}の写真">`:""}<span>${esc(s)}</span></div></li>`).join("")}</ol>${button("つくった記録を残す", "cook-save", recipe.id, "primary")}</section>${recipe.sourceId ? button("元資料と照合", "source-view", recipe.sourceId, "secondary") : ""}${safeLink(recipe.sourceUrl, "出典を開く")}</div>`;
}
function safeLink(url, label) {
  try {
    const parsed = new URL(url);
    if (!["https:", "http:"].includes(parsed.protocol)) return "";
    return `<a href="${esc(parsed.href)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  } catch {
    return "";
  }
}
function cookSave(recipe) {
  dialog(
    "つくった記録を残す",
    `<p class="notice">使用量・単価・購入日・計算値を固定保存します。後日価格が変わっても記録の原価は変わりません。</p><div class="fields">${select(
      "評価",
      "rating",
      [
        ["", "未評価"],
        [1, "★"],
        [2, "★★"],
        [3, "★★★"],
        [4, "★★★★"],
        [5, "★★★★★"],
      ],
    )}${area("感想・次回の覚書", "note")}${photoInput()}</div>`,
    async (f) => {
      const r = {
        ...recipe,
        lines: recipe.lines.map((l, i) => ({
          ...l,
          purchaseId: cookOptions.purchases?.[i] || null,
          manualPrice: cookOptions.manual?.[i] || null,
        })),
      };
      const record = D.snapshot(data, r, {
        ...cookOptions,
        asOf: cookOptions.asOf || D.today(),
        scale:
          (cookOptions.portions || recipe.yieldAmount) / recipe.yieldAmount,
        rating: Number(f.get("rating")) || null,
        note: f.get("note"),
        photoIds: await S.addFiles(f.getAll("photos").filter((x) => x.size)),
      });
      await upsert("cooks", record);
    },
  );
}
function priceHistory(index) {
  const r = find("recipes", activeRecipe),
    line = r.lines[index];
  const rows = D.priceCandidates(
    data,
    line.ingredientId,
    cookOptions.asOf || D.today(),
  );
  dialog(
    "使用する仕入れを選ぶ",
    `<p>${esc(name("ingredients", line.ingredientId))}</p>${button("自動選択に戻す", "price-select", index + ":", "secondary")}<div class="fields">${field("手動の単価（円/単位）", "manualUnitPrice", cookOptions.manual?.[index]?.unitPrice, "number", 'min="0" step="any"')}${select("単価の単位", "manualUnit", data.taxonomy.units, line.unit)}</div>${button("手動単価を使う", "manual-price", String(index), "secondary")}${rows.map((p) => `<div class="row"><div>${esc(p.date)} · ${esc(p.store)}<small>${kindLabel(p.kind)} · ${qty(D.purchaseTotals(p).quantity)}${esc(p.unit)} · ${yen(D.purchaseTotals(p).total)}</small></div>${button("この購入分", "price-select", index + ":" + p.id, "primary")}</div>`).join("") || empty("この調理日までの価格がありません。食材タブから価格を記録してください。")}`,
    null,
  );
}
function sourceEditor(type) {
  dialog(
    "元資料を保存",
    `<p class="notice">画面録画はMP4/MOV対応。大きい動画は端末内で音声を含め自動圧縮します（元動画1本250MB・3分まで）。圧縮には動画と同じくらい時間がかかります。画面を開いたままお待ちください。送信は圧縮後の添付合計6MBまでです。動画本体は料理帖に保管しません。通知など不要な情報が映り込んでいないか確認してください。</p><div class="notice">AI抽出はログインが必要です。選択した資料だけをGoogleへ送信します。無料枠ではサービス改善に利用される場合があります。解析は4点・合計6MB、本文30,000文字まで。結果は確認してから登録します。</div><div class="fields">${field("資料・料理の名前", "title", "", "text", "required")}${field("出典URL", "url", "", "url")}${field("雑誌・書籍名・ページ", "citation")}${area("原文・確認メモ", "text")}<label class="field wide">画像・PDF・画面録画（MP4/MOV）<input name="files" type="file" accept="image/jpeg,image/png,image/webp,application/pdf,video/mp4,video/quicktime,.mp4,.mov" multiple></label>${select(
      "取り込み方法",
      "importMode",
      [
        ["manual", "資料だけ保存"],
        ["ai", "AIで読み取って確認"],
      ],
      type === "動画ファイル" ? "ai" : "manual",
    )}${check("選択した資料をGoogleへ送信することに同意する", "aiConsent")}</div>`,
    async (f, form) => {
      const files = f.getAll("files").filter((x) => x.size);
      const source = {
        title: f.get("title"),
        type,
        url: f.get("url"),
        citation: f.get("citation"),
        text: f.get("text"),
        status: "review-required",
      };
      if (f.get("importMode") === "ai") {
        if (!f.has("aiConsent"))
          throw Error("Googleへの送信に同意してください");
        return runAI(source, files, form);
      }
      if (files.some((file) => AI.isVideo(AI.sourceFileType(file))))
        throw Error("動画は「AIで読み取って確認」を選んでください。動画本体の保管には対応していません");
      await upsert("sources", {
        title: f.get("title"),
        type,
        url: f.get("url"),
        citation: f.get("citation"),
        text: f.get("text"),
        mediaIds: await S.addFiles(
          f.getAll("files").filter((x) => x.size),
          true,
        ),
        status: "review-required",
      });
    },
  );
}
async function sourceView(source) {
  let previews = "";
  for (const mediaId of source.mediaIds || []) {
    const m = await media(mediaId);
    if (!m) continue;
    previews +=
      m.type === "application/pdf"
        ? `<p><a href="${esc(m.url)}" target="_blank" rel="noopener">PDFを別画面で開く</a></p>`
        : `<img class="source-preview" src="${esc(m.url)}" alt="${esc(m.name)}">`;
  }
  dialog(
    "元資料と照合",
    `<h3>${esc(source.title)}</h3><p>${esc(source.citation)}</p>${safeLink(source.url, "出典を開く")}<div class="preserve">${esc(source.text)}</div>${previews}<p class="notice">元資料の保存内容は保持し、改良したレシピと区別します。数字・単位・工程を原文と照合してください。</p>${source.videoSourceNames?.length ? `<p class="notice">元動画：${source.videoSourceNames.map(esc).join(" / ")}。動画本体は保管していません。再解析は「＋ 動画ファイル」から再添付してください。</p>` : ""}${source.originalRecipe ? `<details><summary>登録時の原典を表示</summary><div class="preserve">${esc(JSON.stringify(source.originalRecipe, null, 2))}</div></details>` : ""}${button(source.recipeId ? "別のレシピとして登録" : "内容を確認してレシピを書く", "source-recipe", source.id, "primary")}${source.videoSourceNames?.length ? "" : button("AIで読み取る", "source-ai", source.id, "secondary")}${button("資料を削除", "delete-sources", source.id, "danger")}`,
    null,
  );
}

function confirmAI(source) {
  dialog(
    "AIへの送信を確認",
    `<p>${esc(source.title)}</p><p class="notice">この資料の本文・URL・添付画像・PDFだけをGoogleへ送信します。無料枠ではサービス改善に利用される場合があります。最大4点・合計6MB。無料枠の上限では停止し、有料化しません。</p>${check("選択した資料の送信に同意する", "consent")}`,
    async (f, form) => {
      if (!f.has("consent")) throw Error("送信への同意が必要です");
      const files = [];
      for (const id of source.mediaIds || []) {
        const m = await media(id);
        if (!m)
          throw Error("元資料を読み込めません。同期状態を確認してください");
        files.push(new File([m.blob], m.name, { type: m.type }));
      }
      await runAI(source, files, form);
    },
    "AIで読み取る",
  );
}
async function runAI(source, files, form) {
  if (!Cloud.signedIn()) throw Error("管理からメールでログインしてください");
  const owner = Cloud.owner();
  const controller = new AbortController(), modal = $("#dialog");
  const cancel = () => controller.abort();
  modal.addEventListener("close", cancel, {once:true});
  let prepared;
  try {
    prepared = await prepareAttachments(files, {signal:controller.signal, host:form,
      onProgress:(index, percent) => {$(".error", form).textContent = `動画${index}を端末内で圧縮中… ${percent}%（画面を開いたままお待ちください）`;}});
  } finally {modal.removeEventListener("close", cancel);}
  if (!form.isConnected || !modal.open || controller.signal.aborted) return;
  if (Cloud.owner() !== owner) throw Error("アカウントが変わったため停止しました");
  const encoded = await Promise.all(
    prepared.map(
      (file) =>
        new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () =>
            resolve({
              name: file.name,
              type: AI.sourceFileType(file),
              data: reader.result.split(",")[1],
            });
          reader.onerror = () => reject(Error("資料を読み込めません"));
          reader.readAsDataURL(file);
        }),
    ),
  );
  const input = AI.validateAIInput({
    requestId: crypto.randomUUID(),
    environment: S.environmentName,
    consent: true,
    title: source.title,
    text: source.text,
    url: source.url,
    files: encoded,
  });
  if (!form.isConnected || !modal.open || Cloud.owner() !== owner) return;
  $(".error", form).textContent = "解析中です。最大90秒ほどお待ちください…";
  const result = await Cloud.extractRecipe(input);
  if (Cloud.owner() !== owner)
    throw Error("アカウントが変わったため停止しました");
  // Closing the form cancels presentation/saving, even if the remote request finishes.
  if (!form.isConnected || !$("#dialog").open) return;
  const draft = AI.validateExtraction(result.draft);
  if (prepared.some((file, i) => file !== files[i]))
    draft.warnings.unshift("端末内で圧縮した動画から読み取りました。小さい文字や一瞬だけ映る分量は、下の元動画と照合してください。");
  aiReview(
    source,
    files,
    draft,
    result.model,
    owner,
  );
}
function aiReview(source, files, draft, model, owner) {
  const reviewBase = structuredClone(data);
  let savedMediaIds;
  const row = (item, i) =>
    `<fieldset class="wide"><legend>材料 ${i + 1}</legend><p class="subtle">原表記：${esc(item.original)} / 根拠：${esc(item.evidence || "記載なし・要確認")}</p><div class="fields">${field("食材名", "aiName" + i, item.name, "text", 'required maxlength="100"')}${select("登録先", "aiMatch" + i, [["", "新しい食材として登録"], ...live("ingredients").map((v) => [v.id, v.name])], live("ingredients").find((v) => v.name === item.name)?.id || "")}${field("分量（不明・適量は空欄）", "aiAmount" + i, item.amount, "number", 'min="0" step="any"')}${field("単位", "aiUnit" + i, item.unit)}</div></fieldset>`;
  dialog(
    "AI抽出結果を確認",
    `<p class="notice">AIは誤読することがあります。人数・分量・単位・工程を原資料と照合してください。空欄の分量は未確認として保存します。価格・栄養値は生成しません。</p>${safeLink(source.url, "出典を開く")}${files.some(f => AI.isVideo(AI.sourceFileType(f))) ? '<p class="notice">動画は下で再生して照合できます。登録後も元動画は端末に残してください（料理帖に動画本体は保管しません）。</p>' : ""}<details><summary>元の本文・出典</summary><p>${esc(source.citation)}</p><div class="preserve">${esc(source.text)}</div></details><div id="ai-originals"></div>${draft.warnings.map((w) => `<p class="notice warning">${esc(w)}</p>`).join("")}<div class="fields">${field("料理名", "title", draft.title, "text", 'required maxlength="150"')}${select("分類", "category", data.taxonomy.categories)}${field("基準の分量（不明なら確認して入力）", "yieldAmount", draft.yieldAmount, "number", 'required min="0.0001" step="any"')}${field("基準の単位", "yieldUnit", draft.yieldUnit, "text", 'required maxlength="30"')}<p class="subtle">分量の根拠：${esc(draft.yieldEvidence || "記載なし")}</p>${field("調理時間（分）", "minutes", draft.minutes, "number", 'min="0" step="any"')}<p class="subtle">時間の根拠：${esc(draft.minutesEvidence || "記載なし")}</p>${draft.ingredients.map(row).join("")}${area("調理手順（1行1工程）", "steps", draft.steps.map((s) => s.text).join("\n"))}<details class="wide"><summary>工程の根拠</summary>${draft.steps.map((s) => `<p>${esc(s.evidence || "記載なし・要確認")}</p>`).join("")}</details>${area("覚書", "note")}${check("原資料と照合し、内容を確認しました", "reviewed")}</div>`,
    async (f) => {
      if (Cloud.owner() !== owner)
        throw Error("アカウントが変わったため停止しました");
      if (!f.has("reviewed")) throw Error("原資料との照合確認が必要です");
      if (source.id && find("sources", source.id)?.deletedAt)
        throw Error("元資料が削除されました");
      const next = structuredClone(reviewBase),
        now = new Date().toISOString();
      const title = f.get("title").trim(),
        yieldUnit = f.get("yieldUnit").trim();
      if (!title || !yieldUnit)
        throw Error("料理名と基準の単位を入力してください");
      const steps = f
        .get("steps")
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
      if (!steps.length) throw Error("手順を入力してください");
      const lines = draft.ingredients.map((item, i) => {
        const name = f.get("aiName" + i).trim();
        if (!name) throw Error("食材名を入力してください");
        let ingredientId = f.get("aiMatch" + i);
        if (
          ingredientId &&
          !next.ingredients.some((v) => v.id === ingredientId && !v.deletedAt)
        )
          throw Error("選択した食材が見つかりません");
        if (!ingredientId) {
          const existing = next.ingredients.find(
            (v) => v.name === name && !v.deletedAt,
          );
          ingredientId = existing?.id || D.id();
          if (!existing)
            next.ingredients.push({
              id: ingredientId,
              name,
              category: "その他",
              unit: f.get("aiUnit" + i).trim(),
              conversions: [],
              photoIds: [],
              updatedAt: now,
            });
        }
        return {
          ingredientId,
          amount: D.number(f.get("aiAmount" + i), { optional: true }),
          unit: f.get("aiUnit" + i).trim(),
          excludeCost: false,
          independentRice: false,
          original: item.original,
          evidence: item.evidence,
        };
      });
      const sourceId = source.id || D.id();
      const recipe = {
        id: D.id(),
        title,
        category: f.get("category"),
        yieldAmount: D.number(f.get("yieldAmount"), { positive: true }),
        yieldUnit,
        minutes: D.number(f.get("minutes"), { optional: true }),
        tags: [],
        onigiri: false,
        riceGrams: 600,
        lines,
        steps,
        note: f.get("note"),
        sourceUrl: source.url,
        sourceId,
        photoIds: [],
        updatedAt: now,
      };
      const mediaIds = source.id
        ? source.mediaIds
        : (savedMediaIds ??= await S.addFiles(files.filter((file) => !AI.isVideo(AI.sourceFileType(file))), true));
      const savedSource = {
        ...source,
        id: sourceId,
        mediaIds,
        videoSourceNames: source.videoSourceNames || files.filter((file) => AI.isVideo(AI.sourceFileType(file))).map((file) => file.name),
        aiDraft: draft,
        aiModel: model,
        recipeId: recipe.id,
        originalRecipe: structuredClone(recipe),
        reviewedAt: now,
        updatedAt: now,
        status: "reviewed",
      };
      const index = next.sources.findIndex((v) => v.id === sourceId);
      if (index < 0) next.sources.push(savedSource);
      else next.sources[index] = savedSource;
      next.recipes.push(recipe);
      await commit(next, "確認済みのレシピと元資料を登録しました", reviewBase);
    },
    "確認してレシピを登録",
  );
  // Object URLs stay private to this document and are released when the dialog closes.
  const urls = [];
  for (const file of files) {
    const url = URL.createObjectURL(file);
    urls.push(url);
    const element = document.createElement(
      file.type === "application/pdf" ? "a" : AI.isVideo(AI.sourceFileType(file)) ? "video" : "img",
    );
    if (file.type === "application/pdf") {
      element.href = url;
      element.target = "_blank";
      element.rel = "noopener";
      element.textContent = "元PDFを開く";
    } else {
      element.src = url;
      if (element.tagName === "VIDEO") { element.controls = true; element.playsInline = true; element.preload = "metadata"; }
      element.alt = file.name;
      element.className = "source-preview";
    }
    $("#ai-originals").append(element);
  }
  $("#dialog").addEventListener(
    "close",
    () => urls.forEach(URL.revokeObjectURL),
    { once: true },
  );
}
async function settingsEditor() {
  dialog(
    "表示設定",
    `<div class="fields">${select(
      "テーマ",
      "theme",
      [
        ["A", "A 暮らしの料理帖"],
        ["B", "B モダンキッチン"],
        ["C", "C クラシック"],
        ["D", "D ナチュラル"],
      ],
      settings.theme || "A",
    )}${select(
      "文字サイズ",
      "fontSize",
      [
        [14, "小"],
        [15, "やや小"],
        [16, "標準"],
        [18, "やや大"],
        [20, "大"],
      ],
      settings.fontSize || 16,
    )}${select("文字の種類", "font", ["ゴシック", "明朝"], settings.font || "ゴシック")}${field("パネル不透明度 0–100%", "opacity", settings.opacity ?? 100, "range", 'min="0" max="100"')}<label class="field">タブバー背景の不透明度 <output id="navigation-opacity-value">${esc(settings.navigationOpacity ?? 100)}%</output><input name="navigationOpacity" type="range" min="0" max="100" value="${esc(settings.navigationOpacity ?? 100)}"></label><p class="subtle">0%で透明、100%で不透明。iPadなどの横幅が広い画面では左側のナビゲーションに適用されます。文字・アイコンの濃さは変わりません。</p>${field("影 0–100%", "shadow", settings.shadow ?? 10, "range", 'min="0" max="100"')}${select(
      "背景の収め方",
      "backgroundFit",
      [
        ["contain", "写真全体を収める"],
        ["cover", "画面いっぱいに表示"],
      ],
      settings.backgroundFit || "contain",
    )}<div class="wide"><p class="subtle">写真をドラッグして表示範囲を選べます。下の位置・拡大スライダーでも調整できます。枠がこの端末の画面範囲です。全体表示では縦横比によって余白ができます。</p><div id="background-preview" class="background-preview" aria-label="背景写真の表示範囲"><img alt="背景の範囲プレビュー" hidden draggable="false"><span>背景写真を選んでください</span></div></div>${field("背景拡大 100–250%", "backgroundScale", settings.backgroundScale || 100, "range", 'min="100" max="250"')}${field("背景の横位置 0–100%", "backgroundX", settings.backgroundX ?? 50, "range", 'min="0" max="100"')}${field("背景の縦位置 0–100%", "backgroundY", settings.backgroundY ?? 50, "range", 'min="0" max="100"')}${photoInput("背景画像（1枚）")}${check("背景画像を外す", "removeBackground")}</div>`,
    async (f) => {
      const files = f.getAll("photos").filter((x) => x.size);
      if (files.length > 1) throw Error("背景は1枚を選んでください");
      const images = await S.addFiles(files);
      settings = {
        ...settings,
        theme: f.get("theme"),
        fontSize: Number(f.get("fontSize")),
        font: f.get("font"),
        opacity: Number(f.get("opacity")),
        navigationOpacity: Number(f.get("navigationOpacity")),
        shadow: Number(f.get("shadow")),
        backgroundFit: f.get("backgroundFit"),
        backgroundScale: Number(f.get("backgroundScale")),
        backgroundX: Number(f.get("backgroundX")),
        backgroundY: Number(f.get("backgroundY")),
        backgroundId: f.has("removeBackground")
          ? null
          : images[0] || settings.backgroundId,
      };
      saveSettings();
      await applySettings();
      close();
      render();
    },
  );
  await setupBackgroundEditor();
}
document.addEventListener("input", (event) => {
  if (event.target.name === "navigationOpacity") {
    const output = $("#navigation-opacity-value");
    if (output) output.textContent = event.target.value + "%";
  }
});
function saveSettings() {
  localStorage.setItem(S.namespace + "-settings", JSON.stringify(settings));
}
async function applySettings() {
  document.body.className = "theme-" + (settings.theme || "A");
  const style = document.documentElement.style;
  style.setProperty("--font-size", (settings.fontSize || 16) + "px");
  style.setProperty("--opacity", (settings.opacity ?? 100) / 100);
  style.setProperty(
    "--navigation-opacity",
    Math.min(100, Math.max(0, settings.navigationOpacity ?? 100)) / 100,
  );
  style.setProperty("--shadow", (settings.shadow ?? 10) / 250);
  style.setProperty(
    "--font-body",
    settings.font === "明朝"
      ? '"Hiragino Mincho ProN","Yu Mincho",serif'
      : '-apple-system,BlinkMacSystemFont,"Hiragino Kaku Gothic ProN",sans-serif',
  );
  await applyBackground();
}
function placeBackground(frame, img, values) {
  if (!img.naturalWidth || !frame.clientWidth || !frame.clientHeight) return;
  const w = frame.clientWidth,
    h = frame.clientHeight;
  const fit = values.backgroundFit === "cover" ? Math.max : Math.min;
  const zoom =
    Math.min(250, Math.max(100, Number(values.backgroundScale) || 100)) / 100;
  const ratio = fit(w / img.naturalWidth, h / img.naturalHeight) * zoom;
  const width = img.naturalWidth * ratio,
    height = img.naturalHeight * ratio;
  const x = Math.min(100, Math.max(0, Number(values.backgroundX ?? 50)));
  const y = Math.min(100, Math.max(0, Number(values.backgroundY ?? 50)));
  Object.assign(img.style, {
    width: width + "px",
    height: height + "px",
    left: ((w - width) * x) / 100 + "px",
    top: ((h - height) * y) / 100 + "px",
  });
}
async function applyBackground() {
  let frame = $("#app-background");
  if (!frame) {
    frame = document.createElement("div");
    frame.id = "app-background";
    frame.setAttribute("aria-hidden", "true");
    frame.innerHTML = '<img alt="" draggable="false">';
    document.body.prepend(frame);
    const observer = new ResizeObserver(() =>
      placeBackground(frame, $("img", frame), settings),
    );
    observer.observe(frame);
  }
  const img = $("img", frame);
  frame.hidden = true;
  if (!settings.backgroundId) {
    img.removeAttribute("src");
    return;
  }
  const m = await media(settings.backgroundId);
  if (!m) return;
  img.onload = () => placeBackground(frame, img, settings);
  img.src = m.url;
  frame.hidden = false;
  placeBackground(frame, img, settings);
}
async function setupBackgroundEditor() {
  const form = $("#editor"),
    frame = $("#background-preview"),
    img = $("img", frame);
  let temporaryUrl = null,
    dragging = null,
    selection = 0;
  const values = () => Object.fromEntries(new FormData(form));
  const paint = () => {
    frame.style.aspectRatio = innerWidth + " / " + innerHeight;
    frame.style.width = Math.min(400, innerWidth * 0.4) + "px";
    placeBackground(frame, img, values());
  };
  const show = (url) => {
    img.onload = paint;
    img.src = url;
    img.hidden = false;
    $("span", frame).hidden = true;
    paint();
  };
  const observer = new ResizeObserver(paint);
  observer.observe(frame);
  window.addEventListener("resize", paint);
  $("#dialog").addEventListener(
    "close",
    () => {
      observer.disconnect();
      window.removeEventListener("resize", paint);
      if (temporaryUrl) URL.revokeObjectURL(temporaryUrl);
    },
    { once: true },
  );
  form.addEventListener("input", (event) => {
    if (event.target.name.startsWith("background")) paint();
  });
  form.addEventListener("change", (event) => {
    if (event.target.name === "removeBackground")
      frame.style.opacity = event.target.checked ? "0.35" : "1";
    if (event.target.name !== "photos") return;
    selection++;
    const file = event.target.files[0];
    if (!file) return;
    if (temporaryUrl) URL.revokeObjectURL(temporaryUrl);
    temporaryUrl = URL.createObjectURL(file);
    for (const [key, value] of Object.entries({
      backgroundScale: 100,
      backgroundX: 50,
      backgroundY: 50,
    }))
      form.elements[key].value = value;
    form.elements.removeBackground.checked = false;
    frame.style.opacity = "1";
    show(temporaryUrl);
  });
  frame.addEventListener("pointerdown", (event) => {
    if (img.hidden) return;
    dragging = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      startX: Number(form.elements.backgroundX.value),
      startY: Number(form.elements.backgroundY.value),
      dx: frame.clientWidth - parseFloat(img.style.width),
      dy: frame.clientHeight - parseFloat(img.style.height),
    };
    frame.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  frame.addEventListener("pointermove", (event) => {
    if (!dragging || dragging.id !== event.pointerId) return;
    for (const [key, delta, extent, start] of [
      ["backgroundX", event.clientX - dragging.x, dragging.dx, dragging.startX],
      ["backgroundY", event.clientY - dragging.y, dragging.dy, dragging.startY],
    ])
      if (Math.abs(extent) > 1)
        form.elements[key].value = Math.min(
          100,
          Math.max(0, start + (delta / extent) * 100),
        );
    paint();
  });
  const end = () => {
    dragging = null;
  };
  frame.addEventListener("pointerup", end);
  frame.addEventListener("pointercancel", end);
  frame.addEventListener("lostpointercapture", end);
  paint();
  if (settings.backgroundId) {
    const m = await media(settings.backgroundId);
    if (m && !selection && form.isConnected) show(m.url);
  }
}

function homeSettings() {
  const labels = {
    favorites: "お気に入り",
    spending: "今月の仕入れ",
    recent: "最近の調理",
    prices: "価格メモ",
  };
  dialog(
    "ホームのパネル",
    `<p class="subtle">表示したい順に選び、非表示にしたいパネルを指定してください。</p><div class="fields">${[0, 1, 2, 3].map((n) => select(n + 1 + "番目", "panel" + n, Object.entries(labels), (settings.panels || Object.keys(labels))[n])).join("")}${Object.entries(
      labels,
    )
      .map(([k, v]) =>
        check(v + "を非表示", "hide-" + k, settings.hiddenPanels?.includes(k)),
      )
      .join("")}</div>`,
    async (f) => {
      const order = [0, 1, 2, 3].map((n) => f.get("panel" + n));
      if (new Set(order).size !== 4)
        throw Error("各パネルを1回ずつ選択してください");
      settings.panels = order;
      settings.hiddenPanels = Object.keys(labels).filter((k) =>
        f.has("hide-" + k),
      );
      saveSettings();
      close();
      render();
    },
  );
}
function taxonomyEditor() {
  dialog(
    "分類・タグ・単位",
    `<div class="fields">${area("レシピの分類（1行に1つ）", "categories", data.taxonomy.categories.join("\n"))}${area("食材の分類（1行に1つ）", "ingredientCategories", [...new Set(ingredientCategories())].join("\n"))}${area("タグ（1行に1つ）", "tags", data.taxonomy.tags.join("\n"))}${area("単位（1行に1つ）", "units", data.taxonomy.units.join("\n"))}</div><p class="subtle">単位名を追加しても換算は自動では設定されません。</p>`,
    async (f) => {
      const next = structuredClone(data);
      for (const k of ["categories", "ingredientCategories", "tags", "units"])
        next.taxonomy[k] = [
          ...new Set(
            f
              .get(k)
              .split("\n")
              .map((x) => x.trim())
              .filter(Boolean),
          ),
        ];
      if (!next.taxonomy.units.length || !next.taxonomy.categories.length)
        throw Error("分類と単位は1つ以上必要です");
      await commit(next);
    },
  );
}
function download(content, filename, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
async function backup() {
  for (const id of Cloud.referencedIds(data)) {
    if (!(await S.getMedia(id))) {
      if (!Cloud.signedIn())
        throw Error(
          "未取得の写真があります。ログインしてからバックアップしてください",
        );
      const m = await Cloud.downloadMedia(id);
      m.name = data.mediaManifest?.[id]?.name || id;
      await S.putMedia(m);
    }
  }
  download(
    await S.exportBackup(data),
    `koshirae-${D.today()}.json`,
    "application/json",
  );
  toast("写真を含むバックアップを出力しました");
}
function restoreDialog() {
  dialog(
    "バックアップから復元",
    `<p class="notice warning">現在の「こしらえ」のデータを置き換えます。まずバックアップを保存してください。表示設定・共有アカウント・たくわえは変更しません。</p>${button("現在のバックアップを保存", "backup", "", "secondary")}<label class="field">こしらえのJSONファイル<input name="backup" type="file" accept="application/json,.json" required></label>${check("置き換え対象を確認しました", "confirm")}`,
    async (f) => {
      if (!f.has("confirm")) throw Error("置き換え対象の確認が必要です");
      const file = f.get("backup");
      if (file.size > 150 * 1024 * 1024)
        throw Error("バックアップは150MB以下にしてください");
      const parsed = await S.parseBackup(await file.text());
      dialog(
        "復元内容の最終確認",
        `<p>レシピ ${parsed.data.recipes.length}件、仕入れ ${parsed.data.purchases.length}件、添付 ${parsed.media.length}点を復元します。</p>${check("現在の料理帖を置き換える", "final")}`,
        async (f) => {
          if (!f.has("final")) throw Error("最終確認をチェックしてください");
          await navigator.locks.request(S.namespace, async () => {
            await S.restore(parsed.data, parsed.media);
            mediaUrls.forEach((m) => URL.revokeObjectURL(m.url));
            mediaUrls.clear();
            data = parsed.data;
            localRevision = JSON.stringify(data);
          });
          await Cloud.markRestored();
          close();
          render();
          scheduleSync();
          toast("復元しました");
        },
        "置き換えて復元",
      );
    },
    "内容を確認する",
  );
}
function deleteRequest(key, id) {
  const row = find(key, id);
  if (!row) return;
  if (key === "shopping" && row.purchased && !row.purchaseId)
    throw Error("購入済み・仕入れ未登録の項目は削除できません");
  pendingDelete = { key, id };
  dialog(
    "削除内容を確認",
    `<p>「${esc(row.title || row.name || row.recipeTitle || "この記録")}」を削除します。過去の調理記録に保存済みの原価は変わりません。</p>${button("次へ：最終確認", "delete-final", "", "danger")}`,
    null,
  );
}
function deleteFinal() {
  const { key, id } = pendingDelete;
  dialog(
    "本当に削除しますか",
    `<p>一覧から削除され、同期後は他の端末にも反映されます。</p>${check("削除対象を確認しました", "confirm")}`,
    async (f) => {
      if (!f.has("confirm")) throw Error("確認をチェックしてください");
      const next = structuredClone(data);
      const row = next[key].find((r) => r.id === id);
      row.deletedAt = new Date().toISOString();
      row.updatedAt = row.deletedAt;
      if (key === "recipes") activeRecipe = null;
      await commit(next, "削除しました");
    },
    "削除する",
  );
}
function reset() {
  dialog(
    "こしらえの初期化",
    `<p class="notice warning">現在の環境の料理帖を空にします。同期した端末にも反映されます。共有認証ユーザーや他のアプリは対象外です。写真は誤削除防止のためクラウドに保持され、容量整理は別操作です。</p>${button("先にバックアップ", "backup", "", "secondary")}${check("こしらえだけが対象であることを確認しました", "confirm")}`,
    async (f) => {
      if (!f.has("confirm")) throw Error("確認してください");
      dialog(
        "初期化の最終確認",
        field(
          "確認のため「こしらえ」と入力",
          "confirm",
          "",
          "text",
          "required",
        ),
        async (f) => {
          if (f.get("confirm") !== "こしらえ")
            throw Error("こしらえ と入力してください");
          activeRecipe = null;
          await commit(D.emptyData(), "料理帖を初期化しました");
        },
        "こしらえを初期化",
      );
    },
    "最終確認へ",
  );
}
async function media(mediaId) {
  if (mediaUrls.has(mediaId)) return mediaUrls.get(mediaId);
  let value = await S.getMedia(mediaId);
  if (!value && Cloud.signedIn())
    try {
      value = await Cloud.downloadMedia(mediaId);
      await S.putMedia(value);
    } catch {
      return null;
    }
  if (!value) return null;
  const result = { ...value, url: URL.createObjectURL(value.blob) };
  mediaUrls.set(mediaId, result);
  return result;
}
async function hydrateMedia(root = document) {
  for (const img of root.querySelectorAll("[data-media]")) {
    const m = await media(img.dataset.media);
    if (m) img.src = m.url;
  }
  if ($("#media-size")) {
    const items = await S.allMedia();
    $("#media-size").textContent =
      `この端末の写真・資料：${items.length}点 / ${(items.reduce((s, m) => s + m.blob.size, 0) / 1048576).toFixed(1)} MB`;
  }
}
function login() {
  dialog(
    "メールOTPでログイン",
    `<p class="subtle">たくわえと同じ認証基盤を利用します。こしらえのデータとログイン状態は別に管理します。ログインするとアカウント専用の料理帖に切り替わります。端末内の未ログインデータは、バックアップしてからログイン後に復元できます。</p>${field("メールアドレス", "email", "", "email", 'required autocomplete="email"')}${check("この端末でログインを保持する", "remember")}`,
    async (f) => {
      const email = f.get("email"),
        remember = f.has("remember");
      await Cloud.sendOTP(email);
      dialog(
        "メールの確認コード",
        `<p>${esc(email)} に届いたコードを入力してください。</p>${field("確認コード", "code", "", "text", 'required inputmode="numeric" autocomplete="one-time-code"')}`,
        async (f) => {
          await Cloud.verifyOTP(email, f.get("code"), remember);
          await S.switchOwner(Cloud.owner());
          data = await S.load();
          localRevision = JSON.stringify(data);
          mediaUrls.forEach((m) => URL.revokeObjectURL(m.url));
          mediaUrls.clear();
          close();
          await synchronize();
          render();
        },
        "ログイン",
      );
    },
    "確認コードを送信",
  );
}
function scheduleSync() {
  clearTimeout(scheduleSync.timer);
  if (Cloud.signedIn())
    scheduleSync.timer = setTimeout(() => {
      if (!$("#dialog").open && navigator.onLine) synchronize();
    }, 1600);
}
async function synchronize() {
  if (syncing || !Cloud.signedIn()) return;
  if (!navigator.onLine) {
    syncMessage = "オフラインです。端末内の変更は接続後に同期します。";
    if ($("#sync-status")) $("#sync-status").textContent = syncMessage;
    return;
  }
  syncing = true;
  const sentRevision = localRevision;
  syncMessage = "同期中…";
  try {
    const result = await Cloud.synchronize(data, localRevision);
    if (result.conflict) {
      syncMessage =
        "別の端末の変更と競合しています。両方のデータを保存して確認してください。";
      showConflict(result);
      return;
    }
    if (result.persisted) {
      data = await S.load();
      localRevision = JSON.stringify(data);
    } else if (result.data) {
      await navigator.locks.request(S.namespace, async () => {
        const current = await S.load();
        if (JSON.stringify(current) !== sentRevision)
          throw Error("同期中に端末内データが変わりました。再同期してください");
        await S.save(result.data);
        data = result.data;
        localRevision = JSON.stringify(data);
      });
    }
    syncMessage = "同期済み · " + new Date().toLocaleTimeString("ja-JP");
    if (!$("#dialog").open) render();
  } catch (e) {
    syncMessage = "同期未完了：" + e.message;
  } finally {
    syncing = false;
    if ($("#sync-status")) $("#sync-status").textContent = syncMessage;
  }
}
function showConflict(result) {
  dialog(
    "別の端末との同期を確認",
    `<p class="notice warning">変更の自動上書きを止めました。現在の端末とクラウドの内容をバックアップしてから選んでください。</p><p>この端末：レシピ ${data.recipes.length}件 / 仕入れ ${data.purchases.length}件<br>クラウド：レシピ ${result.remote.payload.recipes.length}件 / 仕入れ ${result.remote.payload.purchases.length}件</p>${button("この端末をバックアップ", "backup", "", "secondary")}${button("クラウドのJSONを保存", "conflict-export", "", "secondary")}<div class="fields">${select(
      "採用する内容",
      "choice",
      [
        ["", "選択してください"],
        ["remote", "クラウドの内容を採用"],
        ["local", "この端末の内容を採用"],
      ],
    )}${check("バックアップと内容を確認した", "confirm")}</div>`,
    async (f) => {
      if (!f.has("confirm") || !f.get("choice"))
        throw Error("内容を確認し、採用する側を選んでください");
      if (f.get("choice") === "remote") {
        await Cloud.acceptRemote(result.remote);
        await S.save(result.remote.payload);
        data = result.remote.payload;
        localRevision = JSON.stringify(data);
      } else {
        const replaced = await Cloud.replaceRemote(result.remote, data);
        if (replaced.data) {
          await S.save(replaced.data);
          data = replaced.data;
          localRevision = JSON.stringify(data);
        }
      }
      close();
      syncMessage = "競合を解決しました";
      render();
    },
    "選んだ内容で同期",
  );
  showConflict.current = result;
}
document.addEventListener("click", async (event) => {
  const target = event.target.closest("[data-action]");
  if (!target) return;
  const a = target.dataset.action,
    id = target.dataset.id;
  try {
    if (a === "close") return close();
    if (a === "recipe-new") return recipeEditor();
    if (a === "ingredient-new") return ingredientEditor();
    if (a === "product-new") return productEditor();
    if (a === "purchase-new") return purchaseEditor();
    if (a === "shopping-new") return shoppingEditor();
    if (a === "recipe-edit") return recipeEditor(find("recipes", id));
    if (a === "ingredient-edit")
      return ingredientEditor(find("ingredients", id));
    if (a === "product-edit") return productEditor(find("products", id));
    if (a === "purchase-edit") return purchaseEditor(find("purchases", id));
    if (a === "shopping-edit") return shoppingEditor(find("shopping", id));
    if (a === "recipe-detail") {
      activeRecipe = id;
      cookOptions = {};
      cooking = false;
      location.hash = "recipes";
      render();
      return;
    }
    if (a === "recipe-back") {
      activeRecipe = null;
      cooking = false;
      render();
      return;
    }
    if (a === "recipe-tab") {
      activeRecipe = null;
      view.recipeTab = id;
      render();
      return;
    }
    if (a === "ingredient-tab") {
      view.ingredientTab = id;
      render();
      return;
    }
    if (a === "shopping-tab") {
      view.shoppingTab = id;
      render();
      return;
    }
    if (a === "grid") {
      view.grid = view.grid === "grid" ? "list" : "grid";
      settings.grid = view.grid;
      saveSettings();
      render();
      return;
    }
    if (a === "favorite") {
      const record = find("recipes", id);
      await upsert("recipes", { ...record, favorite: !record.favorite });
      return;
    }
    if (a === "recipe-copy") {
      const record = structuredClone(find("recipes", id));
      record.originalId = record.id;
      delete record.id;
      record.title += "（自分用）";
      return recipeEditor(record);
    }
    if (a === "conversion-add") {
      $("#extra-conversions").insertAdjacentHTML("beforeend", conversionRow());
      return;
    }
    if (a === "conversion-remove") {
      target.closest(".conversion-row").remove();
      return;
    }
    if (a === "material-add") {
      $("#materials").insertAdjacentHTML("beforeend", materialRow());
      return;
    }
    if (a === "material-remove") {
      target.closest(".material-row").remove();
      return;
    }
    if (a === "cooking") {
      cooking = !cooking;
      render();
      return;
    }
    if (a === "recipe-print") return recipePrint(find("recipes", id));
    if (a === "step-add") {$("#recipe-steps").insertAdjacentHTML("beforeend",stepEditorRow());numberSteps();return;}
    if (["step-up","step-down","step-remove"].includes(a)) {
      const row=target.closest(".step-editor-row");if(!row)return;
      if(a==="step-remove")row.remove();
      else if(a==="step-up"&&row.previousElementSibling)row.previousElementSibling.before(row);
      else if(a==="step-down"&&row.nextElementSibling)row.nextElementSibling.after(row);
      numberSteps();return;
    }
    if (a === "cook-save") return cookSave(find("recipes", id));
    if (a === "manual-price") {
      cookOptions.manual = {
        ...cookOptions.manual,
        [Number(id)]: {
          unitPrice: D.number($("#editor [name=manualUnitPrice]").value),
          unit: $("#editor [name=manualUnit]").value,
        },
      };
      close();
      render();
      return;
    }
    if (a === "price-history") return priceHistory(Number(id));
    if (a === "price-select") {
      const [index, purchaseId] = id.split(":");
      cookOptions.purchases = { ...cookOptions.purchases, [index]: purchaseId };
      cookOptions.manual = { ...cookOptions.manual, [index]: null };
      close();
      render();
      return;
    }
    if (a === "nutrition") {
      const r = find("recipes", id),
        n = D.nutrition(data, r, {
          scale: (cookOptions.portions || r.yieldAmount) / r.yieldAmount,
          riceGrams: cookOptions.riceGrams ?? r.riceGrams,
        });
      return dialog(
        "栄養の詳細",
        `<p class="notice">${n.unknown ? `${n.unknown}品の栄養が未確認です。以下は確認済み材料の部分合計です。` : "出典が登録された材料の合計です。"}</p>${Object.entries(
          {
            energy: "エネルギー kcal",
            protein: "たんぱく質 g",
            fat: "脂質 g",
            carbs: "炭水化物 g",
            salt: "食塩相当量 g",
          },
        )
          .map(
            ([k, label]) =>
              `<div class="row">${label}<span>${qty(n.totals[k])}</span></div>`,
          )
          .join("")}`,
        null,
      );
    }
    if (a === "cook-detail") {
      const c = find("cooks", id);
      return dialog(
        "調理の記録",
        `<h3>${esc(c.recipeTitle)}</h3><p>${esc(c.date)} · ${"★".repeat(c.rating || 0)}</p><div class="gallery">${(c.photoIds || []).map((id) => `<img data-media="${esc(id)}" alt="調理写真">`).join("")}</div><p class="preserve">${esc(c.note)}</p><p>保存時の原価：${yen(c.cost.subtotal)} ${c.cost.unknown ? "（部分小計）" : ""}</p>${c.cost.lines.map((l) => `<div class="row"><div>${esc(l.name)}<small>${qty(l.amount)}${esc(l.unit)} · ${(l.prices || []).map((p) => `${esc(p.date)} ${yen(p.unitPrice)}/${esc(p.unit)}`).join(" / ")}</small></div>${l.excluded ? "対象外" : yen(l.cost)}</div>`).join("")}${button("記録を削除", "delete-cooks", id, "danger")}`,
        null,
      );
    }
    if (a === "product-purchase") {
      const p = find("products", id);
      return purchaseEditor({ ...p, id: undefined, productId: p.id });
    }
    if (a === "repurchase") {
      const p = find("purchases", id);
      return purchaseEditor({
        ...p,
        id: undefined,
        date: D.today(),
        actualTotal: null,
      });
    }
    if (a === "shopping-register") {
      const s = find("shopping", id),
        p = find("products", s.productId) || {};
      return purchaseEditor(
        {
          ...p,
          id: undefined,
          ingredientId: s.ingredientId || p.ingredientId,
          productId: s.productId,
          sets: s.quantity,
          store: s.store,
          photoIds: s.photoIds,
        },
        id,
      );
    }
    if (a === "settings") return settingsEditor();
    if (a === "home-settings") return homeSettings();
    if (a === "taxonomy") return taxonomyEditor();
    if (a === "source-new") return sourceEditor(id);
    if (a === "source-ai") return confirmAI(find("sources", id));
    if (a === "source-view") return sourceView(find("sources", id));
    if (a === "source-recipe") return recipeEditor({}, find("sources", id));
    if (a === "backup") return await backup();
    if (a === "restore") return restoreDialog();
    if (a === "csv") {
      download(
        D.purchaseCSV(data.purchases),
        `koshirae-purchases-${D.today()}.csv`,
        "text/csv",
      );
      return;
    }
    if (a === "csv-import") return csvImport();
    if (a === "reset") return reset();
    if (a === "delete-final") return deleteFinal();
    if (a.startsWith("delete-")) return deleteRequest(a.slice(7), id);
    if (a === "login") return login();
    if (a === "sync") return await synchronize();
    if (a === "logout") {
      await Cloud.logout();
      await S.switchOwner(null);
      data = await S.load();
      localRevision = JSON.stringify(data);
      mediaUrls.forEach((m) => URL.revokeObjectURL(m.url));
      mediaUrls.clear();
      syncMessage =
        "ログアウトしました。端末内の未ログイン用料理帖を表示しています。";
      render();
      return;
    }
    if (a === "conflict-export") {
      download(
        JSON.stringify(showConflict.current.remote.payload, null, 2),
        "koshirae-cloud-conflict.json",
        "application/json",
      );
      return;
    }
  } catch (error) {
    toast(error.message);
  }
});
document.addEventListener("change", async (event) => {
  const e = event.target;
  try {
    if (e.dataset.filter) {
      view[e.dataset.filter] = e.value;
      render();
    }
    if (e.dataset.cook) {
      const key = e.dataset.cook;
      if (["portions", "riceGrams"].includes(key)) {
        if (!(Number(e.value) > 0)) {
          toast("0より大きい分量を入力してください");
          return;
        }
        cookOptions[key] = Number(e.value);
      } else cookOptions[key] = e.value;
      render();
    }
    if (e.dataset.shopping) {
      const s = find("shopping", e.dataset.shopping);
      await upsert("shopping", { ...s, purchased: e.checked });
    }
  } catch (error) {
    toast(error.message);
  }
});
window.addEventListener("hashchange", () => {
  view.query = "";
  render();
});
window.addEventListener("online", () => {
  render();
  scheduleSync();
});
window.addEventListener("offline", render);
document.addEventListener("visibilitychange", async () => {
  if (
    document.visibilityState === "visible" &&
    !$("#dialog").open &&
    !syncing
  ) {
    data = await S.load();
    localRevision = JSON.stringify(data);
    render();
    scheduleSync();
  }
});
await Cloud.resume().catch(() => {});
if (Cloud.signedIn()) {
  await S.switchOwner(Cloud.owner());
  data = await S.load();
  localRevision = JSON.stringify(data);
}
await applySettings();
render();
scheduleSync();
if ("serviceWorker" in navigator) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || $(".update-notice")) return;
    const notice = document.createElement("div");
    notice.className = "update-notice";
    notice.setAttribute("role", "status");
    notice.innerHTML =
      '新しい表示が使えます。<button type="button">更新する</button>';
    notice.querySelector("button").addEventListener("click", () => {
      if ($("#dialog").open) {
        alert("入力中の画面を保存するか閉じてから、更新してください。");
        return;
      }
      location.reload();
    });
    document.body.append(notice);
  });
  navigator.serviceWorker
    .register("./sw.js", { updateViaCache: "none" })
    .then((registration) => registration.update())
    .catch(() => {});
}
setInterval(() => {
  if (document.visibilityState === "visible" && !$("#dialog").open)
    scheduleSync();
}, 60000);

function csvImport() {
  dialog(
    "仕入れCSVを取り込む",
    `<p class="notice">こしらえから出力したCSVが対象です。同じ仕入れIDは重複登録しません。食材ID・商品IDはこの料理帖にあるものを指定してください。</p><label class="field">CSV<input type="file" name="csv" accept=".csv,text/csv" required></label>`,
    async (f) => {
      const file = f.get("csv");
      if (file.size > 5 * 1024 * 1024)
        throw Error("CSVは5MB以下にしてください");
      const result = D.importPurchaseCSV(await file.text(), data);
      dialog(
        "取り込み内容を確認",
        `<p>追加 ${result.purchases.length}件 / 既存IDのため除外 ${result.skipped}件</p><div>${result.purchases
          .slice(0, 20)
          .map(
            (p) =>
              `<div class="row">${esc(p.date)} ${esc(name("ingredients", p.ingredientId))}<span>${yen(D.purchaseTotals(p).total)} · ${kindLabel(p.kind)}</span></div>`,
          )
          .join("")}</div>${check("追加内容を確認しました", "confirm")}`,
        async (f) => {
          if (!f.has("confirm")) throw Error("内容を確認してください");
          await commit(
            { ...data, purchases: [...data.purchases, ...result.purchases] },
            "CSVを取り込みました",
          );
        },
        "取り込む",
      );
    },
    "内容を確認",
  );
}

function conversionRow(c = {}) {
  return `<div class="conversion-row material-row"><div class="fields">${field("換算前の単位", "extraFrom", c.from)}${field("換算後の単位", "extraTo", c.to)}${field("換算前1単位あたりの量", "extraFactor", c.factor, "number", 'min="0.0001" step="any" required')}${field("根拠・出典", "extraSource", c.source, "text", "required")}</div>${button("換算を外す", "conversion-remove", "", "secondary")}</div>`;
}
