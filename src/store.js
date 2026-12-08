import { emptyData, validateBackup } from "./domain.js";
const environment = location.pathname.includes("/preview/")
  ? "preview"
  : "production";
export const namespace = `koshirae-${environment}-v1`;
let connection;
let ownerId = "guest";
export async function switchOwner(owner) {
  if (connection) connection.close();
  connection = null;
  ownerId = owner || "guest";
}
export const environmentName = environment;
async function db() {
  if (connection) return connection;
  connection = await new Promise((resolve, reject) => {
    const request = indexedDB.open(namespace + "-" + ownerId, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("state");
      request.result.createObjectStore("media", { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return connection;
}
async function transaction(store, mode, callback) {
  const database = await db();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(store, mode);
    const request = callback(tx.objectStore(store));
    tx.oncomplete = () => resolve(request?.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || Error("保存できませんでした"));
  });
}
export const load = async () =>
  (await transaction("state", "readonly", (s) => s.get("data"))) || emptyData();
export const save = async (data) =>
  transaction("state", "readwrite", (s) => s.put(validateBackup(data), "data"));
export const putMedia = async (media) =>
  transaction("media", "readwrite", (s) => s.put(media));
export const getMedia = async (key) =>
  transaction("media", "readonly", (s) => s.get(key));
export const allMedia = async () =>
  transaction("media", "readonly", (s) => s.getAll());
export async function restore(data, media) {
  const clean = validateBackup(data);
  const database = await db();
  await new Promise((resolve, reject) => {
    const tx = database.transaction(["state", "media"], "readwrite");
    tx.objectStore("state").put(clean, "data");
    tx.objectStore("media").clear();
    for (const row of media) tx.objectStore("media").put(row);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
export async function compress(file) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
    throw Error("写真はJPEG・PNG・WebPに対応しています");
  if (file.size > 25 * 1024 * 1024)
    throw Error("写真は1枚25MB以下にしてください");
  const image = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob ? resolve(blob) : reject(Error("写真を圧縮できませんでした")),
      "image/jpeg",
      0.82,
    ),
  );
}
export async function addFiles(files, source = false) {
  const ids = [];
  for (const file of files) {
    if (file.size > 25 * 1024 * 1024)
      throw Error("ファイルは25MB以下にしてください");
    const blob =
      source && file.type === "application/pdf" ? file : await compress(file);
    const key = crypto.randomUUID();
    await putMedia({ id: key, name: file.name, blob, type: blob.type });
    ids.push(key);
  }
  return ids;
}
export async function exportBackup(data) {
  const media = await allMedia();
  const files = await Promise.all(
    media.map(async (m) => ({
      id: m.id,
      name: m.name,
      type: m.type,
      data: await new Promise((resolve) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.readAsDataURL(m.blob);
      }),
    })),
  );
  return JSON.stringify(
    {
      format: "koshirae-backup",
      version: 1,
      exportedAt: new Date().toISOString(),
      data,
      media: files,
    },
    null,
    2,
  );
}
export async function parseBackup(text) {
  const value = JSON.parse(text);
  if (
    value.format !== "koshirae-backup" ||
    value.version !== 1 ||
    !Array.isArray(value.media)
  )
    throw Error("こしらえのJSONバックアップを選択してください");
  const data = validateBackup(value.data);
  const ids = new Set();
  const media = await Promise.all(
    value.media.map(async (m) => {
      if (
        typeof m.id !== "string" ||
        ids.has(m.id) ||
        !/^data:(image\/(jpeg|png|webp)|application\/pdf);base64,/.test(m.data)
      )
        throw Error("添付ファイル形式が不正です");
      ids.add(m.id);
      const response = await fetch(m.data);
      const blob = await response.blob();
      if (blob.size > 25 * 1024 * 1024)
        throw Error("添付ファイルが大きすぎます");
      return { id: m.id, name: String(m.name), type: blob.type, blob };
    }),
  );
  return { data, media };
}

export const loadSync = async () =>
  (await transaction("state", "readonly", (s) => s.get("sync"))) || {};
export const saveSync = async (value) =>
  transaction("state", "readwrite", (s) => s.put(value, "sync"));
// Compare-and-set the local snapshot and sync watermark in one IndexedDB transaction.
export async function acceptSync(expected, data, metadata) {
  const database = await db();
  return new Promise((resolve, reject) => {
    const tx = database.transaction("state", "readwrite"),
      store = tx.objectStore("state");
    const request = store.get("data");
    request.onsuccess = () => {
      const current = request.result || emptyData();
      if (JSON.stringify(current) !== expected) {
        tx.abort();
        return;
      }
      store.put(validateBackup(data), "data");
      store.put(metadata, "sync");
    };
    tx.oncomplete = resolve;
    tx.onabort = () =>
      reject(Error("同期中にこの端末が更新されました。再同期してください"));
    tx.onerror = () => reject(tx.error);
  });
}

// UI saves also compare inside the transaction, so sync cannot race the check.
export async function saveIfUnchanged(expected, data) {
  const clean = validateBackup(data);
  const database = await db();
  return new Promise((resolve, reject) => {
    const tx = database.transaction('state','readwrite');
    const store = tx.objectStore('state');
    const request = store.get('data');
    request.onsuccess = () => {
      if (JSON.stringify(request.result || emptyData()) !== expected) {tx.abort();return;}
      store.put(clean,'data');
    };
    tx.oncomplete = () => resolve(clean);
    tx.onabort = () => reject(Error('保存中に別の画面が更新されました。入力は保持しています。もう一度保存してください'));
    tx.onerror = () => reject(tx.error);
  });
}
