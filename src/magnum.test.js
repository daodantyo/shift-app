// マグナム書き出しの試験。見本（シート「スケジュール」）と同じ形になるか。ExcelJS は node から渡す。
import ExcelJS from "exceljs";
import {
  MAGNUM_DEFAULTS, MAGNUM_SHEET, buildMagnumXlsx, cleanDays, loadMagnumPrefs, magnumCell, magnumDates,
  magnumFileName, magnumTable, parseYmd, saveMagnumPrefs,
} from "./magnum";

const T = "～"; // 全角の波ダッシュ（見本と同じ）

describe("マスの文字", () => {
  test("出勤は「開始～終了」。夜をまたぐ人も、書いたまま", () => {
    expect(magnumCell({ status: "work", in: "13:00", out: "19:00" })).toBe(`13:00${T}19:00`);
    expect(magnumCell({ status: "work", in: "10:00", out: "01:00" })).toBe(`10:00${T}01:00`);
    expect(magnumCell({ in: "19:00", out: "05:00" })).toBe(`19:00${T}05:00`);
  });
  test("「9:00」のように0が抜けていても、09:00 にそろえる", () => {
    expect(magnumCell({ status: "work", in: "9:00", out: "18:30" })).toBe(`09:00${T}18:30`);
  });
  test("休み・時間が足りない・読めない・何もないときは、空のマス", () => {
    expect(magnumCell({ status: "off", in: "10:00", out: "18:00" })).toBe("");
    expect(magnumCell({ status: "work", in: "10:00", out: "" })).toBe("");
    expect(magnumCell({ status: "work", in: "abc", out: "18:00" })).toBe("");
    expect(magnumCell({ status: "work", in: "10:75", out: "18:00" })).toBe("");
    expect(magnumCell(undefined)).toBe("");
  });
});

describe("日付", () => {
  test("開始日から、日数ぶん。日付は 2026-12-01 の形で、月またぎ・年またぎもできる", () => {
    const d = magnumDates("2026-12-01", 14);
    expect(d).toHaveLength(14);
    expect(d[0].ymd).toBe("2026-12-01");
    expect(d[13].ymd).toBe("2026-12-14");
    expect(d[0].key).toBe(new Date(2026, 11, 1).toDateString());
    const y = magnumDates("2026-12-30", 5).map((x) => x.ymd);
    expect(y).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
  });
  test("開始日がおかしいと、空。ありえない日付（2月30日）も空", () => {
    expect(magnumDates("", 14)).toEqual([]);
    expect(magnumDates("2026-13-01", 14)).toEqual([]);
    expect(parseYmd("2026-02-30")).toBeNull();
    expect(parseYmd("2026-02-28")).not.toBeNull();
  });
  test("日数は 1〜62 の整数。ほかは14", () => {
    expect(cleanDays(7)).toBe(7);
    expect(cleanDays("30")).toBe(30);
    expect(cleanDays(62)).toBe(62);
    expect(cleanDays(63)).toBe(14);
    expect(cleanDays(0)).toBe(14);
    expect(cleanDays("あ")).toBe(14);
    expect(cleanDays(7.9)).toBe(7);
  });
});

describe("表と Excel", () => {
  const cast = [{ id: "1", name: "上条ゆい" }, { id: "2", name: "飯島　なおこ" }, { id: "3", name: "後藤くみこ" }];
  const shifts = {
    1: { [new Date(2026, 11, 1).toDateString()]: { status: "work", in: "13:00", out: "19:00" }, [new Date(2026, 11, 2).toDateString()]: { status: "work", in: "10:00", out: "18:00" } },
    2: { [new Date(2026, 11, 2).toDateString()]: { status: "off", in: "", out: "" } },
  };
  const getShift = (id, key) => (shifts[id] || {})[key] || { status: "off", in: "", out: "" };
  const dates = magnumDates("2026-12-01", 14);
  const table = magnumTable({ code: "S001", shop: "女神のエステ", cast, dates, getShift });

  test("見出しは「店舗コード・店舗名・名前」と日付。女性は1人ずつ、出勤のない人も出る", () => {
    expect(table.head.slice(0, 4)).toEqual(["店舗コード", "店舗名", "名前", "2026-12-01"]);
    expect(table.head).toHaveLength(3 + 14);
    expect(table.rows).toHaveLength(3);
    expect(table.rows[0].slice(0, 5)).toEqual(["S001", "女神のエステ", "上条ゆい", `13:00${T}19:00`, `10:00${T}18:00`]);
    expect(table.rows[1][2]).toBe("飯島　なおこ"); // 全角の空白も、そのまま
    expect(table.rows[2].slice(3).every((v) => v === "")).toBe(true);
    expect(table.workCells).toBe(2);
  });

  test("Excel にして読み直すと、シート名・見出し・マスが同じ（日付も時間も文字）", async () => {
    const buf = await buildMagnumXlsx(ExcelJS, table);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    expect(wb.worksheets).toHaveLength(1);
    const ws = wb.getWorksheet(MAGNUM_SHEET);
    expect(ws).toBeTruthy();
    expect(ws.rowCount).toBe(4);
    expect(ws.columnCount).toBe(17);
    expect(ws.getCell("A1").value).toBe("店舗コード");
    expect(ws.getCell("D1").value).toBe("2026-12-01");
    expect(ws.getCell("Q1").value).toBe("2026-12-14");
    expect(ws.getCell("A2").value).toBe("S001");
    expect(ws.getCell("D2").value).toBe(`13:00${T}19:00`);
    expect(ws.getCell("C3").value).toBe("飯島　なおこ");
    expect(ws.getCell("F2").value ?? "").toBe("");
  });

  test("ファイル名", () => {
    expect(magnumFileName("2026-12-01", "2026-12-14")).toBe("マグナム_スケジュール_2026-12-01〜2026-12-14.xlsx");
  });
});

describe("前に入れた値を覚える", () => {
  const fake = () => { const m = {}; return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = v; } }; };
  test("覚えていなければ、見本と同じ S001・女神のエステ・14日", () => {
    expect(loadMagnumPrefs(fake())).toEqual(MAGNUM_DEFAULTS);
  });
  test("入れた値を覚えて、次に出す。日数がおかしければ14に戻す", () => {
    const s = fake();
    saveMagnumPrefs({ code: "S002", shop: "別の店", days: 7 }, s);
    expect(loadMagnumPrefs(s)).toEqual({ code: "S002", shop: "別の店", days: 7 });
    saveMagnumPrefs({ code: "S002", shop: "別の店", days: 999 }, s);
    expect(loadMagnumPrefs(s).days).toBe(14);
  });
  test("壊れた記憶・覚えられない端末でも、はじめの値で動く", () => {
    expect(loadMagnumPrefs({ getItem: () => "{こわれた" })).toEqual(MAGNUM_DEFAULTS);
    expect(loadMagnumPrefs({ getItem: () => { throw new Error("x"); } })).toEqual(MAGNUM_DEFAULTS);
    expect(() => saveMagnumPrefs(MAGNUM_DEFAULTS, { setItem: () => { throw new Error("x"); } })).not.toThrow();
    expect(loadMagnumPrefs(null)).toEqual(MAGNUM_DEFAULTS);
  });
});
