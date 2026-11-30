// マグナム書き出し：キャストの出勤を、見本の Excel（シート「スケジュール」）と同じ形で出す。
//   列: 店舗コード | 店舗名 | 名前 | 日付（2026-12-01 の形の文字）× 日数
//   行: キャスト1人ずつ（出勤のない人も出す）
//   マス: 「13:00～19:00」（「～」は全角の波ダッシュ。夜をまたぐ人も「10:00～01:00」のまま）。休み・未入力は空のマス
// ExcelJS は呼び出し側から渡す（画面では「書き出す」を押したときに遅れて読み込む。試験では node から渡す）。

export const MAGNUM_DEFAULTS = { code: "S001", shop: "女神のエステ", days: 14 };
export const MAGNUM_MAX_DAYS = 62;
export const MAGNUM_SHEET = "スケジュール";
export const MAGNUM_HEAD = ["店舗コード", "店舗名", "名前"];
export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const pad = (n) => String(n).padStart(2, "0");
const TILDE = "～";

export function ymd(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// "2026-12-01" → その日の Date（時差でずれないよう、昼の12時で作る）。形が違う・ありえない日付は null
export function parseYmd(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || "").trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0);
  return ymd(d) === `${m[1]}-${m[2]}-${m[3]}` ? d : null;
}

// 日数: 1〜62 の整数。ほかは、はじめの値（14）
export function cleanDays(n) {
  const v = Math.floor(Number(n));
  return Number.isFinite(v) && v >= 1 && v <= MAGNUM_MAX_DAYS ? v : MAGNUM_DEFAULTS.days;
}

// 開始日から、日数ぶんの日付（{ ymd, key }。key は画面のシフトの日付キー＝Date#toDateString）
export function magnumDates(startYmd, days) {
  const start = parseYmd(startYmd);
  if (!start) return [];
  return Array.from({ length: cleanDays(days) }, (_, i) => {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i, 12, 0, 0);
    return { ymd: ymd(d), key: d.toDateString() };
  });
}

// "9:00" "09:00" → "09:00"。読めなければ ""
function hhmm(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || "").trim());
  if (!m) return "";
  const h = Number(m[1]), mi = Number(m[2]);
  return h <= 24 && mi < 60 ? `${pad(h)}:${m[2]}` : "";
}

// シフト1コマ { status, in, out } → マスの文字。休み・時間が足りないときは ""
export function magnumCell(shift) {
  if (!shift || shift.status === "off") return "";
  const a = hhmm(shift.in), b = hhmm(shift.out);
  return a && b ? `${a}${TILDE}${b}` : "";
}

// 表の中身。getShift(キャストID, 日付キー) は画面のものをそのまま渡す。
// 戻り: { head, rows, workCells }（workCells ＝ 時間の入ったマスの数）
export function magnumTable({ code, shop, cast, dates, getShift }) {
  const head = [...MAGNUM_HEAD, ...dates.map((d) => d.ymd)];
  let workCells = 0;
  const rows = (cast || []).map((c) => {
    const cells = dates.map((d) => {
      const t = magnumCell(getShift(c.id, d.key));
      if (t) workCells += 1;
      return t;
    });
    return [String(code || ""), String(shop || ""), String(c.name || ""), ...cells];
  });
  return { head, rows, workCells };
}

export function magnumFileName(from, to) {
  return `マグナム_スケジュール_${from}〜${to}.xlsx`;
}

// 表 → Excel（.xlsx）。戻りは ArrayBuffer。マスは全部「文字」（見本と同じ。日付も文字）
export async function buildMagnumXlsx(ExcelJS, { head, rows }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "キャスト管理";
  const ws = wb.addWorksheet(MAGNUM_SHEET);
  const put = (r, c, v) => {
    const cell = ws.getCell(r, c);
    cell.value = v;
    cell.numFmt = "@";
    return cell;
  };
  head.forEach((h, i) => { put(1, i + 1, h).font = { bold: true }; });
  rows.forEach((row, ri) => row.forEach((v, ci) => put(ri + 2, ci + 1, v)));
  ws.getColumn(1).width = 14;
  ws.getColumn(2).width = 16;
  ws.getColumn(3).width = 14;
  for (let i = 4; i <= head.length; i += 1) ws.getColumn(i).width = 14;
  return wb.xlsx.writeBuffer();
}

// 前に入れた「店舗コード・店舗名・日数」を、この端末に覚える（覚えられない端末では、毎回、はじめの値）
const KEY = "magnumExport";
export function loadMagnumPrefs(storage = typeof localStorage !== "undefined" ? localStorage : null) {
  let saved = {};
  try { saved = JSON.parse(storage?.getItem(KEY) || "{}") || {}; } catch { saved = {}; }
  return {
    code: typeof saved.code === "string" ? saved.code : MAGNUM_DEFAULTS.code,
    shop: typeof saved.shop === "string" ? saved.shop : MAGNUM_DEFAULTS.shop,
    days: cleanDays(saved.days),
  };
}
export function saveMagnumPrefs({ code, shop, days }, storage = typeof localStorage !== "undefined" ? localStorage : null) {
  try { storage?.setItem(KEY, JSON.stringify({ code, shop, days: cleanDays(days) })); } catch { /* 覚えられなくても、書き出しはできる */ }
}

export function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
