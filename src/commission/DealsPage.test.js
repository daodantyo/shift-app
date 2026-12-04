// 「登録」の画面の、保存まわりの試験：
//  ・登録した日が、一覧の絞りこみ（月・女性）と合わないとき、保存できたのに一覧に出ない、を防ぐ（その登録が見える絞りこみに切りかえて、お知らせする）
//  ・保存の返事が、なかなか来ないとき（通信がおそい・切れている）、何も出ないまま止まらない（8秒で、お知らせを出す）
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import DealsPage, { SLOW_SAVE_MS } from "./DealsPage";
import { monthKey, todayStr } from "./calc";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let host;
let root;

const data = {
  members: {
    m1: { name: "あい", shop: "A店", hours: "18:00〜23:00", active: true, createdAt: 1 },
    m2: { name: "まい", shop: "B店", active: true, createdAt: 2 },
  },
  settings: {},
};
// 先月の1日（YYYY-MM-DD）
const lastMonthDay = () => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  const p = (x) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-01`;
};

// 親の画面の代わり：登録を足すと、一覧（deals）に入る。addImpl があれば、保存のかわりに、それを使う
let saved;
function Wrap({ addImpl }) {
  const [deals, setDeals] = useState([]);
  const api = {
    addDeal: addImpl || (async (d) => { saved.push(d); setDeals((xs) => [{ id: "n" + xs.length, ...d }, ...xs]); }),
    updateDeal: async () => {}, deleteDeal: async () => {}, setPaid: async () => {},
  };
  return <DealsPage data={data} deals={deals} api={api} goSettings={() => {}} editRequest={null} />;
}
const render = (addImpl) => act(() => { root.render(<Wrap addImpl={addImpl} />); });
const setValue = (el, value, proto = HTMLInputElement.prototype, type = "input") => act(() => {
  Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
  el.dispatchEvent(new Event(type, { bubbles: true }));
});
const dateInput = () => host.querySelector('input[type="date"]');
const selects = () => host.querySelectorAll("select"); // 0=女性 1=月の絞りこみ 2=女性の絞りこみ
const submitBtn = () => host.querySelector('button[type="submit"]');
const submitForm = async () => { await act(async () => { host.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); };
const note = () => host.querySelector(".banner");

beforeEach(() => { saved = []; host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); jest.useRealTimers(); });

test("先月の日付で登録すると、一覧が先月に切りかわり、お知らせが出る", async () => {
  const last = lastMonthDay();
  render();
  expect(selects()[1].value).toBe(monthKey(todayStr())); // はじめは今月
  setValue(dateInput(), last);
  await submitForm();
  expect(saved).toHaveLength(1);
  expect(selects()[1].value).toBe(monthKey(last)); // 先月に切りかわった
  expect(host.textContent).toContain("の一覧に切りかえました");
  expect(host.textContent).toContain("1件 /"); // 一覧に、いま登録した1件が出ている
  // 手で絞りこみを変えると、お知らせは消える
  setValue(selects()[1], "", HTMLSelectElement.prototype, "change");
  expect(host.textContent).not.toContain("の一覧に切りかえました");
});

test("今月の日付なら、一覧は切りかえない（お知らせも出ない）", async () => {
  render();
  await submitForm();
  expect(saved).toHaveLength(1);
  expect(selects()[1].value).toBe(monthKey(todayStr()));
  expect(note()).toBeNull();
});

test("一覧を別の女性に絞っていても、登録した女性が見えるよう、「全員」に切りかえる", async () => {
  render();
  setValue(selects()[2], "m2", HTMLSelectElement.prototype, "change"); // 一覧を「まい」に絞る
  expect(selects()[2].value).toBe("m2");
  await submitForm(); // 登録は、はじめの女性（あい）
  expect(saved[0].memberId).toBe("m1");
  expect(selects()[2].value).toBe(""); // 全員
  expect(host.textContent).toContain("全員");
});

test("保存の返事が来ないまま8秒たつと、通信がおそい、というお知らせが出る。返事が来ると、消える", async () => {
  jest.useFakeTimers();
  let finish;
  render(() => new Promise((resolve) => { finish = resolve; }));
  expect(submitBtn().textContent).toBe("登録する");
  await submitForm(); // 押す（保存の返事は、まだ来ない）
  expect(submitBtn().textContent).toBe("保存しています…");
  expect(submitBtn().disabled).toBe(true);
  act(() => { jest.advanceTimersByTime(SLOW_SAVE_MS - 1); });
  expect(host.textContent).not.toContain("通信がおそいか、切れています");
  act(() => { jest.advanceTimersByTime(1); });
  expect(host.textContent).toContain("通信がおそいか、切れています");
  expect(submitBtn().disabled).toBe(true); // 二重に登録しないよう、押せないまま
  await act(async () => { finish(); }); // 通信がつながって、保存できた
  expect(host.textContent).not.toContain("通信がおそいか、切れています");
  expect(submitBtn().textContent).toBe("登録する");
  expect(submitBtn().disabled).toBe(false);
});

test("すぐ保存できたときは、お知らせは出ない", async () => {
  jest.useFakeTimers();
  render(async () => {});
  await submitForm();
  act(() => { jest.advanceTimersByTime(SLOW_SAVE_MS * 2); });
  expect(host.textContent).not.toContain("通信がおそいか、切れています");
});
