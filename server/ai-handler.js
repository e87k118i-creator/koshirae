import {
  AI_MODEL,
  validateAIInput,
  geminiRequest,
  extractionFromResponse,
} from "../src/ai.js";
const ORIGIN = "https://e87k118i-creator.github.io";
export function createAIHandler({ env, fetcher = fetch }) {
  return async (req) => {
    const origin = req.headers.get("origin");
    const headers = {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": ORIGIN,
      Vary: "Origin",
      "Access-Control-Allow-Headers": "authorization,apikey,content-type",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    };
    const reply = (status, message, extra = {}) =>
      new Response(JSON.stringify({ message, ...extra }), { status, headers });
    if (origin && origin !== ORIGIN)
      return reply(403, "このサイトからは利用できません");
    if (req.method === "OPTIONS")
      return new Response(null, { status: 204, headers });
    if (!["GET", "POST"].includes(req.method))
      return reply(405, "対応していない操作です");
    const auth = req.headers.get("authorization");
    if (!auth?.startsWith("Bearer ")) return reply(401, "ログインしてください");
    const base = env("SUPABASE_URL"),
      service = env("SUPABASE_SERVICE_ROLE_KEY");
    if (!base || !service) return reply(503, "AIサーバーの準備中です");
    try {
      const verified = await fetcher(base + "/auth/v1/user", {
        headers: { apikey: service, Authorization: auth },
        signal: AbortSignal.timeout(10000),
      });
      if (!verified.ok) return reply(401, "再ログインしてください");
      const user = await verified.json();
      if (!user.id || user.is_anonymous)
        return reply(401, "メールでログインしてください");
      const enabled =
        env("KOSHIRAE_AI_ENABLED") === "true" &&
        !!env("KOSHIRAE_GEMINI_API_KEY");
      if (req.method === "GET")
        return reply(
          200,
          enabled ? "AI取り込みを利用できます" : "AI接続の設定待ちです",
          { enabled, model: AI_MODEL, dailyLimit: 20 },
        );
      if (!enabled)
        return reply(
          503,
          "AIの接続設定がまだ完了していません。資料は保存できます",
        );
      if (!req.headers.get("content-type")?.startsWith("application/json"))
        return reply(415, "JSON形式で送信してください");
      const reader = req.body?.getReader();
      if (!reader) return reply(400, "資料がありません");
      let bytes = 0;
      const chunks = [];
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.length;
        if (bytes > 9 * 1024 * 1024) {
          await reader.cancel();
          return reply(413, "資料の容量が大きすぎます");
        }
        chunks.push(value);
      }
      const raw = new Uint8Array(bytes);
      let at = 0;
      for (const chunk of chunks) {
        raw.set(chunk, at);
        at += chunk.length;
      }
      let input;
      try {
        input = validateAIInput(JSON.parse(new TextDecoder().decode(raw)));
      } catch (e) {
        return reply(400, e.message);
      }
      const hash = Array.from(
        new Uint8Array(
          await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(JSON.stringify(input)),
          ),
        ),
      )
        .map((v) => v.toString(16).padStart(2, "0"))
        .join("");
      const reservation = await fetcher(
        base + "/rest/v1/rpc/reserve_ai_request",
        {
          method: "POST",
          headers: {
            apikey: service,
            Authorization: "Bearer " + service,
            "Content-Type": "application/json",
            "Content-Profile": "koshirae",
            "Accept-Profile": "koshirae",
          },
          body: JSON.stringify({
            p_request_id: input.requestId,
            p_owner_id: user.id,
            p_environment: input.environment,
            p_input_hash: hash,
          }),
          signal: AbortSignal.timeout(10000),
        },
      );
      if (!reservation.ok)
        return reply(503, "利用回数を確認できません。解析は開始していません");
      const admission = await reservation.json();
      if (admission === "limited")
        return reply(
          429,
          "本日のアプリ利用上限です。翌日UTC 0時（日本時間9時）以降にお試しください",
        );
      if (admission !== "accepted")
        return reply(
          409,
          "この解析要求は受付済みです。自動で再送しません。結果を受信できなかった場合は資料からもう一度解析してください",
        );
      const result = await fetcher(
        "https://generativelanguage.googleapis.com/v1beta/interactions",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": env("KOSHIRAE_GEMINI_API_KEY"),
            "Api-Revision": "2026-05-20",
          },
          body: JSON.stringify(geminiRequest(input)),
          signal: AbortSignal.timeout(80000),
        },
      );
      if (!result.ok)
        return reply(
          result.status === 429 ? 429 : 502,
          result.status === 429
            ? "Geminiの無料枠の上限に達しました。有料化せず停止しました"
            : "AIサービスが解析を完了できませんでした。資料やURLを確認してください",
        );
      const response = await result.json();
      let draft;
      try {
        draft = extractionFromResponse(response);
      } catch (e) {
        return reply(422, e.message);
      }
      return reply(200, "原資料と照合してから保存してください", {
        draft,
        model: AI_MODEL,
        usage: response.usage || null,
      });
    } catch {
      return reply(
        502,
        "通信が完了しませんでした。自動再送はしていません。資料は端末に残っています",
      );
    }
  };
}
