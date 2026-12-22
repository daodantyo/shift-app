/** @jest-environment node */
// LINE の送信窓口(api/send-line.js)。データベースと LINE は、にせもの
import handler from "../api/send-line";

const SHOP = "shop1";
const token = (uid, exp = Date.now() / 1000 + 600) => `h.${Buffer.from(JSON.stringify({ user_id: uid, exp })).toString("base64url")}.s`;
const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
let db, sent;

beforeEach(() => {
  process.env.LINE_TOKEN = "T"; process.env.ADMIN_LINE_ID = "Uadmin"; delete process.env.FIREBASE_SERVICE_ACCOUNT;
  sent = []; db = { [`shops/${SHOP}/staffLock`]: true };
  global.fetch = jest.fn(async (url, opt) => {
    if (String(url).startsWith("https://api.line.me/")) { const b = JSON.parse(opt.body); sent.push({ to: b.to, text: b.messages[0].text }); return { status: 200, ok: true, text: async () => "" }; }
    const u = new URL(url), path = u.pathname.slice(1).replace(/\.json$/, ""), auth = u.searchParams.get("auth") || "";
    const open = /\/(staffLock|lineCast\/[^/]+|lottery\/[^/]+\/[^/]+)$/.test(path);
    const ok = open || (auth.endsWith(".s") && JSON.parse(Buffer.from(auth.split(".")[1], "base64url")).user_id === path.split("/")[1]);
    return { ok, status: ok ? 200 : 401, json: async () => db[path] ?? null };
  });
});
const call = async (body, auth) => {
  const res = { headers: {}, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, end() { return this; } };
  await handler({ method: "POST", headers: auth ? { authorization: `Bearer ${auth}` } : {}, body }, res);
  return res;
};

test("お店のログインがあれば、登録のあるキャストに送れる", async () => {
  db[`shops/${SHOP}/castLine`] = { 1: { lineUserId: "U1" } };
  const r = await call({ shopId: SHOP, messages: [{ to: "U1", text: "a" }, { to: "Uother", text: "b" }] }, token(SHOP));
  expect(r.body).toMatchObject({ ok: true, success: 1, fail: 1 });
  expect(sent).toEqual([{ to: "U1", text: "a" }]);
});
test("ログインがない・ほかのお店・期限切れ・お店の番号なし・こわれた証明は、断る", async () => {
  const m = { shopId: SHOP, messages: [{ to: "U1", text: "a" }] };
  for (const [b, t] of [[m, ""], [m, token("shop2")], [m, token(SHOP, 1)], [m, "zzz"], [m, "a.b.c"], [{ ...m, shopId: "" }, token(SHOP)], [{ shopId: SHOP, toAdmin: true, text: "いたずら" }, ""]]) expect((await call(b, t)).code).toBe(401);
  expect(sent).toEqual([]);
});
test("今日の予定(管理者に送る)は、お店のログインがあれば送れる", async () => {
  expect((await call({ shopId: SHOP, toAdmin: true, text: "予定" }, token(SHOP))).body.ok).toBe(true);
  expect(sent).toEqual([{ to: "Uadmin", text: "予定" }]);
});
describe("抽選の当選(ログインなし)", () => {
  const win = (o) => call({ shopId: SHOP, lotteryWin: { lineUserId: "U1", day: today, ...o }, text: "いたずら" });
  test("記録が当たりのときだけ、決まった文で届く", async () => {
    db[`shops/${SHOP}/lottery/U1/${today}`] = { result: "win", castName: "さくら\n\nhttps://x" }; db[`shops/${SHOP}/lineCast/U1`] = "1";
    expect((await win()).body.ok).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("Uadmin");
    expect(sent[0].text).toMatch(/当選しました/);
    expect(sent[0].text).not.toMatch(/いたずら|登録がない/);
  });
  test("LINE の登録がない人の当選は、その印をつけて届く", async () => {
    db[`shops/${SHOP}/lottery/guest_1/${today}`] = { result: "win", castName: "ゲスト" };
    await win({ lineUserId: "guest_1" });
    expect(sent[0].text).toMatch(/登録がない人/);
  });
  test("はずれ・記録なし・昔の日・おかしな形は、送らない", async () => {
    db[`shops/${SHOP}/lottery/U1/${today}`] = { result: "lose" }; db[`shops/${SHOP}/lottery/U1/2020-01-01`] = { result: "win" };
    for (const o of [{}, { lineUserId: "U9" }, { day: "2020-01-01" }, { day: "x" }, { lineUserId: "../castLine" }, { lineUserId: "" }]) expect((await win(o)).code).toBe(400);
    expect(sent).toEqual([]);
  });
});
