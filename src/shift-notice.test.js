import { DEFAULT_NOTICE, NOTICE_MAX, cleanNotice, defaultNoticeText, hasCustomNotice, noticeLines, noticeToSave } from "./shift-notice";

// これまで、コードの中に書いてあった文(変えないための見本)
const BEFORE = [
  "【シフトについてのお知らせ🌸】",
  "シフト確定後の当日欠勤・急な変更がありますと、お店の運営や他のスタッフのシフトに大きな影響が出てしまいます。",
  "そのため、今後は当日欠勤や急な変更が多い方につきましては、シフトを減らす・シフト確定が難しくなる場合があります。",
  "また、店舗の運営状況により、確定後のシフトについてもお店の都合で変更またはキャンセルをお願いする場合があります。",
  "やむを得ない事情でお休みされる場合は、できる限り前日の15:00までにご連絡をお願いいたします。",
  "皆さんが気持ちよく働ける環境と、円滑な店舗運営のため、ご理解・ご協力をよろしくお願いいたします🌸",
];

describe("シフトLINEのお知らせ文", () => {
  test("何も入れていないときは、これまでと同じ文(6行)が送られる", () => {
    expect(DEFAULT_NOTICE).toEqual(BEFORE);
    expect(noticeLines({})).toEqual(BEFORE);
    expect(noticeLines(undefined)).toEqual(BEFORE);
    expect(noticeLines({ shiftNotice: "" })).toEqual(BEFORE);
    expect(noticeLines({ shiftNotice: "  \n " })).toEqual(BEFORE);
    expect(defaultNoticeText().split("\n")).toEqual(BEFORE);
  });

  test("文字でない値・壊れた値は、これまでの文になる(送れなくならない)", () => {
    for (const bad of [null, 0, 12, true, {}, [], ["a"]]) {
      expect(noticeLines({ shiftNotice: bad })).toEqual(BEFORE);
      expect(hasCustomNotice({ shiftNotice: bad })).toBe(false);
    }
  });

  test("入れた文は、見出しも含めて、書いたとおりの行で送られる(空行もそのまま)", () => {
    const t = "【ご連絡】\n\n前日の15時までにご連絡ください🙏\nよろしくお願いします";
    expect(noticeLines({ shiftNotice: t })).toEqual(["【ご連絡】", "", "前日の15時までにご連絡ください🙏", "よろしくお願いします"]);
    expect(hasCustomNotice({ shiftNotice: t })).toBe(true);
  });

  test("改行(\\r\\n)と前後の空白をそろえる", () => {
    expect(cleanNotice("  a\r\nb\rc  ")).toBe("a\nb\nc");
  });

  test("上限(1000文字)で切る。絵文字を途中で割らない", () => {
    const long = "🌸".repeat(NOTICE_MAX + 50);
    const out = cleanNotice(long);
    expect(Array.from(out)).toHaveLength(NOTICE_MAX);
    expect(out.endsWith("🌸")).toBe(true);
    expect(out).not.toMatch(/[\uD800-\uDBFF]$/);
  });

  test("保存する値: 空は null(項目ごと消える＝これまでの文に戻る)", () => {
    expect(noticeToSave("")).toBeNull();
    expect(noticeToSave("   \n ")).toBeNull();
    expect(noticeToSave(undefined)).toBeNull();
    expect(noticeToSave(" こんにちは \r\n") ).toBe("こんにちは");
  });
});
