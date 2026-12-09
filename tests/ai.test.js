import test from "node:test";
import assert from "node:assert/strict";
import {
  validateAIInput,
  validateExtraction,
  geminiRequest,
  geminiContentRequest,
  extractionFromResponse,
  publicSourceUrl,
  sourceFileType,
} from "../src/ai.js";

test('screen recordings accept MP4/MOV and enforce the shared inline budget', () => {
  const bytes = Buffer.alloc(24); bytes.write('ftyp', 4);
  for (const type of ['video/mp4', 'video/quicktime']) {
    const file = {type, name:'recording.mov', data:bytes.toString('base64')};
    const valid = validateAIInput({...input, files:[file]});
    assert.equal(geminiContentRequest(valid).contents[0].parts.at(-1).inlineData.mimeType, type);
    assert.throws(() => validateAIInput({...input, files:[{...file, data:Buffer.alloc(24).toString('base64')}]}));
    const large = Buffer.alloc(6 * 1024 * 1024 + 1); large.write('ftyp', 4);
    assert.throws(() => validateAIInput({...input, files:[{...file, data:large.toString('base64')}]}));
  }
  assert.equal(sourceFileType({type:'', name:'Recording.MOV'}), 'video/quicktime');
  assert.equal(sourceFileType({type:'application/octet-stream', name:'Recording.mp4'}), 'video/mp4');
  assert.equal(sourceFileType({type:'text/html', name:'Recording.mp4'}), 'text/html');
});
import { createAIHandler as rawAIHandler } from "../server/ai-handler.js";
// Existing provider tests exclude accounting calls; quota lifecycle has dedicated tests.
function createAIHandler(options) {
  const original = options.fetcher;
  return rawAIHandler({...options, fetcher: (url, init) =>
    url.endsWith("/finish_ai_request") ? Promise.resolve(Response.json(true)) : original(url, init)});
}
const input = {
  requestId: "11111111-1111-4111-8111-111111111111",
  environment: "preview",
  consent: true,
  text: "ご飯100g。塩少々。混ぜる。",
  files: [],
};
const draft = {
  title: "塩ご飯",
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
  warnings: [],
};
test("unknown quantities remain unknown, unsafe URLs and oversized inputs rejected", () => {
  assert.equal(validateExtraction(draft).ingredients[1].amount, null);
  for (const url of [
    "http://example.com",
    "https://127.0.0.1",
    "https://localhost",
    "https://user:pass@example.com",
    "https://[::1]",
  ])
    assert.throws(() => publicSourceUrl(url));
  assert.throws(() => validateAIInput({ ...input, consent: false }));
  assert.throws(() => validateAIInput({ ...input, text: "a".repeat(30001) }));
  assert.throws(() => validateAIInput({ ...input, files: Array(5).fill({}) }));
  assert.throws(() => validateExtraction({ ingredients: [], steps: [] }));
  assert.equal(geminiRequest(validateAIInput(input)).store, false);
  assert.equal(
    geminiRequest(
      validateAIInput({ ...input, url: "https://youtu.be/abcdefghijk" }),
    ).input[1].type,
    "video",
  );
  assert.equal(
    extractionFromResponse({
      status: "completed",
      steps: [
        {
          type: "model_output",
          content: [{ type: "text", text: JSON.stringify(draft) }],
        },
      ],
    }).title,
    "塩ご飯",
  );
});
function setup({
  enabled = true,
  auth = true,
  admission = "accepted",
  provider = 200,
} = {}) {
  const calls = [];
  const env = (k) =>
    ({
      SUPABASE_URL: "https://db.invalid",
      SUPABASE_SERVICE_ROLE_KEY: "server-secret",
      KOSHIRAE_GEMINI_API_KEY: "gemini-secret",
      KOSHIRAE_AI_ENABLED: String(enabled),
    })[k];
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith("/user"))
      return Response.json(auth ? { id: "owner" } : {}, {
        status: auth ? 200 : 401,
      });
    if (url.includes("/rpc/")) return Response.json(admission);
    return Response.json(
      { status: "completed", output_text: JSON.stringify(draft) },
      { status: provider },
    );
  };
  return { calls, handler: createAIHandler({ env, fetcher }) };
}
const req = (body = input, headers = {}) =>
  new Request("https://db.invalid/functions/v1/koshirae-extract", {
    method: "POST",
    headers: {
      Authorization: "Bearer user-token",
      "Content-Type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
test("authenticated request uses server-only key and returns reviewed draft", async () => {
  const { handler, calls } = setup();
  const response = await handler(req());
  assert.equal(response.status, 200);
  const text = await response.text();
  assert.ok(!text.includes("secret"));
  assert.equal(JSON.parse(text).draft.ingredients[1].amount, null);
  assert.equal(calls.length, 3);
  assert.equal(calls[2].options.headers["x-goog-api-key"], "gemini-secret");
  assert.equal(JSON.parse(calls[1].options.body).p_owner_id, "owner");
});
test("authorization, disabled, duplicate and quota failures never call Gemini", async () => {
  for (const [opts, status] of [
    [{ auth: false }, 401],
    [{ enabled: false }, 503],
    [{ admission: "duplicate" }, 409],
    [{ admission: "limited" }, 429],
  ]) {
    const { handler, calls } = setup(opts);
    assert.equal((await handler(req())).status, status);
    assert.ok(!calls.some((c) => c.url.includes("googleapis")));
  }
  const { handler, calls } = setup();
  assert.equal(
    (await handler(req(input, { Origin: "https://evil.invalid" }))).status,
    403,
  );
  assert.equal(calls.length, 0);
  assert.equal((await handler(req({ ...input, consent: false }))).status, 400);
});
test("provider quota failure is surfaced without retry or paid fallback", async () => {
  const { handler, calls } = setup({ provider: 429 });
  assert.equal((await handler(req())).status, 429);
  assert.equal(calls.length, 3);
});

test("provider diagnostics never return raw errors, keys or source contents", async () => {
  const handler = createAIHandler({
    env: (key) =>
      ({
        SUPABASE_URL: "https://db.invalid",
        SUPABASE_SERVICE_ROLE_KEY: "server-secret",
        KOSHIRAE_GEMINI_API_KEY: "private-key",
        KOSHIRAE_AI_ENABLED: "true",
      })[key],
    fetcher: async (url) =>
      url.endsWith("/user")
        ? Response.json({ id: "owner" })
        : url.includes("/rpc/")
          ? Response.json("accepted")
          : Response.json(
              {
                error: {
                  message: "Invalid API key private-key; user source contents",
                },
              },
              { status: 400 },
            ),
  });
  const result = await handler(req());
  assert.equal(result.status, 502);
  const body = await result.text();
  assert.match(body, /KEY-400/);
  assert.ok(!body.includes("private-key"));
  assert.ok(!body.includes("user source contents"));
});

test("explicit 503 retries once, then succeeds without another admission", async () => {
  let providerCalls = 0,
    admissions = 0,
    pauses = 0;
  const handler = createAIHandler({
    env: (k) =>
      ({
        SUPABASE_URL: "https://db.invalid",
        SUPABASE_SERVICE_ROLE_KEY: "secret",
        KOSHIRAE_GEMINI_API_KEY: "secret",
        KOSHIRAE_AI_ENABLED: "true",
      })[k],
    pause: async () => {
      pauses++;
    },
    fetcher: async (url) => {
      if (url.endsWith("/user")) return Response.json({ id: "owner" });
      if (url.includes("/rpc/")) {
        admissions++;
        return Response.json("accepted");
      }
      providerCalls++;
      return providerCalls === 1
        ? Response.json({}, { status: 503 })
        : Response.json({
            status: "completed",
            output_text: JSON.stringify(draft),
          });
    },
  });
  assert.equal((await handler(req())).status, 200);
  assert.equal(providerCalls, 2);
  assert.equal(admissions, 1);
  assert.equal(pauses, 1);
});
test("persistent 503 stops after two calls and does not expose response text", async () => {
  let calls = 0;
  const handler = createAIHandler({
    env: (k) =>
      ({
        SUPABASE_URL: "https://db.invalid",
        SUPABASE_SERVICE_ROLE_KEY: "secret",
        KOSHIRAE_GEMINI_API_KEY: "secret",
        KOSHIRAE_AI_ENABLED: "true",
      })[k],
    pause: async () => {},
    fetcher: async (url) => {
      if (url.endsWith("/user")) return Response.json({ id: "owner" });
      if (url.includes("/rpc/")) return Response.json("accepted");
      calls++;
      return Response.json(
        { error: { message: "private-source" } },
        { status: 503 },
      );
    },
  });
  const response = await handler(req());
  assert.equal(response.status, 503);
  assert.equal(calls, 2);
  assert.ok(!(await response.text()).includes("private-source"));
});

test("stateless text and file request uses documented generateContent schema", () => {
  const body = geminiContentRequest(validateAIInput(input));
  assert.equal(body.contents[0].role, "user");
  assert.equal(body.generationConfig.responseMimeType, "application/json");
  assert.ok(!("store" in body));
  assert.equal(
    extractionFromResponse({
      candidates: [
        {
          finishReason: "STOP",
          content: { parts: [{ text: JSON.stringify(draft) }] },
        },
      ],
    }).title,
    draft.title,
  );
  assert.throws(() =>
    extractionFromResponse({
      candidates: [
        {
          finishReason: "MAX_TOKENS",
          content: { parts: [{ text: JSON.stringify(draft) }] },
        },
      ],
    }),
  );
});


test('released model is available in both isolated environments', async()=>{
 for(const environment of ['preview','production']) {
  const {handler,calls}=setup();
  assert.equal((await handler(req({...input,environment}))).status,200);
  assert.ok(calls[2].url.includes('gemini-3.5-flash-lite:'));
 }
});

test('both environments retrieve note text before generateContent', async()=>{
 for(const environment of ['preview','production']) {
 const calls=[];
 const handler=createAIHandler({env:k=>({SUPABASE_URL:'https://db.invalid',SUPABASE_SERVICE_ROLE_KEY:'secret',KOSHIRAE_GEMINI_API_KEY:'secret',KOSHIRAE_AI_ENABLED:'true'})[k],fetcher:async(url,options)=>{
 calls.push({url,options});
 if(url.endsWith('/user'))return Response.json({id:'owner'});
 if(url.includes('/rpc/'))return Response.json('accepted');
 if(url.startsWith('https://note.com/'))return new Response('<div id="note-body">'+'ご飯100gを塩と混ぜる。'.repeat(10)+'</div>',{headers:{'content-type':'text/html'}});
 return Response.json({status:'completed',output_text:JSON.stringify(draft)});
 }});
 const response=await handler(req({...input,text:'',environment,url:'https://note.com/cook/n/n123abc'}));
 assert.equal(response.status,200);
 assert.equal(calls.some(c=>c.url.startsWith('https://note.com/')),true);
 const last=calls.at(-1);
 assert.equal(last.url.includes('generateContent'),true);
 if(true) {assert.match(last.options.body,/ご飯100g/);assert.equal((await response.json()).sourceMethod,'note-public-html');}
 }
});
test('unavailable note with no excerpt stops before Gemini, not a recipe invented from URL',async()=>{
 let google=0;
 const handler=createAIHandler({env:k=>({SUPABASE_URL:'https://db.invalid',SUPABASE_SERVICE_ROLE_KEY:'secret',KOSHIRAE_GEMINI_API_KEY:'secret',KOSHIRAE_AI_ENABLED:'true'})[k],fetcher:async(url)=>{
 if(url.endsWith('/user'))return Response.json({id:'owner'});
 if(url.includes('/rpc/'))return Response.json('accepted');
 if(url.startsWith('https://note.com/'))throw Error('blocked');
 google++;return Response.json({});
 }});
 assert.equal((await handler(req({...input,text:'',url:'https://note.com/cook/n/n123abc'}))).status,422);
 assert.equal(google,0);
});
