// 管理画面の通しの試験: 「希望シフト」タブでお知らせ文を書いて保存 → 「LINEで送信」の「文面を見る」に、その文が出る。
// 実際のデータベースには、つなげない(firebase は、メモリの中だけの作り物に差しかえる)。
import { act } from "react";
import { createRoot } from "react-dom/client";

// ---- メモリの中だけのデータベース(必要な分だけ) ----
const mockStore = { v: {} };
const mockListeners = [];
const seg = (p) => String(p || "").split("/").filter(Boolean);
const readAt = (p) => seg(p).reduce((o, k) => (o && typeof o === "object" ? o[k] : undefined), mockStore.v);
const writeAt = (p, val) => {
  const ks = seg(p);
  if (ks.length === 0) { mockStore.v = val ?? {}; return; }
  let o = mockStore.v;
  ks.slice(0, -1).forEach((k) => { if (!o[k] || typeof o[k] !== "object") o[k] = {}; o = o[k]; });
  if (val === null || val === undefined) delete o[ks[ks.length - 1]]; else o[ks[ks.length - 1]] = val;
};
const snap = (p) => { const v = readAt(p); const c = v === undefined ? null : JSON.parse(JSON.stringify(v)); return { val: () => c, exists: () => c !== null }; };
const related = (a, b) => a === b || a.startsWith(b + "/") || b.startsWith(a + "/") || a === "" || b === "";
const notify = (changed) => mockListeners.forEach((l) => { if (related(seg(l.path).join("/"), seg(changed).join("/"))) l.cb(snap(l.path)); });

jest.mock("./firebase", () => ({ db: {}, auth: {}, DB_URL: "x" }));
jest.mock("@line/liff", () => ({ __esModule: true, default: {} }));
jest.mock("firebase/auth", () => ({
  onAuthStateChanged: (auth, cb) => { cb({ uid: "shop1", email: "a@example.com", emailVerified: true }); return () => {}; },
  signOut: jest.fn(),
  signInWithEmailAndPassword: jest.fn(),
  createUserWithEmailAndPassword: jest.fn(),
  sendEmailVerification: jest.fn(),
  sendPasswordResetEmail: jest.fn(),
}));
jest.mock("firebase/database", () => ({
  ref: (db, path) => ({ path: path || "" }),
  onValue: (r, cb) => {
    const l = { path: r.path, cb };
    mockListeners.push(l);
    cb(snap(r.path));
    return () => { const i = mockListeners.indexOf(l); if (i >= 0) mockListeners.splice(i, 1); };
  },
  get: (r) => Promise.resolve(snap(r.path)),
  set: (r, val) => { writeAt(r.path, val); notify(r.path); return Promise.resolve(); },
  remove: (r) => { writeAt(r.path, null); notify(r.path); return Promise.resolve(); },
  update: (r, obj) => {
    Object.entries(obj).forEach(([k, v]) => writeAt(`${r.path}/${k}`, v));
    notify(r.path);
    return Promise.resolve();
  },
  push: (r, val) => { const id = "k" + Math.random().toString(36).slice(2, 8); writeAt(`${r.path}/${id}`, val); notify(r.path); return Promise.resolve({ key: id }); },
  serverTimestamp: () => 1,
  increment: (n) => n,
}));

// eslint-disable-next-line import/first
import App from "./App";
// eslint-disable-next-line import/first
import { DEFAULT_NOTICE } from "./shift-notice";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let host;
let root;
const flush = async () => { for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); }); };
const buttons = () => Array.from(host.querySelectorAll("button"));
const btn = (t) => buttons().find((b) => b.textContent.includes(t));
const click = (el) => act(() => { el.click(); });
function type(el, value) {
  act(() => { Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })); });
}

beforeEach(async () => {
  mockListeners.length = 0;
  mockStore.v = {
    config: { migratedTo: "shop1" },
    shops: { shop1: {
      data: {
        cast: [{ id: 1, name: "あや", rank: "キャスト" }],
        settings: { features: "full", showConfirmedShifts: true, lotteryEnabled: true },
      },
      castLine: { 1: { castId: "1", castName: "あや", lineUserId: "U111" } },
    } },
  };
  window.history.pushState({}, "", "/");
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => { root.render(<App />); });
  await flush();
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

async function openRequestsTab() {
  click(btn("希望シフト"));
  await flush();
}
async function previewText() {
  click(btn("LINEで送信")); // 「希望シフト」タブの中の、LINE送信ボタン
  await flush();
  click(btn("文面を見る"));
  await flush();
  return host.querySelector("pre").textContent;
}

describe("シフトLINEのお知らせ文(通し)", () => {
  test("何も書いていないとき: 枠が出て、LINEの文は、これまでの文のまま(1行目の見出しも)", async () => {
    await openRequestsTab();
    expect(host.textContent).toContain("シフトLINEの、お知らせ文");
    expect(host.textContent).toContain("これまでの文が送られます");
    const text = await previewText();
    expect(text).toContain("あやさん、来週のシフトが確定しました🌸");
    expect(text.endsWith(DEFAULT_NOTICE.join("\n"))).toBe(true);
  });

  test("書いて保存すると、データに入り(ほかの設定は、そのまま)、LINEの文が、その文になる", async () => {
    await openRequestsTab();
    const ta = host.querySelector('textarea[aria-label="シフトLINEのお知らせ文"]');
    type(ta, "【ご連絡】\n前日の15時までに、ご連絡ください🙏");
    // 保存を押すまでは、データは変わらない
    expect(readAt("shops/shop1/data/settings/shiftNotice")).toBeUndefined();
    click(btn("保存"));
    await flush();
    expect(readAt("shops/shop1/data/settings/shiftNotice")).toBe("【ご連絡】\n前日の15時までに、ご連絡ください🙏");
    expect(readAt("shops/shop1/data/settings/features")).toBe("full");
    expect(readAt("shops/shop1/data/settings/lotteryEnabled")).toBe(true);
    expect(host.textContent).toContain("保存しました");
    const text = await previewText();
    expect(text).toContain("【ご連絡】\n前日の15時までに、ご連絡ください🙏");
    expect(text).not.toContain("シフトについてのお知らせ");
    expect(text).not.toContain("当日欠勤");
  });

  test("空にして保存すると、項目ごと消え、これまでの文に戻る(ほかの設定は残る)", async () => {
    mockStore.v.shops.shop1.data.settings.shiftNotice = "自分の文";
    await act(async () => { notify("shops/shop1/data/settings"); });
    await openRequestsTab();
    const ta = host.querySelector('textarea[aria-label="シフトLINEのお知らせ文"]');
    expect(ta.value).toBe("自分の文");
    type(ta, "");
    click(btn("保存"));
    await flush();
    expect(readAt("shops/shop1/data/settings/shiftNotice")).toBeUndefined();
    expect(readAt("shops/shop1/data/settings/features")).toBe("full");
    const text = await previewText();
    expect(text.endsWith(DEFAULT_NOTICE.join("\n"))).toBe(true);
  });

  test("LINEが使えないお店(フル機能でない)には、枠が出ない", async () => {
    // 最初から、フル機能でないお店として開き直す(画面は、設定の変更を「足す」だけで、消えた項目は、追わないため)
    act(() => root.unmount());
    host.remove();
    mockListeners.length = 0;
    mockStore.v.shops.shop1.data.settings = { showConfirmedShifts: true };
    mockStore.v.config = {};
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => { root.render(<App />); });
    await flush();
    await openRequestsTab();
    expect(host.textContent).not.toContain("シフトLINEの、お知らせ文");
  });
});
