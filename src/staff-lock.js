// ============================================================
//  キャストさんのページの鍵(パスワードと LINE の ID を、外から読めなくする)
//
//  かける前(今まで): パスワードは shops/<お店ID>/data/cast の中。だれでも読める場所なので、くわしい人には見えてしまう
//  かけたあと:
//    castPw/<キャストID>        … パスワード。お店のログインだけが読める
//    castCheck/<キャストID>/<パスワード> … 中身は、いつも空。パスワードが合っているときだけ「読める」= 合っているかだけが分かる
//    lineCheck/<キャストID>/<LINE の ID> … 同じしくみ。その LINE が、その人の登録のときだけ「読める」
//  本人の確かめは、どちらか: ① LINE の登録(castLine)と同じ LINE から開いている ② パスワードが合っている
//  LINE を使うお店では、登録のある人は、パスワードなしで今までどおり。新しい人・LINE を変えた人だけ、最初の1回、パスワード
//    lineCast/<LINE の ID>       … その LINE の人のキャストID(抽選の「今週の出勤日数」に使う)
//    staffLock = true            … 鍵がかかっている印(ルールも、画面も、これを見る)
//  castLine(LINE の ID の一覧)は、staffLock のあいだ、お店のログインだけが読める
//  画面には依存しない(単体でテストできる)
// ============================================================

const listOf = (cast) => (Array.isArray(cast) ? cast : Object.values(cast || {})).filter(Boolean);
const entriesOf = (obj) => Object.entries(obj && typeof obj === "object" ? obj : {}).filter(([, v]) => v !== null && v !== undefined);

export const PW_MAX = 40;

// パスワードは、データベースの「場所の名前」としても使うので、使えない文字(. # $ / [ ] や日本語など)を _番号_ に直してからしまう
export function pwToKey(pw) {
  return Array.from(String(pw ?? "").trim()).slice(0, PW_MAX).map((c) => (/[A-Za-z0-9-]/.test(c) ? c : `_${c.codePointAt(0).toString(16)}_`)).join("");
}
export function keyToPw(key) {
  return String(key ?? "").replace(/_([0-9a-f]+)_/g, (all, hex) => {
    const n = parseInt(hex, 16);
    return n <= 0x10ffff ? String.fromCodePoint(n) : all;
  });
}

export const pwOf = (castPw, id) => {
  const k = castPw && castPw[String(id)];
  return typeof k === "string" ? keyToPw(k) : "";
};

const withoutPassword = (c) => { const { password, ...rest } = c; return rest; };
export const castWithoutPw = (cast) => listOf(cast).map(withoutPassword);
// バックアップ用。鍵をかけていても、ファイルの形は、今までと同じ(名簿の中にパスワード)
export const castWithPw = (cast, castPw) => listOf(cast).map((c) => {
  const pw = pwOf(castPw, c.id) || c.password || "";
  return pw ? { ...withoutPassword(c), password: pw } : withoutPassword(c);
});

// 名簿の中にあるパスワードを、castPw に引っこしする(updates は shops/<お店ID> からの相対パス)
function movePasswords(cast) {
  const updates = { "data/cast": castWithoutPw(cast) };
  for (const c of listOf(cast)) {
    const key = pwToKey(c.password);
    if (key) updates[`castPw/${c.id}`] = key;
  }
  return updates;
}

// LINE の ID → キャストID。同じ LINE の ID が2人にあるときは、今までと同じく、先の人
export function lineCastMap(castLine) {
  const out = {};
  for (const [id, v] of entriesOf(castLine)) if (v && v.lineUserId && !out[v.lineUserId]) out[v.lineUserId] = String(v.castId || id);
  return out;
}

// 鍵をかける
export function lockUpdates({ cast, castPw, castLine }) {
  return { ...movePasswords(castWithPw(cast, castPw)), lineCast: lineCastMap(castLine), staffLock: true };
}

// 鍵をはずす(今までの形に、ぜんぶ戻す)
export function unlockUpdates({ cast, castPw, castLine }) {
  const updates = { "data/cast": castWithPw(cast, castPw), castPw: null, lineCast: null, staffLock: null };
  for (const [id, v] of entriesOf(castLine)) if (v && v.pw) updates[`castLine/${id}/pw`] = null; // 一覧が読めるようになる前に、パスワードを消す
  return updates;
}

// 鍵をかけたあとに、名簿にパスワードが入ってしまったとき(古い画面で保存した・バックアップを戻した)に、引っこしする。なければ null
export function healUpdates(cast) {
  return listOf(cast).some((c) => c.password) ? movePasswords(cast) : null;
}

// 鍵をかけると、希望シフトを出せなくなる人 = LINE の登録も、パスワードもない人(castLine を渡さなければ、パスワードがない人)
export const castWithoutProof = (cast, castPw, castLine) => {
  const line = new Set(entriesOf(castLine).filter(([, v]) => v && v.lineUserId).map(([id]) => String(id)));
  return castWithPw(cast, castPw).filter((c) => !c.password && !line.has(String(c.id))).map((c) => c.name);
};

export function lockConfirmText(missing, lineShop) {
  return [
    "キャストさんのページに、鍵をかけますか？",
    missing.length
      ? `${lineShop ? "LINE の登録もパスワードもない人" : "パスワードがまだない人"}が、${missing.length}人います。パスワードを決めるまで、希望シフトを出せなくなります:\n${missing.slice(0, 20).map((n) => `・${n}`).join("\n")}${missing.length > 20 ? `\n・ほか ${missing.length - 20}人` : ""}`
      : lineShop ? "全員に、LINE の登録かパスワードがあります。今までどおり使えます。" : "全員に、パスワードがあります。今までと同じパスワードで使えます。",
    lineShop ? "かけたあとは、新しく入った人と、LINE を変えた人だけ、最初の1回、パスワードがいります。" : "",
    "あとで、はずすこともできます。",
  ].filter(Boolean).join("\n\n");
}

// ログインなしで、外から見たときに、どう見えるか。"open"(読める) / "closed"(読めない) / "error"(通信できない)
export async function outsideView(dbUrl, path, fetchFn = (...a) => window.fetch(...a)) {
  try {
    const r = await fetchFn(`${dbUrl}/${path}.json?shallow=true`, { cache: "no-store" });
    if (r.status === 200) return "open";
    return r.status === 401 || r.status === 403 ? "closed" : "error";
  } catch { return "error"; }
}
