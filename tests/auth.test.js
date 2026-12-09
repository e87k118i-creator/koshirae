import test from "node:test";
import assert from "node:assert/strict";
globalThis.location = {pathname:"/koshirae/"};
const {sendOTP} = await import("../src/sync.js");
test("OTP accepts new and existing users using the same verified-email flow", async () => {
 const original = globalThis.fetch;
 try {
  let request;
  globalThis.fetch = async (url, init) => { request={url,body:JSON.parse(init.body)}; return Response.json({}); };
  await sendOTP(" cook@example.com ");
  assert.ok(request.url.endsWith("/auth/v1/otp"));
  assert.deepEqual(request.body,{email:"cook@example.com",create_user:true});
 } finally {globalThis.fetch=original;}
});
test("auth failures explain registration and delivery restrictions without leaking provider details", async () => {
 const original=globalThis.fetch;
 try {
  for (const [code,expected] of [["otp_disabled",/新規登録/],["email_address_not_authorized",/メール送信設定/],["over_email_send_rate_limit",/送信上限/]]) {
   globalThis.fetch=async()=>Response.json({code,msg:"private provider diagnostic"},{status:422});
   await assert.rejects(sendOTP("cook@example.com"),error=>error.code===code && expected.test(error.message) && !error.message.includes("private"));
  }
 } finally {globalThis.fetch=original;}
});
