import * as S from "./store.js";
import { validateBackup } from "./domain.js";
import { syncDecision, referencedMedia } from "./sync-core.js";
// Publishable client key only; authorization is enforced by RLS.
const BASE = "https://qajwwulbrvdtbukxpvvy.supabase.co";
const KEY = "sb_publishable_hl2EF-8a_przq9Cds6Sx5g_eKVFoA-2";
const authKey = S.namespace + "-auth";
const bucket = "koshirae-private";
let session = null,
  remember = false;
export const owner = () => session?.user?.id;
export const signedIn = () => !!session;
function persist(value) {
  session = { ...value, expiresAt: Date.now() + value.expires_in * 1000 };
  (remember ? localStorage : sessionStorage).setItem(
    authKey,
    JSON.stringify(session),
  );
}
async function request(
  path,
  {
    method = "GET",
    body,
    token,
    profile = false,
    raw = false,
    headers = {},
  } = {},
) {
  const response = await fetch(BASE + path, {
    method,
    cache: "no-store",
    signal: AbortSignal.timeout(30000),
    headers: {
      apikey: KEY,
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(profile
        ? { "Accept-Profile": "koshirae", "Content-Profile": "koshirae" }
        : {}),
      ...(body && !raw ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    ...(body ? { body: raw ? body : JSON.stringify(body) } : {}),
  });
  if (!response.ok) {
    const error = new Error(
      response.status === 429
        ? "利用回数の上限です。しばらく待ってください"
        : `通信に失敗しました (${response.status})`,
    );
    error.status = response.status;
    const detail = await response.json().catch(() => ({}));
    error.code = detail.code;
    error.storageCode = detail.error;
    if (path.startsWith("/auth/v1/")) {
      const messages = {
        otp_disabled: "このメールアドレスでの新規登録が許可されていません。管理者にお知らせください",
        signup_disabled: "現在、新規登録を停止しています。管理者にお知らせください",
        email_address_not_authorized: "このメールアドレスへの認証メール送信が許可されていません。管理者側のメール送信設定が必要です",
        email_address_invalid: "メールアドレスの形式を確認してください",
        over_email_send_rate_limit: "認証メールの送信上限に達しました。時間を置いてお試しください",
        otp_expired: "確認コードが期限切れ、または一致しません。最新のメールのコードを確認してください",
      };
      if (messages[detail.code]) error.message = messages[detail.code];
    }
    if (detail.code === "40001")
      error.message = "別の端末の変更と競合しています";
    throw error;
  }
  if (raw) return response;
  return response.status === 204 ? null : response.json();
}
export async function sendOTP(email) {
  await request("/auth/v1/otp", {
    method: "POST",
    body: { email: email.trim(), create_user: true },
  });
}
export async function verifyOTP(email, code, keep) {
  if (!/^\d{6,8}$/.test(code))
    throw Error("メールに届いた6〜8桁のコードを入力してください");
  const value = await request("/auth/v1/verify", {
    method: "POST",
    body: { email, token: code, type: "email" },
  });
  const user = await request("/auth/v1/user", { token: value.access_token });
  remember = keep;
  localStorage.removeItem(authKey);
  sessionStorage.removeItem(authKey);
  persist({ ...value, user });
}
async function accessToken() {
  return navigator.locks.request(authKey, async () => {
    const stored = (remember ? localStorage : sessionStorage).getItem(authKey);
    if (!stored || !session) throw Error("再ログインしてください");
    const current = JSON.parse(stored);
    if (current.user.id !== session.user.id)
      throw Error("アカウントが変わりました。再ログインしてください");
    session = current;
    if (session.expiresAt < Date.now() + 60000) {
      const value = await request("/auth/v1/token?grant_type=refresh_token", {
        method: "POST",
        body: { refresh_token: session.refresh_token },
      });
      const user = await request("/auth/v1/user", {
        token: value.access_token,
      });
      if (user.id !== session.user.id)
        throw Error("認証ユーザーが一致しません");
      persist({ ...value, user });
    }
    return session.access_token;
  });
}
export async function resume() {
  const value =
    localStorage.getItem(authKey) || sessionStorage.getItem(authKey);
  if (!value) return;
  remember = !!localStorage.getItem(authKey);
  session = JSON.parse(value);
  if (!session?.user?.id || !session.access_token || !session.refresh_token) {
    session = null;
    throw Error("保存されたログイン情報を確認できません");
  }
  // Local cached reading remains available offline; server requests still require a valid JWT.
  if (!navigator.onLine) return;
  try {
    const user = await request("/auth/v1/user", { token: await accessToken() });
    if (user.id !== owner()) throw Error("ユーザー不一致");
  } catch (e) {
    if (e.status === 401 || e.status === 403) session = null;
    throw e;
  }
}
export async function logout() {
  await request("/auth/v1/logout?scope=local", {
    method: "POST",
    token: await accessToken(),
    raw: true,
  });
  localStorage.removeItem(authKey);
  sessionStorage.removeItem(authKey);
  session = null;
}
async function readRemote(base) {
  // Poll only the small revision watermark; fetch the document only when it changes.
  if (base?.revision) {
    const heads = await request(
      `/rest/v1/workspaces?environment=eq.${S.environmentName}&select=revision,mutation_id&limit=2`,
      { token: await accessToken(), profile: true },
    );
    if (heads.length > 1) throw Error("同期データが不正です");
    if (!heads.length) return null;
    if (heads[0].revision === base.revision)
      return { ...heads[0], payload: base.payload };
  }
  const rows = await request(
    `/rest/v1/workspaces?environment=eq.${S.environmentName}&select=revision,mutation_id,payload&limit=2`,
    { token: await accessToken(), profile: true },
  );
  if (rows.length > 1) throw Error("同期データが不正です");
  const row = rows[0];
  if (row) validateBackup(row.payload);
  return row || null;
}
async function writeRemote(payload, revision, mutationId) {
  return request("/rest/v1/rpc/save_workspace", {
    method: "POST",
    token: await accessToken(),
    profile: true,
    body: {
      p_environment: S.environmentName,
      p_revision: revision,
      p_mutation_id: mutationId,
      p_payload: payload,
    },
  });
}
async function uploadMedia(data, meta) {
  const manifest = { ...(data.mediaManifest || {}) };
  meta.uploaded = meta.uploaded || [];
  for (const id of referencedMedia(data)) {
    if (!/^[a-f0-9-]{36}$/i.test(id)) throw Error("写真IDが不正です");
    const m = await S.getMedia(id);
    if (!m) {
      if (!manifest[id])
        throw Error(
          "写真が端末にもクラウドにも見つかりません。復元元を確認してください",
        );
      continue;
    }
    manifest[id] = { name: m.name, type: m.type };
    if (meta.uploaded.includes(id)) continue;
    try {
      await request(
        `/storage/v1/object/${bucket}/${owner()}/${S.environmentName}/${id}`,
        {
          method: "POST",
          token: await accessToken(),
          raw: true,
          body: m.blob,
          headers: { "Content-Type": m.type, "x-upsert": "false" },
        },
      );
    } catch (e) {
      if (e.status !== 409 && e.storageCode !== "Duplicate") throw e;
      const remote = await downloadMedia(id);
      const digest = async (blob) =>
        Array.from(
          new Uint8Array(
            await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()),
          ),
        ).join(",");
      if ((await digest(remote.blob)) !== (await digest(m.blob)))
        throw Error("同じ写真IDで内容が異なります。上書きを停止しました");
    }
    meta.uploaded.push(id);
    await S.saveSync(meta);
  }
  return { ...data, mediaManifest: manifest };
}
export async function downloadMedia(id) {
  if (!/^[a-f0-9-]{36}$/i.test(id)) throw Error("写真IDが不正です");
  const response = await request(
    `/storage/v1/object/authenticated/${bucket}/${owner()}/${S.environmentName}/${id}`,
    { token: await accessToken(), raw: true },
  );
  const blob = await response.blob();
  return { id, blob, type: blob.type, name: id };
}
export async function synchronize(local) {
  return navigator.locks.request(S.namespace + "-sync", async () => {
    let meta = await S.loadSync();
    let remote = await readRemote(meta.base);
    // A persisted request is replayed with exactly the same mutation ID after a lost response.
    if (meta.pending) {
      try {
        const result = await writeRemote(
          meta.pending.payload,
          meta.pending.revision,
          meta.pending.id,
        );
        meta = {
          ...meta,
          base: { revision: result.revision, payload: meta.pending.payload },
          pending: null,
        };
        await S.saveSync(meta);
        remote = await readRemote(meta.base);
      } catch (e) {
        if (e.code !== "40001") throw e;
        meta.pending = null;
        await S.saveSync(meta);
        return { conflict: true, remote };
      }
    }
    const decision = syncDecision(local, meta.base, remote);
    if (decision === "conflict") return { conflict: true, remote };
    if (decision === "pull" || decision === "equal") {
      if (remote) {
        meta.base = { revision: remote.revision, payload: remote.payload };
        await S.acceptSync(JSON.stringify(local), remote.payload, meta);
        return { data: remote.payload, persisted: true };
      }
      return {};
    }
    const payload = await uploadMedia(local, meta);
    meta.pending = {
      id: crypto.randomUUID(),
      revision: remote?.revision || 0,
      payload,
    };
    await S.saveSync(meta);
    try {
      const result = await writeRemote(
        payload,
        meta.pending.revision,
        meta.pending.id,
      );
      meta.base = { revision: result.revision, payload };
      meta.pending = null;
      await S.saveSync(meta);
      return { data: payload };
    } catch (e) {
      if (e.code === "40001") {
        remote = await readRemote();
        meta.pending = null;
        await S.saveSync(meta);
        return { conflict: true, remote };
      }
      throw e;
    }
  });
}
export async function acceptRemote(remote) {
  const meta = await S.loadSync();
  await S.saveSync({
    ...meta,
    pending: null,
    base: { revision: remote.revision, payload: remote.payload },
  });
}
export async function replaceRemote(remote, local) {
  const meta = await S.loadSync();
  await S.saveSync({
    ...meta,
    pending: null,
    base: { revision: remote.revision, payload: remote.payload },
  });
  const result = await synchronize(local);
  if (result.conflict)
    throw Error(
      "確認中にクラウドが再更新されました。もう一度内容を確認してください",
    );
  return result;
}
export async function markRestored() {
  const meta = await S.loadSync();
  await S.saveSync({ ...meta, uploaded: [], pending: null });
}

export const referencedIds = referencedMedia;

export async function extractRecipe(input) {
  const response = await fetch(BASE + "/functions/v1/koshirae-extract", {
    method: "POST",
    cache: "no-store",
    signal: AbortSignal.timeout(100000),
    headers: {
      apikey: KEY,
      Authorization: "Bearer " + (await accessToken()),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(input),
  });
  const result = await response.json();
  if (!response.ok)
    throw Error(result.message || "AIの応答を受信できませんでした");
  return result;
}
