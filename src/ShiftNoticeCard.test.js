// 「シフトLINEの、お知らせ文」の枠の動き。実際のデータベースには、つなげない。
import { act } from "react";
import { createRoot } from "react-dom/client";
import ShiftNoticeCard from "./ShiftNoticeCard";
import { DEFAULT_NOTICE, NOTICE_MAX } from "./shift-notice";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let host;
let root;
function show(props) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => { root.render(<ShiftNoticeCard {...props} />); });
}
const rerender = (props) => act(() => { root.render(<ShiftNoticeCard {...props} />); });
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const ta = () => host.querySelector("textarea");
const buttons = () => Array.from(host.querySelectorAll("button"));
const btn = (t) => buttons().find((b) => b.textContent.includes(t));
const click = (el) => act(() => { el.click(); });
function type(value) {
  act(() => { Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set.call(ta(), value); ta().dispatchEvent(new Event("input", { bubbles: true })); });
}
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe("ShiftNoticeCard", () => {
  test("何も入れていないとき: 欄は空・「これまでの文」と出る・保存は押せない", () => {
    show({ value: undefined, onSave: jest.fn() });
    expect(ta().value).toBe("");
    expect(host.textContent).toContain("これまでの文が送られます");
    expect(btn("保存ずみ").disabled).toBe(true);
  });

  test("「いまの文を入れる」で、これまでの6行が入り、直せる。入れたあとは、このボタンは出ない", () => {
    show({ value: "", onSave: jest.fn() });
    click(btn("いまの文を入れる"));
    expect(ta().value).toBe(DEFAULT_NOTICE.join("\n"));
    expect(btn("いまの文を入れる")).toBeUndefined();
    expect(btn("保存").disabled).toBe(false);
    expect(host.textContent).toContain("まだ保存していません");
  });

  test("書いて「保存」を押すと、その文を渡して保存し、「保存しました」と出る", async () => {
    const onSave = jest.fn(() => Promise.resolve());
    show({ value: "", onSave });
    type("【ご連絡】\n前日15時までに");
    click(btn("保存"));
    await flush();
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith("【ご連絡】\n前日15時までに");
    expect(host.textContent).toContain("保存しました。次の「LINEで送信」から");
  });

  test("保存できなかったときは、理由を出し、書いた文は消さない", async () => {
    const onSave = jest.fn(() => Promise.reject(new Error("offline")));
    show({ value: "", onSave });
    type("あたらしい文");
    click(btn("保存"));
    await flush();
    expect(host.textContent).toContain("保存できませんでした");
    expect(ta().value).toBe("あたらしい文");
    expect(btn("保存").disabled).toBe(false); // もう一度押せる
  });

  test("保存した文を空にして保存すると、「これまでの文」に戻る案内が出る", async () => {
    const onSave = jest.fn(() => Promise.resolve());
    show({ value: "いまの自分の文", onSave });
    expect(host.textContent).toContain("ここに書いた文が送られます");
    type("");
    click(btn("保存"));
    await flush();
    expect(onSave).toHaveBeenCalledWith("");
    expect(host.textContent).toContain("これまでの文が、送られます");
  });

  test("書いているあいだは、ほかの端末の変更で、書きかけを消さない。直していなければ、追いかける", () => {
    show({ value: "A", onSave: jest.fn() });
    rerender({ value: "B", onSave: jest.fn() });
    expect(ta().value).toBe("B"); // 触っていないので、新しい値に追いつく
    type("書きかけ");
    rerender({ value: "C", onSave: jest.fn() });
    expect(ta().value).toBe("書きかけ"); // 書いているあいだは、そのまま
  });

  test("上限を超えると、赤い案内が出る", () => {
    show({ value: "", onSave: jest.fn() });
    type("あ".repeat(NOTICE_MAX + 1));
    expect(host.textContent).toContain(`${NOTICE_MAX}文字までです`);
  });
});
