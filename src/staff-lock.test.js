import {
  castWithPw, castWithoutProof, castWithoutPw, healUpdates, keyToPw, lineCastMap, lockConfirmText, lockUpdates,
  outsideView, PW_MAX, pwOf, pwToKey, unlockUpdates,
} from "./staff-lock";
import { castRemovalPlan } from "./cast-remove";

const cast = [{ id: 1, name: "さくら", rank: "幹部", password: "abc123" }, { id: 2, name: "れな", rank: "キャスト" }, { id: 1700000000000, name: "みう", rank: "", password: " a.b/c$# " }];
const castLine = { 1: { castId: "1", lineUserId: "U1", lineName: "x" }, 2: { castId: "2", lineUserId: "U2", pw: "zz" } };

describe("パスワードを、場所の名前に使える形に直す", () => {
  test("元に戻せる・使えない文字が残らない", () => {
    for (const pw of ["abc123", "a.b", "a/b[c]#$", "さくら", "_41_", "a_b", "🌸x", "A-Z"]) {
      expect(pwToKey(pw)).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(keyToPw(pwToKey(pw))).toBe(pw);
    }
  });
  test("ちがうパスワードが、同じ形にならない", () => {
    const all = ["a_b", "a_5f_b", "a.b", "a_2e_b", "ab"].map(pwToKey);
    expect(new Set(all).size).toBe(all.length);
  });
  test("前後の空白は取る・空は空・長すぎるものは切る", () => {
    expect(pwToKey(" abc ")).toBe("abc");
    for (const v of ["", "  ", null, undefined]) expect(pwToKey(v)).toBe("");
    expect(pwToKey("x".repeat(99))).toHaveLength(PW_MAX);
  });
});

describe("かける・はずす", () => {
  test("かける: 名簿からパスワードが消えて、お店だけの場所に入る", () => {
    const u = lockUpdates({ cast, castPw: {}, castLine });
    expect(JSON.stringify(u["data/cast"])).not.toMatch(/password|abc123/);
    expect(u["data/cast"].map((c) => c.name)).toEqual(["さくら", "れな", "みう"]);
    expect(u["castPw/1"]).toBe("abc123");
    expect(keyToPw(u["castPw/1700000000000"])).toBe("a.b/c$#");
    expect("castPw/2" in u).toBe(false);
    expect(u.lineCast).toEqual({ U1: "1", U2: "2" });
    expect(u.staffLock).toBe(true);
  });
  test("はずす: かける前と同じ名簿に戻る・LINE の一覧にパスワードを残さない", () => {
    const u = lockUpdates({ cast, castPw: {}, castLine });
    const pw = { 1: u["castPw/1"], 1700000000000: u["castPw/1700000000000"] };
    const back = unlockUpdates({ cast: u["data/cast"], castPw: pw, castLine });
    expect(back["data/cast"]).toEqual(cast.map((c) => (c.password ? { ...c, password: c.password.trim() } : c)));
    expect(back).toMatchObject({ castPw: null, lineCast: null, staffLock: null, "castLine/2/pw": null });
    expect("castLine/1/pw" in back).toBe(false);
  });
  test("データベースが配列で返しても、読める", () => {
    expect(pwOf([null, "abc", null], 1)).toBe("abc");
    expect(pwOf([null, "abc"], 2)).toBe("");
    expect(pwOf(null, 1)).toBe("");
    expect(lineCastMap([null, { castId: 1, lineUserId: "U1" }])).toEqual({ U1: "1" });
  });
  test("同じ LINE の ID が2人にあるときは、先の人", () => {
    expect(lineCastMap({ 1: { castId: 1, lineUserId: "U" }, 2: { castId: 2, lineUserId: "U" } })).toEqual({ U: "1" });
  });
  test("パスワードがない人の名前・確認の文", () => {
    expect(castWithoutProof(castWithoutPw(cast), { 1: "abc123" })).toEqual(["れな", "みう"]);
    expect(lockConfirmText(["れな"])).toMatch(/パスワードがまだない人が、1人[\s\S]*・れな/);
    expect(lockConfirmText([])).toMatch(/全員/);
  });
  test("LINE を使うお店: LINE の登録がある人は、パスワードがなくても出せる", () => {
    const noPw = castWithoutPw(cast);
    expect(castWithoutProof(noPw, {}, castLine)).toEqual(["みう"]);
    expect(castWithoutProof(noPw, { 1700000000000: "k" }, castLine)).toEqual([]);
    expect(castWithoutProof(noPw, {}, { 1: { lineUserId: "" }, 2: null })).toEqual(["さくら", "れな", "みう"]);
    expect(lockConfirmText(["みう"], true)).toMatch(/LINE の登録もパスワードもない人が、1人[\s\S]*・みう[\s\S]*最初の1回/);
    expect(lockConfirmText([], true)).toMatch(/LINE の登録かパスワード/);
  });
  test("かけたあとに名簿へ入ったパスワードは、しまい直す。なければ何もしない", () => {
    expect(healUpdates(castWithoutPw(cast))).toBeNull();
    const u = healUpdates(cast);
    expect(u["castPw/1"]).toBe("abc123");
    expect(JSON.stringify(u["data/cast"])).not.toMatch(/password/);
  });
  test("バックアップの名簿は、今までと同じ形", () => {
    expect(castWithPw([{ id: 1, name: "a" }, { id: 2, name: "b" }], { 1: "k" })).toEqual([{ id: 1, name: "a", password: "k" }, { id: 2, name: "b" }]);
  });
});

describe("外から見えるか", () => {
  const f = (status) => async () => ({ status });
  test("読める・読めない・分からない", async () => {
    expect(await outsideView("u", "p", f(200))).toBe("open");
    expect(await outsideView("u", "p", f(401))).toBe("closed");
    expect(await outsideView("u", "p", f(500))).toBe("error");
    expect(await outsideView("u", "p", async () => { throw new Error("x"); })).toBe("error");
  });
});

describe("完全に削除", () => {
  const base = { cast: cast.slice(0, 2), shifts: {}, stats: {}, requests: {}, lottery: {}, castPw: { 1: "abc" } };
  test("鍵がかかっているとき、パスワードと LINE の対応も消える", () => {
    const { updates } = castRemovalPlan(1, { ...base, castLine, locked: true });
    expect(updates).toMatchObject({ "castPw/1": null, "castLine/1": null, "lineCast/U1": null });
  });
  test("同じ LINE の ID を、残る人も使っていれば、その人につけかえる", () => {
    const { updates } = castRemovalPlan(1, { ...base, castLine: { 1: { lineUserId: "U" }, 2: { lineUserId: "U" } }, locked: true });
    expect(updates["lineCast/U"]).toBe("2");
  });
  test("鍵がかかっていないとき、余計なものを書かない", () => {
    const { updates } = castRemovalPlan(1, { ...base, castPw: {}, castLine, locked: false });
    expect(Object.keys(updates).some((k) => /lineCast|castPw/.test(k))).toBe(false);
  });
});
