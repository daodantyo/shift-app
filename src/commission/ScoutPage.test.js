// スカウトバックの表の「担当者」を、その場で打てること(打った名前は、この表だけ。設定の名前は変わらない)の試験。
import { act } from "react";
import { createRoot } from "react-dom/client";
import ScoutPage from "./ScoutPage";
import { todayStr } from "./calc";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let host;
let root;
const data = (scout) => ({
  members: {
    m1: { name: "あい", shop: "A店", scout, active: true, createdAt: 1 },
    m2: { name: "まい", shop: "B店", active: true, createdAt: 2 },
  },
  settings: {},
});
const deals = [{ id: "d1", memberId: "m1", date: todayStr(), total: 10000 }];

function show(d) {
  act(() => { root.render(<ScoutPage data={d} deals={deals} />); });
}
function type(input, value) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  act(() => { set.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); });
}
const who = () => host.querySelector('input[aria-label="担当者"]');

beforeEach(() => { host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

test("担当者の欄は、入力できる。はじめは、設定の名前が入っている", () => {
  show(data("前田"));
  expect(who().value).toBe("前田");
  type(who(), "山田");
  expect(who().value).toBe("山田");
});

test("設定に担当者がなくても、その場で打てる", () => {
  show(data(undefined));
  expect(who().value).toBe("");
  type(who(), "佐藤");
  expect(who().value).toBe("佐藤");
});

test("打った名前は、覚えない(女性を変えて戻すと、設定の名前に戻る)", () => {
  const d = data("前田");
  show(d);
  type(who(), "山田");
  const sel = host.querySelector("select");
  const pick = (v) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(sel, v);
    sel.dispatchEvent(new Event("change", { bubbles: true }));
  });
  pick("m2");
  expect(who().value).toBe("");
  pick("m1");
  expect(who().value).toBe("前田");
  expect(d.members.m1.scout).toBe("前田");
});
