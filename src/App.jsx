import { useState, useEffect, useRef, lazy, Suspense } from "react";
import { db, auth } from "./firebase";
import { ref, set, onValue, update, remove, get } from "firebase/database";
import { onAuthStateChanged, signOut } from "firebase/auth";
import ShiftRequestForm from "./ShiftRequestForm";
import LotteryPage from "./LotteryPage";
import StaffView from "./StaffView";
import ShopSettings from "./ShopSettings";
import { AuthScreen, VerifyScreen } from "./Auth";
import { useShopId, DEFAULT_LIFF_ID } from "./shop";
import MemoPad from "./MemoPad";
import TabMenu from "./TabMenu";
import {
  MAGNUM_MAX_DAYS, XLSX_MIME, buildMagnumXlsx, downloadBlob, loadMagnumPrefs, magnumDates, magnumFileName,
  magnumTable, parseYmd, saveMagnumPrefs, ymd as magnumYmd,
} from "./magnum";
import { isLineBrowser } from "./commission/env";
import ShiftNoticeCard from "./ShiftNoticeCard";
import { noticeLines, noticeToSave } from "./shift-notice";
import InterviewTab from "./InterviewTab";
// 「報酬」タブ(旧・報酬管理)。Excel や PDF の重い部品を含むので、開いたときだけ読み込む
const CommissionApp = lazy(() => import("./commission/CommissionApp"));
import { addMemoPlans } from "./memo";
import { castRemovalPlan, removeCastConfirm } from "./cast-remove";
import StaffLockCard from "./StaffLockCard";
import { castWithPw, castWithoutPw, healUpdates, lockUpdates, PW_MAX, pwOf, pwToKey } from "./staff-lock";
import { gcalUrl, monthIcs, icsFileName, monthPlans, pushPlansToGoogle } from "./gcal";
import { GOOGLE_CLIENT_ID } from "./gcal-config";
import { preloadGsi, requestGoogleToken, primaryCalendarName, googleErrorText, pushFailText, GOOGLE_WAIT_TEXT, GOOGLE_WARN_HELP } from "./gcal-google";

const DAYS = ["月", "火", "水", "木", "金", "土", "日"];
const INITIAL_CAST = [
  { id: 1, name: "さくら", rank: "ナンバー1" },
  { id: 2, name: "れな", rank: "幹部" },
  { id: 3, name: "みう", rank: "キャスト" },
];
const RANKS = ["ナンバー1", "幹部", "キャスト", "体験入店"];
const RANK_COLORS = { "ナンバー1": "#f1c40f", "幹部": "#e67e22", "キャスト": "#9b59b6", "体験入店": "#95a5a6" };

// 黒地に白い線が交差する背景デザイン
const DARK_LINE_BG = {
  background:
    "linear-gradient(115deg, transparent 48%, rgba(255,255,255,0.10) 48.4%, rgba(255,255,255,0.10) 48.9%, transparent 49.3%)," +
    "linear-gradient(25deg, transparent 22%, rgba(255,255,255,0.07) 22.4%, rgba(255,255,255,0.07) 22.8%, transparent 23.2%)," +
    "linear-gradient(200deg, transparent 55%, rgba(255,255,255,0.08) 55.4%, rgba(255,255,255,0.08) 55.8%, transparent 56.2%)," +
    "linear-gradient(70deg, transparent 78%, rgba(255,255,255,0.06) 78.4%, rgba(255,255,255,0.06) 78.7%, transparent 79.1%)," +
    "linear-gradient(160deg, transparent 12%, rgba(255,255,255,0.05) 12.3%, rgba(255,255,255,0.05) 12.6%, transparent 13%)," +
    "#0a0a0c",
  backgroundAttachment: "fixed",
};

function getWeekDates(offset = 0) {
  const now = new Date();
  const day = now.getDay();
  const monday = new Date(now);
  monday.setDate(now.getDate() - (day === 0 ? 6 : day - 1) + offset * 7);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    return d;
  });
}

// シフト1コマぶんのメモ欄
// 1文字ごとに保存すると通信が多すぎるので、入力が止まって0.8秒後・欄から出たとき・Enterで保存する
function MemoInput({ value, onSave, placeholder, style }) {
  const [text, setText] = useState(value || "");
  const [dirty, setDirty] = useState(false); // 入力中(まだ保存していない)かどうか
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  // 他の端末で変わったら追従する(自分が入力中のときは上書きしない)
  useEffect(() => { if (!dirty) setText(value || ""); }, [value, dirty]);
  // 入力が止まったら自動保存
  useEffect(() => {
    if (!dirty) return;
    const t = setTimeout(() => {
      setDirty(false);
      if ((text || "") !== (value || "")) onSaveRef.current(text.trim());
    }, 800);
    return () => clearTimeout(t);
  }, [text, dirty, value]);
  const commit = () => {
    if (!dirty) return;
    setDirty(false);
    if ((text || "") !== (value || "")) onSaveRef.current(text.trim());
  };
  return (
    <input
      value={text}
      onChange={(e) => { setText(e.target.value); setDirty(true); }}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") commit(); }}
      placeholder={placeholder || "メモ"}
      title={text}
      style={{ width: "100%", boxSizing: "border-box", border: "1px solid #FFD9E8", borderRadius: 5, padding: "3px 5px", fontSize: 9, color: "#5C3344", outline: "none", background: text ? "#FFFBEA" : "#fff", ...style }}
    />
  );
}

function TimeSelect({ value, onChange, style }) {
  const [h, m] = (value || "").split(":");
  const hour = h || "";
  const minute = m || "";
  const setHour = (newH) => onChange(newH && minute ? `${newH}:${minute}` : newH ? `${newH}:00` : "");
  const setMinute = (newM) => onChange(hour ? `${hour}:${newM}` : "");
  const selectStyle = {
    border: "1px solid #FFD9E8",
    borderRadius: 5,
    padding: "2px 2px",
    fontSize: 10,
    outline: "none",
    color: "#5C3344",
    background: "#fff",
    ...style,
  };
  return (
    <div style={{ display: "flex", gap: 2 }}>
      <select value={hour} onChange={(e) => setHour(e.target.value)} style={{ ...selectStyle, flex: 1 }}>
        <option value="">--</option>
        {Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0")).map((hh) => (
          <option key={hh} value={hh}>{hh}</option>
        ))}
      </select>
      <select value={minute} onChange={(e) => setMinute(e.target.value)} style={{ ...selectStyle, flex: 1 }}>
        <option value="">--</option>
        <option value="00">00</option>
        <option value="30">30</option>
      </select>
    </div>
  );
}

function calcHours(inTime, outTime) {
  if (!inTime || !outTime) return null;
  const [ih, im] = inTime.split(":").map(Number);
  const [oh, om] = outTime.split(":").map(Number);
  const mins = (oh * 60 + om) - (ih * 60 + im);
  if (mins <= 0) return null;
  return (mins / 60).toFixed(1);
}

// 早番・遅番(出勤の開始時間で自動で決める)。16:00より前=早番、16:00以降(0:00〜5:59も)=遅番。時間が入っていないときは null
const EARLY_BEFORE_MIN = 16 * 60;
const DAY_START_MIN = 6 * 60;
const SHIFT_KINDS = {
  early: { label: "早", name: "早番", start: "12:00", color: "#BF5A00", bg: "#FFEBD2", border: "#F4B976", btn: "linear-gradient(135deg, #F5A03C, #D9730D)" },
  late: { label: "遅", name: "遅番", start: "17:00", color: "#3A63CF", bg: "#E1EAFF", border: "#93AEF0", btn: "linear-gradient(135deg, #7C9CF0, #4A72DE)" },
};
function shiftKindOf(inTime) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(inTime || "");
  if (!m) return null;
  const min = Number(m[1]) * 60 + Number(m[2]);
  return min >= DAY_START_MIN && min < EARLY_BEFORE_MIN ? SHIFT_KINDS.early : SHIFT_KINDS.late;
}

// その日の出勤の状態。表(上のカード)とLINEの文面は、同じこの決まりを使う
//   "off": 休み(入力なしも含む) / "ok": 出勤で、出勤と退勤の時間がそろっている / "partial": 出勤だが、どちらかの時間が空
function shiftDayState(s) {
  if (!s || s.status === "off") return "off";
  return s.in && s.out ? "ok" : "partial";
}
// "partial" の理由(画面の警告に出す)
function missingTimeText(s) {
  if (!s.in && !s.out) return "出勤・退勤の時間が空です";
  return s.in ? "退勤の時間が空です" : "出勤の時間が空です";
}

// 「早」「遅」の小さな札(色が見分けにくい人にも分かるように、文字も付ける)
function ShiftBadge({ kind, big }) {
  return <span style={{ display: "inline-block", background: kind.color, color: "#fff", borderRadius: 3, padding: big ? "0 5px" : "0 3px", fontSize: big ? 11 : 9, fontWeight: 800, lineHeight: big ? "16px" : "13px", marginRight: 3, verticalAlign: "middle" }}>{kind.label}</span>;
}

// 色の説明(右寄せの1つの枠を、左右に分ける。左「早 出勤 12:00」、右「遅 出勤 17:00」)
function ShiftLegend() {
  return (
    <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 10 }}>
      <div style={{ display: "inline-flex", border: "1.5px solid #5C3344", borderRadius: 8, overflow: "hidden" }}>
        {[SHIFT_KINDS.early, SHIFT_KINDS.late].map((k, i) => (
          <div key={k.name} style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 14px", background: k.bg, color: k.color, borderLeft: i ? "1.5px solid #5C3344" : "none" }}>
            <span style={{ fontSize: 22, fontWeight: 800, lineHeight: 1 }}>{k.label}</span>
            <span style={{ display: "flex", flexDirection: "column", lineHeight: 1.2 }}>
              <span style={{ fontSize: 10, fontWeight: 700 }}>出勤</span>
              <span style={{ fontSize: 14, fontWeight: 800 }}>{k.start}</span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function formatYen(val) {
  if (!val && val !== 0) return "—";
  return "¥" + Number(val).toLocaleString();
}

// 真ん中にメッセージだけ出す画面(読み込み中・エラー用)
function CenterMessage({ children }) {
  return (
    <div style={{ fontFamily: "'Segoe UI','Noto Sans JP',sans-serif", minHeight: "100vh", ...DARK_LINE_BG, display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
      <div style={{ background: "#fff", borderRadius: 16, padding: 24, maxWidth: 360, textAlign: "center", color: "#5C3344", fontWeight: 700, lineHeight: 1.7 }}>{children}</div>
    </div>
  );
}

// ===== 入口: URLでページを振り分ける =====
//  ?request=1 … キャストの希望提出(LINE)   ?view=1 … シフト閲覧   ?lottery=1 … 抽選
//  それ以外   … お店の管理画面(メールでログイン)
//  キャスト向けページは ?shop=お店ID で、どのお店かを判別する(shopなしの昔のURLは既定のお店につながる)
export default function App() {
  const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : new URLSearchParams();
  const isRequestPage = params.get("request") === "1";
  const isViewPage = params.get("view") === "1";
  const isLotteryPage = params.get("lottery") === "1";
  const isStaffPage = isRequestPage || isViewPage || isLotteryPage;
  const { shopId, status } = useShopId(isStaffPage);

  if (isStaffPage) {
    if (status === "loading") return <CenterMessage>読み込み中...</CenterMessage>;
    if (!shopId) return <CenterMessage>このURLにはお店の情報が含まれていません。<br />お店から案内された最新のURLを開いてください。</CenterMessage>;
    if (isRequestPage) return <ShiftRequestForm shopId={shopId} />;
    if (isLotteryPage) return <LotteryPage shopId={shopId} />;
    return <StaffView shopId={shopId} />;
  }
  return <AdminGate />;
}

// ログイン → メール確認 → 管理画面
function AdminGate() {
  const [user, setUser] = useState(undefined); // undefined = まだ確認中
  useEffect(() => onAuthStateChanged(auth, (u) => setUser(u)), []);
  if (user === undefined) return <CenterMessage>読み込み中...</CenterMessage>;
  if (!user) return <AuthScreen />;
  // 手元での動作確認用(.env.local に REACT_APP_SKIP_VERIFY=1 があるときだけメール確認を飛ばす)
  const skipVerify = process.env.REACT_APP_SKIP_VERIFY === "1";
  if (!user.emailVerified && !skipVerify) return <VerifyScreen user={user} />;
  return <CabShift user={user} shopId={user.uid} />;
}

// ===== お店の管理画面 =====
// ログインした人の uid がそのままお店IDで、データは shops/{お店ID}/ の下に入る
function CabShift({ user, shopId }) {
  const shopBase = `shops/${shopId}`;
  // 管理画面は必ずログイン後に表示されるので、自動処理(バックアップ・予定の通知)は常に有効
  const isAdminScreen = true;

  const [tab, setTab] = useState("shift");
  const [cast, setCast] = useState(INITIAL_CAST);
  const [weekOffset, setWeekOffset] = useState(0);
  const dates = getWeekDates(weekOffset);
  const [shifts, setShifts] = useState({});
  const [sales, setSales] = useState({});
  const [stats, setStats] = useState({});
  const [expenses, setExpenses] = useState({});
  const [settings, setSettings] = useState({ showConfirmedShifts: true });
  // フル機能(LINE送信・Venrey書き出し・抽選)を使えるお店かどうか。引き継いだ自分のお店だけ true
  // 以前のデータを引き継いだお店(config/migratedTo に記録)は、設定に印がなくてもフル機能
  const [isMigratedShop, setIsMigratedShop] = useState(false);
  useEffect(() => {
    get(ref(db, "config/migratedTo")).then((snap) => setIsMigratedShop(snap.val() === shopId)).catch(() => {});
  }, [shopId]);
  const fullFeatures = settings.features === "full" || isMigratedShop;
  const [schedule, setSchedule] = useState({}); // 予定表 {dateStr: {id: {type, text}}}
  const [scheduleMonth, setScheduleMonth] = useState(new Date().getMonth());
  const [scheduleYear, setScheduleYear] = useState(new Date().getFullYear());
  const [scheduleDayModal, setScheduleDayModal] = useState(null); // 予定を追加する日
  const [gcalBusy, setGcalBusy] = useState(false); // Google カレンダーに入れている最中
  const [gcalNote, setGcalNote] = useState(null); // { ok, text } ボタンの下に出す結果
  const [newPlanType, setNewPlanType] = useState("shop");
  const [newPlanText, setNewPlanText] = useState("");
  const [requests, setRequests] = useState({});
  const [newName, setNewName] = useState("");
  const [newRank, setNewRank] = useState("キャスト");
  const [editingCast, setEditingCast] = useState(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(true);
  const [detailModal, setDetailModal] = useState(null);
  const [expandedStatCastId, setExpandedStatCastId] = useState(null);
  const [statEditDateStr, setStatEditDateStr] = useState(null);
  const [castLine, setCastLine] = useState({}); // 名前↔LINE対応表
  const [lotteryData, setLotteryData] = useState({}); // 抽選の記録
  // キャストさんのページの鍵(src/staff-lock.js)。null = まだ読んでいない。かかっているあいだ、パスワードは cast ではなく castPw にある
  const [locked, setLocked] = useState(null);
  const [castPw, setCastPw] = useState(null);
  const lockReady = locked !== null && castPw !== null;
  const [lineModal, setLineModal] = useState(null); // LINE送信モーダル
  const [magnumModal, setMagnumModal] = useState(null); // マグナム書き出しの小さい窓 { start, days, code, shop, busy, msg }
  const [lineSending, setLineSending] = useState(false);
  // 以前(1店舗だけの頃)のデータを、このお店に引き継ぐための状態
  const [shopHasData, setShopHasData] = useState(true);
  const [legacyAvailable, setLegacyAvailable] = useState(false);
  const [importing, setImporting] = useState(false);
  const [daySumDateStr, setDaySumDateStr] = useState(null); // その日の合計を見る日

  // Load from Firebase
  useEffect(() => {
    const dataRef = ref(db, `${shopBase}/data`);
    const unsub = onValue(dataRef, (snapshot) => {
      const data = snapshot.val();
      setShopHasData(!!(data && data.cast));
      if (data) {
        if (data.cast) setCast(data.cast);
        if (data.shifts) setShifts(data.shifts);
        if (data.sales) setSales(data.sales);
        if (data.stats) setStats(data.stats);
        if (data.expenses) setExpenses(data.expenses);
        if (data.settings) setSettings((s) => ({ ...s, ...data.settings }));
        if (data.schedule) setSchedule(data.schedule);
      }
      setLoading(false);
    });
    return () => unsub();
  }, []);

  // 希望シフトの読み込み
  useEffect(() => {
    const reqRef = ref(db, `${shopBase}/shiftRequests`);
    const unsub = onValue(reqRef, (snapshot) => {
      setRequests(snapshot.val() || {});
    });
    return () => unsub();
  }, []);

  // LINE対応表(名前↔LINE)の読み込み
  useEffect(() => {
    const clRef = ref(db, `${shopBase}/castLine`);
    const unsub = onValue(clRef, (snapshot) => {
      setCastLine(snapshot.val() || {});
    });
    return () => unsub();
  }, []);

  // キャストさんのページの鍵と、パスワードの読み込み
  useEffect(() => {
    const u1 = onValue(ref(db, `${shopBase}/staffLock`), (s) => setLocked(s.val() === true));
    const u2 = onValue(ref(db, `${shopBase}/castPw`), (s) => setCastPw(s.val() || {}));
    return () => { u1(); u2(); };
  }, []);
  // 鍵をかけたあとに、名簿へパスワードが入ってしまったら(古い画面で保存した・バックアップを戻した)、しまい直す
  useEffect(() => {
    if (!locked || loading) return;
    const heal = healUpdates(cast);
    if (heal) update(ref(db, shopBase), heal).catch(() => {});
  }, [locked, loading, cast]);

  // 抽選の記録を読み込む
  useEffect(() => {
    const lRef = ref(db, `${shopBase}/lottery`);
    const unsub = onValue(lRef, (snapshot) => {
      setLotteryData(snapshot.val() || {});
    });
    return () => unsub();
  }, []);

  const saveToFirebase = (newData) => {
    // 変わった項目だけを書き込む(全体を丸ごと上書きしない)。
    // 2台以上で同時に使っていても、片方の変更がもう片方に消されにくくなる
    update(ref(db, `${shopBase}/data`), newData).then(() => {
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    });
  };

  const updateSchedule = (newSchedule) => { setSchedule(newSchedule); saveToFirebase({ schedule: newSchedule }); };

  // ===== バックアップ / 復元 =====
  // 全データを1つのファイルにまとめて書き出す
  const doBackup = (auto = false) => {
    const backup = {
      _backupVersion: 1,
      _createdAt: new Date().toISOString(),
      cast: locked ? castWithPw(cast, castPw) : cast, // 鍵をかけていても、ファイルの形は、今までと同じ
      shifts, sales, stats, expenses, settings, schedule,
      shiftRequests: requests,
      castLine,
    };
    const pad = (n) => String(n).padStart(2, "0");
    const now = new Date();
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const timeStamp = auto ? `${stamp}_自動` : `${stamp}_${pad(now.getHours())}${pad(now.getMinutes())}`;
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `shiftapp_backup_${timeStamp}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // バックアップファイルを読み込んで復元する
  const doRestore = (file) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      let data;
      try { data = JSON.parse(e.target.result); }
      catch { alert("このファイルは読み込めませんでした。バックアップファイルを選んでください。"); return; }
      if (!data || !data.cast) { alert("バックアップの中身が正しくないようです。"); return; }
      if (!window.confirm("今のデータを、このバックアップの内容で上書きします。よろしいですか?\n(この操作は元に戻せません)")) return;
      // Firebaseの本体データを復元
      const payload = {
        cast: data.cast || [],
        shifts: data.shifts || {},
        sales: data.sales || {},
        stats: data.stats || {},
        expenses: data.expenses || {},
        settings: data.settings || { showConfirmedShifts: true },
        schedule: data.schedule || {},
      };
      // 鍵がかかっているときは、ファイルの中のパスワードを、名簿ではなく、お店だけが読める場所に入れる
      const lockedPart = locked ? lockUpdates({ cast: payload.cast, castPw: {}, castLine: data.castLine || castLine }) : null;
      if (lockedPart) payload.cast = lockedPart["data/cast"];
      set(ref(db, `${shopBase}/data`), payload);
      if (lockedPart) update(ref(db, shopBase), lockedPart);
      if (data.shiftRequests) set(ref(db, `${shopBase}/shiftRequests`), data.shiftRequests);
      if (data.castLine) set(ref(db, `${shopBase}/castLine`), data.castLine);
      alert("復元しました！画面を再読み込みします。");
      setTimeout(() => window.location.reload(), 1200);
    };
    reader.readAsText(file);
  };

  // ===== 以前(1店舗だけの頃)のデータの引き継ぎ =====
  // このお店にまだデータがなく、昔の場所(shiftapp)にデータが残っていて、まだ誰も引き継いでいなければ案内を出す
  useEffect(() => {
    if (loading || shopHasData) { setLegacyAvailable(false); return; }
    let cancelled = false;
    (async () => {
      try {
        const migrated = (await get(ref(db, "config/migratedTo"))).val();
        if (migrated) return;
        const legacyCast = (await get(ref(db, "shiftapp/cast"))).val();
        if (!cancelled && legacyCast) setLegacyAvailable(true);
      } catch (e) { /* 読めなければ案内しない */ }
    })();
    return () => { cancelled = true; };
  }, [loading, shopHasData]);

  const importLegacy = async () => {
    if (importing) return;
    if (!window.confirm("以前のデータ(シフト・売上・経費・設定・希望シフト・LINE対応表・抽選記録)を、このお店に引き継ぎます。よろしいですか?")) return;
    setImporting(true);
    try {
      const [main, reqs, cl, lot] = await Promise.all([
        get(ref(db, "shiftapp")), get(ref(db, "shiftRequests")), get(ref(db, "castLine")), get(ref(db, "lottery")),
      ]);
      const data = main.val() || {};
      const newSettings = { showConfirmedShifts: true, ...(data.settings || {}) };
      // 今までのLINE(LIFF)がそのまま使えるように、LIFF IDを設定に入れておく
      if (!newSettings.liffId) newSettings.liffId = DEFAULT_LIFF_ID;
      // 引き継いだお店(自分のお店)だけ、LINE・Venrey・抽選のフル機能を使える
      newSettings.features = "full";
      const payload = {};
      payload[`${shopBase}/data`] = { ...data, settings: newSettings };
      if (reqs.exists()) payload[`${shopBase}/shiftRequests`] = reqs.val();
      if (cl.exists()) payload[`${shopBase}/castLine`] = cl.val();
      if (lot.exists()) payload[`${shopBase}/lottery`] = lot.val();
      // 昔のURL(shopなし)が、このお店につながるようにする
      payload["config/defaultShopId"] = shopId;
      payload["config/migratedTo"] = shopId;
      await update(ref(db), payload);
      setLegacyAvailable(false);
      alert("引き継ぎました！");
    } catch (e) {
      alert("引き継ぎに失敗しました: " + e);
    } finally {
      setImporting(false);
    }
  };

  // 1日1回、パソコンでアプリを開いたときだけ自動バックアップ(スマホは除外)
  useEffect(() => {
    if (loading || !lockReady) return; // データ読み込み完了後だけ(パスワードも読み終わってから)
    // ログイン済みの管理画面だけで実行する(ログイン前や、キャストの提出画面・閲覧ページでは動かさない)
    if (!isAdminScreen) return;
    // スマホ・タブレットでは自動バックアップしない(保存画面が邪魔になるため)
    const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || ("ontouchstart" in window && window.innerWidth < 1024);
    if (isMobile) return;
    const pad = (n) => String(n).padStart(2, "0");
    const now = new Date();
    const todayKey = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    let last = null;
    try { last = localStorage.getItem("shiftapp_lastAutoBackup"); } catch {}
    if (last !== todayKey && (cast && cast.length > 0)) {
      // 今日まだ自動バックアップしていなければ実行
      setTimeout(() => {
        doBackup(true);
        try { localStorage.setItem("shiftapp_lastAutoBackup", todayKey); } catch {}
      }, 2000);
    }
  }, [loading, lockReady, isAdminScreen]);

  // LINE の送信窓口に渡す、お店のログインの証明(これがないと、窓口は送らない)
  const lineHeaders = async () => ({ "Content-Type": "application/json", Authorization: `Bearer ${await user.getIdToken()}` });

  // アプリを開いたとき、今日の予定を管理者に1日1回だけ自動LINE送信
  useEffect(() => {
    if (loading) return;
    // ログイン済みの管理画面だけで実行する
    // (キャストがLINEから提出画面を開くたびに管理者へ届いてしまうのを防ぐ)
    if (!isAdminScreen) return;
    if (!fullFeatures) return; // LINEを使わないお店では送らない
    try {
      const pad = (n) => String(n).padStart(2, "0");
      const now = new Date();
      const todayKey = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
      let last = null;
      try { last = localStorage.getItem("shiftapp_lastPlanNotify"); } catch {}
      if (last === todayKey) return; // 今日はもう送信済み
      const todayStr = now.toDateString();
      const plans = Object.entries((schedule && schedule[todayStr]) || {});
      if (plans.length === 0) return; // 今日の予定がなければ送らない
      // 送信する前に「今日は送った」と記録する(何度も送るのを防ぐ)
      try { localStorage.setItem("shiftapp_lastPlanNotify", todayKey); } catch {}
      const WD = ["日", "月", "火", "水", "木", "金", "土"];
      const TYPE_EMOJI = { shop: "🏪", cast: "👤", memo: "📝" };
      const lines = [`📅 今日の予定 (${now.getMonth() + 1}/${now.getDate()} ${WD[now.getDay()]})`, ""];
      plans.forEach(([, p]) => { lines.push(`${TYPE_EMOJI[p.type] || "📝"} ${p.text}`); });
      const text = lines.join("\n");
      setTimeout(() => {
        lineHeaders().then((headers) => fetch("/api/send-line", {
          method: "POST",
          headers,
          body: JSON.stringify({ shopId, toAdmin: true, text }),
        })).catch(() => {});
      }, 3000);
    } catch (e) { /* 自動送信の失敗はアプリ本体に影響させない */ }
  }, [loading, isAdminScreen, fullFeatures]);
  // 予定を追加
  const addPlan = (dateStr, type, text) => {
    if (!text.trim()) return;
    const id = "p" + Date.now();
    const newSchedule = { ...schedule, [dateStr]: { ...(schedule[dateStr] || {}), [id]: { type, text: text.trim() } } };
    updateSchedule(newSchedule);
  };
  // メモ帳から、予定をまとめて追加(1回の保存で、全部入れる。足した件数を返す)
  const addMemoPlansToSchedule = (items) => {
    const { schedule: next, added } = addMemoPlans(schedule, items, Date.now());
    if (added > 0) updateSchedule(next);
    return added;
  };
  // 予定を削除
  const removePlan = (dateStr, id) => {
    const day = { ...(schedule[dateStr] || {}) };
    delete day[id];
    const newSchedule = { ...schedule, [dateStr]: day };
    updateSchedule(newSchedule);
  };
  // 予定の種類の見た目
  const PLAN_TYPES = {
    shop: { label: "お店の予定", emoji: "🏪", color: "#FF6B9D", bg: "#FFF0F5" },
    cast: { label: "キャストの予定", emoji: "👤", color: "#9B6DE0", bg: "#F3EDFC" },
    memo: { label: "やること・メモ", emoji: "📝", color: "#E0A800", bg: "#FFF9E5" },
  };
  const planLabel = (k) => (PLAN_TYPES[k] || PLAN_TYPES.memo).label;
  // Google カレンダーの画面で、許可(ログインと書き込みの確認)をもらって、見ている月の予定を、そのまま入れる。
  // 予定ごとに決まった ID を付けるので、直してもう一度押すと、同じ予定が上書きされる。画面(ブラウザ)だけで動き、予定表を、サーバーには送らない。
  const putMonthToGoogle = async () => {
    if (gcalBusy) return;
    const plans = monthPlans(scheduleYear, scheduleMonth, schedule, planLabel);
    if (plans.length === 0) { setGcalNote({ ok: false, text: `${scheduleYear}年${scheduleMonth + 1}月は、予定がありません。` }); return; }
    if (/\bLine\//i.test(navigator.userAgent)) { setGcalNote({ ok: false, text: "LINEの中のブラウザでは、Google のログインができません。Safari や Chrome で、開き直してください。" }); return; }
    if (!GOOGLE_CLIENT_ID) { setGcalNote({ ok: false, text: "Google の設定が、まだです。下の「ファイルで保存」を使ってください。" }); return; }
    setGcalBusy(true);
    setGcalNote({ ok: true, text: GOOGLE_WAIT_TEXT });
    try {
      const token = await requestGoogleToken(); // ボタンを押した直後に、許可の画面を開く(ここまでは、待たない)
      const who = await primaryCalendarName(token).catch(() => "");
      setGcalNote({ ok: true, text: "Google カレンダーに入れています…" });
      const r = await pushPlansToGoogle(plans, token, (...a) => window.fetch(...a), (n, t) => setGcalNote({ ok: true, text: `Google カレンダーに入れています… ${n}/${t}` }));
      const done = r.created + r.updated;
      const where = who ? `（${who} のカレンダー）` : "";
      if (r.failed.length === 0) {
        setGcalNote({ ok: true, text: `${done}件を、Google カレンダーに入れました${where}。新しく ${r.created}件・上書き ${r.updated}件。` });
      } else {
        const f = r.failed[0];
        const why = pushFailText(f);
        setGcalNote({ ok: false, text: `${done}件を入れました${where}。入れられなかった予定が ${r.failed.length + r.skipped}件あります。（理由: ${why}）` });
      }
    } catch (e) {
      setGcalNote({ ok: false, text: googleErrorText(e) });
    } finally {
      setGcalBusy(false);
    }
  };
  // 予定表を開いたら、Google のログイン部品を、先に読み込んでおく(ボタンを押した瞬間に、許可の画面を開けるように)
  useEffect(() => {
    if (tab === "schedule" && GOOGLE_CLIENT_ID) preloadGsi().catch(() => {});
  }, [tab]);
  // 見ている月の予定を、Google カレンダーに取り込めるファイル(.ics)にして保存する(予備。予定表の中身は、自分の端末に保存するだけ)
  const downloadMonthIcs = () => {
    const { text, count } = monthIcs(scheduleYear, scheduleMonth, schedule, planLabel);
    if (count === 0) { window.alert(`${scheduleYear}年${scheduleMonth + 1}月は、予定がありません。`); return; }
    const blob = new Blob([text], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = icsFileName(scheduleYear, scheduleMonth);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const updateCast = (newCast) => { setCast(newCast); saveToFirebase({ cast: newCast }); };
  const updateShifts = (newShifts) => { setShifts(newShifts); saveToFirebase({ shifts: newShifts }); };
  const updateSales = (newSales) => { setSales(newSales); saveToFirebase({ sales: newSales }); };
  const updateStats = (newStats) => { setStats(newStats); saveToFirebase({ stats: newStats }); };
  const updateExpenses = (newExpenses) => { setExpenses(newExpenses); saveToFirebase({ expenses: newExpenses }); };
  const updateSettings = (newSettings) => { setSettings(newSettings); saveToFirebase({ settings: newSettings }); };
  // シフトLINEのお知らせ文だけを、保存する(ほかの設定には、触らない)。空なら項目ごと消えて、これまでの文に戻る
  const saveShiftNotice = (text) => {
    const t = noticeToSave(text);
    return update(ref(db, `${shopBase}/data/settings`), { shiftNotice: t }).then(() => {
      setSettings((s) => { const n = { ...s }; if (t) n.shiftNotice = t; else delete n.shiftNotice; return n; });
    });
  };

  const getExpenseList = (dateStr) => {
    const obj = expenses[dateStr] || {};
    return Object.keys(obj).map((id) => {
      const item = obj[id] || {};
      return { id: id, category: item.category, amount: item.amount };
    });
  };

  const addExpense = (dateStr) => {
    const id = "e" + Date.now();
    const newExpenses = { ...expenses, [dateStr]: { ...(expenses[dateStr] || {}), [id]: { category: "", amount: "" } } };
    updateExpenses(newExpenses);
  };

  const updateExpense = (dateStr, id, patch) => {
    const newExpenses = {
      ...expenses,
      [dateStr]: { ...(expenses[dateStr] || {}), [id]: { ...((expenses[dateStr] || {})[id] || {}), ...patch } },
    };
    updateExpenses(newExpenses);
  };

  const removeExpense = (dateStr, id) => {
    const dayExpenses = { ...(expenses[dateStr] || {}) };
    delete dayExpenses[id];
    updateExpenses({ ...expenses, [dateStr]: dayExpenses });
  };

  // ===== 毎月の支払い(家賃などの固定費)=====
  const recurringList = Object.entries(settings.recurring || {}).map(([id, r]) => ({ id, ...(r || {}) }));
  const addRecurring = () => updateSettings({ ...settings, recurring: { ...(settings.recurring || {}), ["r" + Date.now()]: { name: "", day: "", amount: "" } } });
  const updateRecurring = (id, patch) => updateSettings({ ...settings, recurring: { ...(settings.recurring || {}), [id]: { ...((settings.recurring || {})[id] || {}), ...patch } } });
  const removeRecurring = (id) => { const r = { ...(settings.recurring || {}) }; delete r[id]; updateSettings({ ...settings, recurring: r }); };
  // 支払日まであと何日か(0=今日)
  const daysUntilPay = (day) => {
    const d = Number(day);
    if (!d) return null;
    const now = new Date();
    const today = now.getDate();
    const dim = (y, m) => new Date(y, m + 1, 0).getDate();
    const thisMonthDay = Math.min(d, dim(now.getFullYear(), now.getMonth()));
    if (thisMonthDay >= today) return thisMonthDay - today;
    const ny = now.getMonth() === 11 ? now.getFullYear() + 1 : now.getFullYear();
    const nm = (now.getMonth() + 1) % 12;
    return dim(now.getFullYear(), now.getMonth()) - today + Math.min(d, dim(ny, nm));
  };
  // 今月ぶんが支払い済みか
  const payKey = () => new Date().getFullYear() + "-" + (new Date().getMonth() + 1);
  const isPaidThisMonth = (r) => !!((r.paid || {})[payKey()]);
  // チェックを押したとき: ONにすると経費に自動で足す / OFFにすると足した経費を取り消す
  const togglePaid = (r) => {
    const key = payKey();
    const cur = (r.paid || {})[key];
    let newExpenses = expenses;
    let newPaid = { ...(r.paid || {}) };
    if (cur) {
      // チェックを外す → 自動で足した経費を消す(古いデータで場所が無い場合はそのまま)
      if (cur.d && cur.e && (expenses[cur.d] || {})[cur.e]) {
        const day = { ...(expenses[cur.d] || {}) };
        delete day[cur.e];
        newExpenses = { ...expenses, [cur.d]: day };
      }
      delete newPaid[key];
    } else {
      // チェックを付ける → 支払日(今月)の経費として自動で足す
      const now = new Date();
      const dim = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
      const d = Number(r.day) ? new Date(now.getFullYear(), now.getMonth(), Math.min(Number(r.day), dim)) : now;
      const dateStr = d.toDateString();
      const eid = "e" + Date.now();
      newExpenses = { ...expenses, [dateStr]: { ...(expenses[dateStr] || {}), [eid]: { category: r.name || "固定費", amount: r.amount || "" } } };
      newPaid[key] = { d: dateStr, e: eid };
    }
    const newSettings = { ...settings, recurring: { ...(settings.recurring || {}), [r.id]: { ...((settings.recurring || {})[r.id] || {}), paid: newPaid } } };
    setExpenses(newExpenses);
    setSettings(newSettings);
    saveToFirebase({ expenses: newExpenses, settings: newSettings });
  };
  // お知らせバナーの「経費に追加」ボタン(チェックONと同じ動き)
  const payToExpense = (r) => { togglePaid(r); };

  const getShift = (castId, dateStr) => (shifts[castId] || {})[dateStr] || { status: "off", in: "", out: "" };
  const getStat = (castId, dateStr) => (stats[castId] || {})[dateStr] || { douhan: 0, shimei: 0, drink: 0 };

  const updateShift = (castId, dateStr, patch) => {
    const newShifts = { ...shifts, [castId]: { ...(shifts[castId] || {}), [dateStr]: { ...getShift(castId, dateStr), ...patch } } };
    updateShifts(newShifts);
  };

  const updateStat = (castId, dateStr, patch) => {
    const newStats = { ...stats, [castId]: { ...(stats[castId] || {}), [dateStr]: { ...getStat(castId, dateStr), ...patch } } };
    updateStats(newStats);
  };

  const addCast = () => {
    if (!newName.trim()) return;
    const id = Date.now();
    const newCast = [...cast, { id, name: newName.trim(), rank: newRank }];
    updateCast(newCast);
    setNewName(""); setNewRank("キャスト"); setShowAddForm(false);
  };

  // 「完全に削除」。名簿から外すだけでなく、その女性の出勤・指名と売上・LINE の登録・希望シフト・抽選の記録も、全部、消す(src/cast-remove.js)。
  // 確認を出す。消すものは、1回の update で、まとめて書く(途中までで止まらない)。書けなかったときは、画面を元に戻す
  const removeCast = (id) => {
    const member = cast.find((c) => c.id === id);
    if (!member) return;
    const plan = castRemovalPlan(id, { cast, shifts, stats, requests, castLine, castPw, locked, lottery: lotteryData });
    if (!window.confirm(removeCastConfirm(member.name, plan.counts))) return;
    const before = { cast, shifts, stats };
    setCast(plan.newCast); setShifts(plan.newShifts); setStats(plan.newStats);
    update(ref(db, shopBase), plan.updates).then(() => {
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    }).catch(() => {
      setCast(before.cast); setShifts(before.shifts); setStats(before.stats);
      window.alert("完全に削除できませんでした。通信を確かめて、もう一度おためしください。");
    });
  };
  const passwordOf = (member) => (locked ? pwOf(castPw, member.id) : member.password || "");
  const saveEdit = () => {
    if (!editingCast) return;
    const newCast = cast.map((c) => c.id === editingCast.id ? editingCast : c);
    if (!locked) updateCast(newCast);
    else {
      // 鍵がかかっているあいだは、パスワードを、名簿と別の場所(お店だけが読める)に入れる
      const clean = castWithoutPw(newCast);
      setCast(clean);
      update(ref(db, shopBase), { "data/cast": clean, [`castPw/${editingCast.id}`]: pwToKey(editingCast.password) || null }).then(() => {
        setSaved(true);
        setTimeout(() => setSaved(false), 1500);
      }).catch(() => window.alert("保存できませんでした。通信を確かめて、もう一度おためしください。"));
    }
    setEditingCast(null);
  };
  // キャストの並び順を上下に入れ替える
  const moveCast = (index, dir) => {
    const ni = index + dir;
    if (ni < 0 || ni >= cast.length) return;
    const arr = [...cast];
    const tmp = arr[index]; arr[index] = arr[ni]; arr[ni] = tmp;
    updateCast(arr);
  };

  const formatDate = (d) => `${d.getMonth() + 1}/${d.getDate()}`;
  // その日の売上 = 全キャストの「個人売上 + 雑費」の合計(手入力は廃止、自動計算)
  const dayAutoSales = (dateStr) => cast.reduce((sum, c) => {
    const s = getStat(c.id, dateStr);
    return sum + (Number(s.sales) || 0) + (Number(s.drink) || 0);
  }, 0);
  const weekSales = dates.reduce((sum, d) => sum + dayAutoSales(d.toDateString()), 0);
  const totalStat = (castId, key) => dates.reduce((sum, d) => sum + (Number(getStat(castId, d.toDateString())[key]) || 0), 0);
  const rankColor = (rank) => {
    if (RANK_COLORS[rank]) return RANK_COLORS[rank];
    if (!rank) return "#888";
    // 未登録のランク名は、文字列から自動で色を生成する(同じ名前なら常に同じ色)
    let hash = 0;
    for (let i = 0; i < rank.length; i++) {
      hash = rank.charCodeAt(i) + ((hash << 5) - hash);
    }
    const hue = Math.abs(hash) % 360;
    return `hsl(${hue}, 65%, 55%)`;
  };
  const [shiftView, setShiftView] = useState("week");
  // スマホ表示かどうか(横幅700px未満ならスマホレイアウト)
  const [isMobile, setIsMobile] = useState(typeof window !== "undefined" && window.innerWidth < 700);
  const [mobileDayIdx, setMobileDayIdx] = useState(null); // スマホで選択中の日(null=今日)
  useEffect(() => {
    // スマホで画面幅に合わせて表示するための設定(viewport)
    let meta = document.querySelector('meta[name="viewport"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.setAttribute("name", "viewport");
      document.head.appendChild(meta);
    }
    // minimum-scale=1: ブラウザが、ページを縮めて(画面の右に白い空きができる)表示しないようにする
    meta.setAttribute("content", "width=device-width, initial-scale=1, minimum-scale=1, viewport-fit=cover");
    const onResize = () => setIsMobile(window.innerWidth < 700);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  useEffect(() => {
    // 管理画面を開いている間は、ページの背景を暗くする(ページが縮んだり、はみ出したりしても、白い空きが出ない)
    const prevBody = document.body.style.background;
    const prevHtml = document.documentElement.style.background;
    document.body.style.background = "#0a0a0c";
    document.documentElement.style.background = "#0a0a0c";
    return () => {
      document.body.style.background = prevBody;
      document.documentElement.style.background = prevHtml;
    };
  }, []);
  const [salesView, setSalesView] = useState("week");
  const [rankKey, setRankKey] = useState("shimei");
  const [expensesView, setExpensesView] = useState("week");
  const [summaryMonth, setSummaryMonth] = useState(new Date().getMonth());
  const [summaryYear, setSummaryYear] = useState(new Date().getFullYear());

  const prevMonth = () => {
    if (summaryMonth === 0) { setSummaryMonth(11); setSummaryYear(y => y - 1); }
    else setSummaryMonth(m => m - 1);
  };
  const nextMonth = () => {
    if (summaryMonth === 11) { setSummaryMonth(0); setSummaryYear(y => y + 1); }
    else setSummaryMonth(m => m + 1);
  };

  const daysInMonth = new Date(summaryYear, summaryMonth + 1, 0).getDate();
  const monthDates = Array.from({ length: daysInMonth }, (_, i) => new Date(summaryYear, summaryMonth, i + 1));
  const monthStatTotal = (castId, key) => monthDates.reduce((sum, d) => sum + (Number(getStat(castId, d.toDateString())[key]) || 0), 0);
  // 当日欠勤の月間回数
  const monthKekkinTotal = (castId) => monthDates.reduce((sum, d) => sum + (getShift(castId, d.toDateString()).kekkin ? 1 : 0), 0);
  const STAT_ITEMS = [
    { key: "douhan", label: "本指名", color: "#FF6B6B", emoji: "💖" },
    { key: "shimei", label: "姫指名", color: "#FFC93C", emoji: "⭐" },
    { key: "kekkin", label: "当日欠勤", color: "#FF7A7A", emoji: "🚫" },
  ];

  // 売上をCSVでダウンロードする(Excelでそのまま開けます)
  const exportSalesCSV = (dateList, label) => {
    const pad = (n) => String(n).padStart(2, "0");
    const rows = [["日付", "曜日", "店舗売上", "キャスト名", "キャスト売上", "本指名", "姫指名", "当日欠勤"]];
    let grand = 0;
    dateList.forEach((d) => {
      const dateStr = d.toDateString();
      const ymd = `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
      const youbi = DAYS[(d.getDay() + 6) % 7];
      const shopAmount = dayAutoSales(dateStr);
      grand += shopAmount;
      // その日に数字が入っているキャストだけを書き出す
      const members = cast.filter((c) => {
        const s = getStat(c.id, dateStr);
        return (Number(s.sales) || 0) || (Number(s.douhan) || 0) || (Number(s.shimei) || 0) || (getShift(c.id, dateStr).kekkin ? 1 : 0);
      });
      if (members.length === 0) {
        if (shopAmount) rows.push([ymd, youbi, shopAmount, "", "", "", "", ""]);
        return;
      }
      members.forEach((c, i) => {
        const s = getStat(c.id, dateStr);
        const kekkinFlag = getShift(c.id, dateStr).kekkin ? 1 : 0;
        rows.push([ymd, youbi, i === 0 ? shopAmount : "", c.name, Number(s.sales) || 0, Number(s.douhan) || 0, Number(s.shimei) || 0, kekkinFlag]);
      });
    });
    if (rows.length === 1) {
      alert("この期間に売上データがありません");
      return;
    }
    rows.push([]);
    rows.push(["合計", "", grand, "", "", "", "", ""]);
    const csv = "\uFEFF" + rows.map((r) => r.join(",")).join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `uriage_${label}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // 経費をCSVでダウンロードする(Excelでそのまま開けます)
  const exportExpenseCSV = (dateList, label) => {
    const pad = (n) => String(n).padStart(2, "0");
    const rows = [["日付", "曜日", "費目", "金額"]];
    let grand = 0;
    const byCat = {};
    dateList.forEach((d) => {
      const dateStr = d.toDateString();
      const ymd = `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
      const youbi = DAYS[(d.getDay() + 6) % 7];
      getExpenseList(dateStr).forEach((e) => {
        const amt = Number(e.amount) || 0;
        if (!amt) return;
        const c = (e.category || "").trim() || "費目なし";
        rows.push([ymd, youbi, c, amt]);
        grand += amt;
        byCat[c] = (byCat[c] || 0) + amt;
      });
    });
    if (rows.length === 1) {
      alert("この期間に経費データがありません");
      return;
    }
    rows.push([]);
    rows.push(["■費目べつ合計", "", "", ""]);
    Object.entries(byCat).sort((a, b) => b[1] - a[1]).forEach(([c, amt]) => rows.push(["", "", c, amt]));
    rows.push([]);
    rows.push(["合計", "", "", grand]);
    const csv = "\uFEFF" + rows.map((r) => r.join(",")).join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `keihi_${label}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // シフトをCSVでダウンロードする(キャスト名,日付,開始,終了)
  const exportShiftCSV = (dateList, label) => {
    const pad = (n) => String(n).padStart(2, "0");
    const rows = [["キャスト名", "日付", "開始", "終了"]];
    dateList.forEach((d) => {
      const dateStr = d.toDateString();
      const ymd = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      cast.forEach((c) => {
        const s = getShift(c.id, dateStr);
        if (s.status !== "off" && s.in && s.out) {
          rows.push([c.name, ymd, s.in, s.out]);
        }
      });
    });
    if (rows.length === 1) {
      alert("この期間に出勤データがありません");
      return;
    }
    const csv = "\uFEFF" + rows.map((r) => r.join(",")).join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `shift_${label}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // マグナム書き出し: 出勤を、見本の Excel(シート「スケジュール」)と同じ形で出す(形の決まりは magnum.js)
  const openMagnum = () => {
    const p = loadMagnumPrefs();
    setMagnumModal({ start: magnumYmd(new Date()), days: String(p.days), code: p.code, shop: p.shop, busy: false, msg: "" });
  };
  const runMagnum = async () => {
    const m = magnumModal;
    if (!m || m.busy) return;
    const fail = (msg) => setMagnumModal((x) => (x ? { ...x, msg, busy: false } : x));
    if (isLineBrowser()) return fail("LINEの中のブラウザでは保存できません。パソコン、またはスマホの Safari／Chrome で開き直してください。");
    const code = m.code.trim();
    const shop = m.shop.trim();
    const days = Number(m.days);
    if (!parseYmd(m.start)) return fail("開始日を選んでください。");
    if (!Number.isInteger(days) || days < 1 || days > MAGNUM_MAX_DAYS) return fail(`日数は、1〜${MAGNUM_MAX_DAYS} の数で入れてください。`);
    if (!code) return fail("店舗コードを入れてください。");
    if (!shop) return fail("店舗名を入れてください。");
    const dates = magnumDates(m.start, days);
    const table = magnumTable({ code, shop, cast, dates, getShift });
    if (table.rows.length === 0) return fail("キャストがいません。");
    if (table.workCells === 0) return fail("この期間に出勤データがありません。");
    setMagnumModal((x) => (x ? { ...x, busy: true, msg: "Excelを作っています..." } : x));
    try {
      const mod = await import("exceljs/dist/exceljs.min.js");
      const ExcelJS = mod.default || mod;
      const buf = await buildMagnumXlsx(ExcelJS, table);
      const name = magnumFileName(dates[0].ymd, dates[dates.length - 1].ymd);
      downloadBlob(new Blob([buf], { type: XLSX_MIME }), name);
      saveMagnumPrefs({ code, shop, days });
      setMagnumModal((x) => (x ? { ...x, busy: false, msg: `「${name}」をダウンロードしました（女性${table.rows.length}人・出勤${table.workCells}件）。` } : x));
    } catch (e) {
      fail("Excelを作れませんでした。もう一度お試しください。（" + ((e && e.message) || e) + "）");
    }
  };

  // LINEお知らせ用に書き出す(送信ツールが読み込むファイル)
  // 各キャストの、指定期間のシフト内容(休みも含む)をまとめて出力する
  const exportLineNotify = (dateList, label) => {
    const pad = (n) => String(n).padStart(2, "0");
    const WD = ["日", "月", "火", "水", "木", "金", "土"];
    const list = cast.map((c) => {
      const days = dateList.map((d) => {
        const s = getShift(c.id, d.toDateString());
        const working = s.status !== "off" && s.in && s.out;
        return {
          date: `${d.getMonth() + 1}/${d.getDate()}`,
          weekday: WD[d.getDay()],
          working,
          in: working ? s.in : "",
          out: working ? s.out : "",
        };
      });
      const anyWork = days.some((x) => x.working);
      return { castId: String(c.id), castName: c.name, anyWork, days };
    });
    const out = {
      label,
      periodStart: dateList[0] ? `${dateList[0].getFullYear()}-${pad(dateList[0].getMonth() + 1)}-${pad(dateList[0].getDate())}` : "",
      periodEnd: dateList.length ? `${dateList[dateList.length - 1].getFullYear()}-${pad(dateList[dateList.length - 1].getMonth() + 1)}-${pad(dateList[dateList.length - 1].getDate())}` : "",
      createdAt: Date.now(),
      casts: list,
    };
    const json = JSON.stringify(out, null, 2);
    const blob = new Blob([json], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `line_oshirase_${label}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // 1人ぶんのLINE文面を組み立てる
  // periodLabel は「来週」「9月」など、いつのシフトかを表す言葉
  const buildLineMessage = (castName, days, periodLabel = "来週") => {
    const lines = [];
    lines.push(`${castName}さん、${periodLabel}のシフトが確定しました🌸`);
    if (settings.lotteryEnabled) {
      const base = typeof window !== "undefined" ? window.location.origin : "";
      lines.push("");
      lines.push("🎰 全額雑費無料抽選はこちら");
      lines.push(`${base}/?lottery=1&shop=${shopId}`);
      lines.push("(当たると当日雑費が全額無料に！お一人様1回)");
    }
    lines.push("");
    days.forEach((d) => {
      if (d.state === "ok") lines.push(`${d.date}(${d.weekday}) ${d.in}〜${d.out}`);
      else if (d.state === "partial") lines.push(`${d.date}(${d.weekday}) 出勤（時間は、あとでお知らせします）`);
      else lines.push(`${d.date}(${d.weekday}) 休み`);
    });
    // 1か月ぶんなど日数が多いときは、出勤日数のまとめも入れる
    if (days.length > 14) {
      const workDays = days.filter((d) => d.state !== "off").length;
      lines.push("");
      lines.push(`出勤 ${workDays}日 / 全${days.length}日`);
    }
    lines.push("");
    // お知らせ文: お店が「希望シフト」タブで書いた文(settings.shiftNotice)。空なら、これまでの文(src/shift-notice.js)
    noticeLines(settings).forEach((l) => lines.push(l));
    return lines.join("\n");
  };

  // LINE送信モーダルを開く:今見ている週のシフトを元に、送信対象リストを作る
  const buildLotteryMessage = () => {
    const lines = [];
    lines.push("🎰 全額雑費無料抽選のお知らせ");
    if (settings.lotteryVacancy && settings.lotteryVacancy.trim()) {
      lines.push("");
      lines.push(settings.lotteryVacancy);
    }
    const base = typeof window !== "undefined" ? window.location.origin : "";
    lines.push("");
    lines.push("抽選はこちら👇");
    lines.push(`${base}/?lottery=1&shop=${shopId}`);
    lines.push("(当たると当日雑費が全額無料に！お一人様1回)");
    return lines.join("\n");
  };

  const openLineModal = async (dateList, periodLabel = "来週") => {
    const WD = ["日", "月", "火", "水", "木", "金", "土"];
    // 送信直前に、保存済みの最新シフトをデータベースから読み直す。
    // (時間を入力した直後でも、保存が間に合わずに「休み」で送られるのを防ぐ)
    let latestShifts = shifts;
    try {
      const snap = await get(ref(db, `${shopBase}/data/shifts`));
      if (snap.exists()) latestShifts = snap.val() || {};
    } catch (e) {
      // 読み直しに失敗したら、画面上の今の値をそのまま使う
    }
    const getShiftLatest = (castId, dateStr) =>
      (latestShifts[castId] || {})[dateStr] || { status: "off", in: "", out: "" };
    const rows = cast.map((c) => {
      const days = dateList.map((d) => {
        const s = getShiftLatest(c.id, d.toDateString());
        const state = shiftDayState(s);
        return {
          date: `${d.getMonth() + 1}/${d.getDate()}`,
          weekday: WD[d.getDay()],
          state,
          in: state === "ok" ? s.in : "",
          out: state === "ok" ? s.out : "",
          problem: state === "partial" ? missingTimeText(s) : "", // 時間が足りない日の理由(送る画面の警告に出す)
        };
      });
      const link = castLine[String(c.id)];
      return {
        castId: String(c.id),
        castName: c.name,
        lineUserId: link && link.lineUserId ? link.lineUserId : null,
        registered: !!(link && link.lineUserId),
        days,
        checked: !!(link && link.lineUserId), // 登録済みは初期チェックオン
      };
    });
    setLineModal({ rows, dateList, mode: "shift", periodLabel });
  };

  const openLotteryModal = () => {
    const rows = cast.map((c) => {
      const link = castLine[String(c.id)];
      return {
        castId: String(c.id),
        castName: c.name,
        lineUserId: link && link.lineUserId ? link.lineUserId : null,
        registered: !!(link && link.lineUserId),
        days: [],
        checked: !!(link && link.lineUserId),
      };
    });
    setLineModal({ rows, dateList: [], mode: "lottery" });
  };

  // モーダルの中で個別のチェックを切り替える
  const toggleLineTarget = (castId) => {
    setLineModal((m) => {
      if (!m) return m;
      const rows = m.rows.map((r) => r.castId === castId ? { ...r, checked: !r.checked } : r);
      return { ...m, rows };
    });
  };

  // 1人ぶんの、実際に送る文面(送る前の「文面を見る」と、実際の送信で、同じものを使う)
  const lineTextFor = (r) => (lineModal && lineModal.mode === "lottery" ? buildLotteryMessage() : buildLineMessage(r.castName, r.days, (lineModal && lineModal.periodLabel) || "来週"));

  // 実際にLINE送信する(送信窓口 /api/send-line にお願いする)
  const doSendLine = async () => {
    if (!lineModal) return;
    const targets = lineModal.rows.filter((r) => r.checked && r.registered);
    if (targets.length === 0) {
      alert("送る相手が選ばれていません。");
      return;
    }
    const partialCount = targets.filter((r) => r.days.some((d) => d.state === "partial")).length;
    const warn = partialCount > 0 ? `\n\n⚠ 時間が足りない日がある人が、${partialCount}人います。その日は「出勤（時間は、あとでお知らせします）」と送られます。` : "";
    if (!window.confirm(`${targets.length}人にLINEを送ります。よろしいですか?${warn}`)) return;
    setLineSending(true);
    try {
      const messages = targets.map((r) => ({
        to: r.lineUserId,
        text: lineTextFor(r),
      }));
      const res = await fetch("/api/send-line", {
        method: "POST",
        headers: await lineHeaders(),
        body: JSON.stringify({ shopId, messages }),
      });
      const data = await res.json();
      if (data && data.ok) {
        alert(`送信完了！\n成功 ${data.success}人 / 失敗 ${data.fail}人`);
        setLineModal(null);
      } else {
        alert("送信に失敗しました: " + (data && data.error ? data.error : "不明なエラー"));
      }
    } catch (e) {
      alert("送信中にエラーが起きました: " + e);
    } finally {
      setLineSending(false);
    }
  };

  const openDetail = (castId, dateStr) => setDetailModal({ castId, dateStr });
  const closeDetail = () => setDetailModal(null);

  // 希望シフトを承認 → 実際のシフトに反映
  const approveRequest = (key, req) => {
    const newShifts = { ...shifts };
    newShifts[req.castId] = { ...(newShifts[req.castId] || {}) };
    Object.entries(req.entries || {}).forEach(([dateStr, entry]) => {
      newShifts[req.castId][dateStr] = {
        status: entry.status === "work" ? "work" : "off",
        in: entry.in || "",
        out: entry.out || "",
      };
    });
    setShifts(newShifts);
    saveToFirebase({ shifts: newShifts });
    update(ref(db, `${shopBase}/shiftRequests/${key}`), { status: "approved", pw: null }); // pw = 本人の確かめに使ったパスワード。もう要らない
  };

  const rejectRequest = (key) => {
    update(ref(db, `${shopBase}/shiftRequests/${key}`), { status: "rejected", pw: null });
  };

  const deleteRequest = (key) => {
    remove(ref(db, `${shopBase}/shiftRequests/${key}`));
  };

  const pendingRequests = Object.entries(requests || {})
    .filter(([, r]) => r.status === "pending" || r.status === "approved")
    .sort((a, b) => (b[1].createdAt || 0) - (a[1].createdAt || 0));

  if (loading) return (
    <div style={{ fontFamily: "'Segoe UI','Noto Sans JP',sans-serif", minHeight: "100vh", ...DARK_LINE_BG, display: "flex", alignItems: "center", justifyContent: "center", flexDirection: "column", gap: 12 }}>
      <div style={{ fontSize: 40 }}>🌸</div>
      <div style={{ color: "#D4789F", fontWeight: 700 }}>読み込み中...</div>
    </div>
  );

  return (
    <div style={{ fontFamily: "'Segoe UI','Noto Sans JP',sans-serif", minHeight: "100vh", ...DARK_LINE_BG, color: "#5C3344" }}>
      <div style={{ background: "linear-gradient(135deg, #FFD1E3 0%, #FFB6D5 100%)", padding: "20px 24px 0", boxShadow: "0 2px 20px rgba(255,182,213,0.4)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 16 }}>
          <div style={{ width: 38, height: 38, borderRadius: 12, background: "linear-gradient(135deg, #FF8FAB, #FFB6D5)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20 }}>🌸</div>
          <div style={{ flex: 1 }}>
            <div style={{ color: "#5C3344", fontWeight: 700, fontSize: 20, letterSpacing: 2 }}>キャスト管理</div>
            <div style={{ color: "#D4789F", fontSize: 12 }}>在籍 {cast.length}名</div>
          </div>
          {saved && <div style={{ background: "#6BCB77", color: "#fff", borderRadius: 20, padding: "4px 14px", fontSize: 12, fontWeight: 700 }}>☁️ 保存済み</div>}
          <button
            onClick={() => { if (window.confirm("ログアウトしますか?")) signOut(auth); }}
            title={user.email || ""}
            style={{ background: "rgba(255,255,255,0.7)", border: "none", borderRadius: 20, padding: "6px 12px", fontSize: 12, fontWeight: 700, color: "#D4789F", cursor: "pointer" }}
          >
            ログアウト
          </button>
        </div>
        <TabMenu
          compact={isMobile}
          current={tab}
          onSelect={setTab}
          tabs={[
            { id: "shift", label: "シフト" },
            { id: "sales", label: "売上" },
            { id: "expenses", label: "経費" },
            { id: "summary", label: "集計" },
            { id: "schedule", label: "予定表" },
            { id: "cast", label: "キャスト" },
            { id: "interview", label: "面接" },
            { id: "commission", label: "報酬" },
            { id: "requests", label: "希望シフト", badge: pendingRequests.filter(([, r]) => r.status === "pending").length },
          ]}
        />
      </div>

      <div style={{ padding: "20px 16px", maxWidth: 1000, margin: "0 auto" }}>
        <MemoPad path={`${shopBase}/memo`} schedule={schedule} onAddPlans={addMemoPlansToSchedule} />
        {/* 以前のデータの引き継ぎ案内 */}
        {legacyAvailable && (
          <div style={{ background: "#FFF7E0", border: "2px solid #FFD666", borderRadius: 12, padding: "12px 16px", marginBottom: 16, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: "#8a6d1a", lineHeight: 1.6 }}>
              以前のデータ(シフト・売上・経費など)が見つかりました。このお店に引き継ぎますか?
            </div>
            <button onClick={importLegacy} disabled={importing} style={{ background: "linear-gradient(135deg, #FFC93C, #F5A623)", color: "#fff", border: "none", borderRadius: 10, padding: "10px 18px", fontWeight: 800, fontSize: 13, cursor: "pointer", flexShrink: 0 }}>
              {importing ? "引き継ぎ中..." : "📦 以前のデータを引き継ぐ"}
            </button>
          </div>
        )}
        {/* 支払日のお知らせ(3日前から表示) */}
        {(() => {
          const upcoming = recurringList
            .map((r) => ({ ...r, left: daysUntilPay(r.day) }))
            .filter((r) => r.name && r.left != null && r.left <= 3 && !isPaidThisMonth(r))
            .sort((a, b) => a.left - b.left);
          if (!upcoming.length) return null;
          return (
            <div style={{ marginBottom: 16 }}>
              {upcoming.map((r) => (
                <div key={r.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, background: r.left === 0 ? "linear-gradient(135deg, #FF8FAB, #FF6B9D)" : "#FFF7E0", border: r.left === 0 ? "none" : "1.5px solid #FFC93C", borderRadius: 12, padding: "10px 14px", marginBottom: 8, boxShadow: r.left === 0 ? "0 4px 12px rgba(255,107,157,0.35)" : "none" }}>
                  <div style={{ fontSize: 13, fontWeight: 800, color: r.left === 0 ? "#fff" : "#8a6d1a" }}>
                    {r.left === 0 ? `🔔 今日は「${r.name}」の支払日です!` : `📅 「${r.name}」の支払日(${r.day}日)まで あと${r.left}日`}
                    {r.amount && <span style={{ marginLeft: 8, fontWeight: 700 }}>{formatYen(Number(r.amount) || 0)}</span>}
                  </div>
                  {r.left === 0 && (
                    <button onClick={() => payToExpense(r)} style={{ flexShrink: 0, background: "#fff", border: "none", borderRadius: 8, padding: "6px 10px", fontSize: 12, fontWeight: 800, color: "#FF6B9D", cursor: "pointer" }}>経費に追加</button>
                  )}
                </div>
              ))}
            </div>
          );
        })()}
        {tab === "shift" && (
          <div>
            {(() => {
              // 今日から7日間で、予定がある日だけ集める
              const today = new Date();
              today.setHours(0, 0, 0, 0);
              const WD = ["日", "月", "火", "水", "木", "金", "土"];
              const upcoming = [];
              for (let i = 0; i < 7; i++) {
                const d = new Date(today);
                d.setDate(today.getDate() + i);
                const ds = d.toDateString();
                const plans = Object.entries(schedule[ds] || {});
                if (plans.length > 0) upcoming.push({ d, ds, plans });
              }
              if (upcoming.length === 0) return null;
              return (
                <div style={{ background: "linear-gradient(135deg, #FFF8FB, #FFF0F5)", border: "2px solid #FFD9E8", borderRadius: 14, padding: 14, marginBottom: 16 }}>
                  <div style={{ fontWeight: 800, fontSize: 14, color: "#FF6B9D", marginBottom: 10, display: "flex", alignItems: "center", gap: 6 }}>📅 これからの予定(7日間)</div>
                  {upcoming.map(({ d, ds, plans }) => {
                    const isToday = d.getTime() === today.getTime();
                    if (isToday) {
                      // 今日の予定は大きく目立たせる
                      return (
                        <div key={ds} onClick={() => { setTab("schedule"); setScheduleDayModal(ds); setScheduleMonth(d.getMonth()); setScheduleYear(d.getFullYear()); }} style={{ background: "linear-gradient(135deg, #FF8FAB, #FF6B9D)", borderRadius: 12, padding: "14px 16px", marginBottom: 10, cursor: "pointer", boxShadow: "0 4px 12px rgba(255,107,157,0.35)" }}>
                          <div style={{ color: "#fff", fontWeight: 800, fontSize: 17, marginBottom: 8, display: "flex", alignItems: "center", gap: 8 }}>
                            <span style={{ background: "#fff", color: "#FF6B9D", borderRadius: 8, padding: "3px 12px", fontSize: 15 }}>今日</span>
                            {d.getMonth() + 1}/{d.getDate()}({WD[d.getDay()]})
                          </div>
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                            {plans.map(([id, p]) => {
                              const t = PLAN_TYPES[p.type] || PLAN_TYPES.memo;
                              return (
                                <span key={id} style={{ background: "#fff", color: t.color, borderRadius: 8, padding: "6px 12px", fontSize: 14, fontWeight: 700 }}>{t.emoji}{p.text}</span>
                              );
                            })}
                          </div>
                        </div>
                      );
                    }
                    return (
                      <div key={ds} onClick={() => { setTab("schedule"); setScheduleDayModal(ds); setScheduleMonth(d.getMonth()); setScheduleYear(d.getFullYear()); }} style={{ display: "flex", gap: 10, padding: "6px 0", borderBottom: "1px solid #FFE4EF", cursor: "pointer", alignItems: "flex-start" }}>
                        <div style={{ minWidth: 52, fontWeight: 700, fontSize: 12, color: "#5C3344", padding: "2px 0", textAlign: "center" }}>
                          {`${d.getMonth() + 1}/${d.getDate()}(${WD[d.getDay()]})`}
                        </div>
                        <div style={{ flex: 1, display: "flex", flexWrap: "wrap", gap: 4 }}>
                          {plans.map(([id, p]) => {
                            const t = PLAN_TYPES[p.type] || PLAN_TYPES.memo;
                            return (
                              <span key={id} style={{ background: t.bg, color: t.color, borderRadius: 6, padding: "2px 8px", fontSize: 11, fontWeight: 600 }}>{t.emoji}{p.text}</span>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
            <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
              {[{ id: "week", label: "週間" }, { id: "month", label: "月間" }].map((v) => (
                <button key={v.id} onClick={() => setShiftView(v.id)} style={{ flex: 1, padding: "10px 0", border: "none", borderRadius: 10, fontWeight: 700, fontSize: 14, cursor: "pointer", background: shiftView === v.id ? "linear-gradient(135deg, #FFB6D5, #FF8FAB)" : "#fff", color: shiftView === v.id ? "#fff" : "#D4789F", boxShadow: shiftView === v.id ? "0 2px 8px rgba(255,107,157,0.3)" : "none" }}>
                  {v.label}
                </button>
              ))}
            </div>

            {shiftView === "week" && (
            <div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
              <button onClick={() => setWeekOffset((w) => w - 1)} style={{ background: "#fff", border: "1px solid #FFD9E8", borderRadius: 8, padding: "8px 16px", cursor: "pointer", fontWeight: 600, color: "#FF6B9D" }}>← 前週</button>
              <div style={{ fontWeight: 700, fontSize: 15 }}>{formatDate(dates[0])} 〜 {formatDate(dates[6])}</div>
              <button onClick={() => setWeekOffset((w) => w + 1)} style={{ background: "#fff", border: "1px solid #FFD9E8", borderRadius: 8, padding: "8px 16px", cursor: "pointer", fontWeight: 600, color: "#FF6B9D" }}>次週 →</button>
            </div>
            <div style={{ textAlign: "right", marginBottom: 12, display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
              <button onClick={() => { const pad = (n) => String(n).padStart(2, "0"); const l = `${dates[0].getFullYear()}-${pad(dates[0].getMonth() + 1)}-${pad(dates[0].getDate())}`; exportShiftCSV(dates, l); }} style={{ background: "linear-gradient(135deg, #7ED9A7, #4CBF87)", border: "none", borderRadius: 8, padding: "8px 16px", cursor: "pointer", fontWeight: 700, fontSize: 13, color: "#fff", boxShadow: "0 2px 8px rgba(76,191,135,0.3)" }}>📥 この週をCSV書き出し</button>
              {fullFeatures && <button onClick={() => { const pad = (n) => String(n).padStart(2, "0"); const l = `${dates[0].getFullYear()}-${pad(dates[0].getMonth() + 1)}-${pad(dates[0].getDate())}`; exportShiftCSV(dates, l); }} style={{ background: "linear-gradient(135deg, #C9A0FF, #9B6DE0)", border: "none", borderRadius: 8, padding: "8px 16px", cursor: "pointer", fontWeight: 700, fontSize: 13, color: "#fff", boxShadow: "0 2px 8px rgba(155,109,224,0.3)" }}>🔄 Venrey用に書き出し</button>}
              {fullFeatures && <button onClick={openMagnum} style={{ background: "linear-gradient(135deg, #FFB26B, #F07C2A)", border: "none", borderRadius: 8, padding: "8px 16px", cursor: "pointer", fontWeight: 700, fontSize: 13, color: "#fff", boxShadow: "0 2px 8px rgba(240,124,42,0.3)" }}>📊 マグナム書き出し</button>}
              {fullFeatures && <button onClick={() => openLineModal(dates)} style={{ background: "linear-gradient(135deg, #06C755, #04A544)", border: "none", borderRadius: 8, padding: "8px 16px", cursor: "pointer", fontWeight: 700, fontSize: 13, color: "#fff", boxShadow: "0 2px 8px rgba(6,199,85,0.3)" }}>📩 LINEで送信</button>}
            </div>

            <ShiftLegend />

            {/* ===== スマホ用レイアウト:今日(選択日)を大きく表示 ===== */}
            {isMobile && (() => {
              const todayIdx = dates.findIndex((d) => d.toDateString() === new Date().toDateString());
              const selIdx = mobileDayIdx != null ? mobileDayIdx : todayIdx >= 0 ? todayIdx : 0;
              const selDate = dates[selIdx] || dates[0];
              const selStr = selDate.toDateString();
              const isTodaySel = selDate.toDateString() === new Date().toDateString();
              const sorted = [...cast].sort((a, b) => {
                const sa = getShift(a.id, selStr); const sb = getShift(b.id, selStr);
                if ((sa.status === "off") !== (sb.status === "off")) return sa.status === "off" ? 1 : -1;
                return (sa.in || "99:99").localeCompare(sb.in || "99:99");
              });
              const workingCount = cast.filter((c) => getShift(c.id, selStr).status !== "off").length;
              return (
                <div>
                  {/* 日付えらびボタン(横一列) */}
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 4, marginBottom: 12 }}>
                    {dates.map((d, i) => {
                      const isT = d.toDateString() === new Date().toDateString();
                      const isSel = i === selIdx;
                      const cnt = cast.filter((c) => getShift(c.id, d.toDateString()).status !== "off").length;
                      return (
                        <button key={i} onClick={() => setMobileDayIdx(i)} style={{ border: isSel ? "2px solid #FF6B9D" : isT ? "1.5px solid #FFC93C" : "1.5px solid #FFD9E8", borderRadius: 10, padding: "5px 0", background: isSel ? "linear-gradient(135deg, #FFB6D5, #FF8FAB)" : "#fff", cursor: "pointer" }}>
                          <div style={{ fontSize: 9, fontWeight: 700, color: isSel ? "#fff" : i >= 5 ? "#FF4D8D" : "#D4789F" }}>{DAYS[i]}</div>
                          <div style={{ fontSize: 12, fontWeight: 800, color: isSel ? "#fff" : isT ? "#FFC93C" : "#5C3344" }}>{d.getDate()}</div>
                          <div style={{ fontSize: 8, color: isSel ? "#FFE3EF" : "#D4789F" }}>{cnt}名</div>
                        </button>
                      );
                    })}
                  </div>
                  {/* 選択した日の大きなカード */}
                  <div style={{ background: "#fff", borderRadius: 16, border: isTodaySel ? "3px solid #FFC93C" : "2px solid #FFD9E8", boxShadow: isTodaySel ? "0 4px 20px rgba(255,201,60,0.4)" : "0 4px 16px rgba(255,107,157,0.15)", padding: "14px 12px", marginBottom: 16 }}>
                    <div style={{ textAlign: "center", marginBottom: 12, background: isTodaySel ? "linear-gradient(135deg, #FFF3D0, #FFE9A8)" : "transparent", borderRadius: 12, padding: isTodaySel ? "10px 0" : "0" }}>
                      {isTodaySel && <div style={{ display: "inline-block", background: "linear-gradient(135deg, #FFC93C, #FFB03C)", color: "#fff", borderRadius: 20, padding: "4px 16px", fontSize: 13, fontWeight: 800, marginBottom: 6 }}>★ 本日のシフト ★</div>}
                      <div>
                        <span style={{ fontSize: 26, fontWeight: 800, color: isTodaySel ? "#E0930A" : "#5C3344", verticalAlign: "middle" }}>{formatDate(selDate)}</span>
                        <span style={{ fontSize: 15, fontWeight: 700, color: selIdx >= 5 ? "#FF4D8D" : "#D4789F", marginLeft: 6, verticalAlign: "middle" }}>({DAYS[selIdx]})</span>
                      </div>
                      <div style={{ fontSize: 13, color: isTodaySel ? "#C97F0A" : "#D4789F", marginTop: 4, fontWeight: 700 }}>出勤 {workingCount}名</div>
                    </div>
                    {sorted.map((member) => {
                      const s = getShift(member.id, selStr);
                      const isOff = s.status === "off";
                      const hours = calcHours(s.in, s.out);
                      const stat = getStat(member.id, selStr);
                      const kind = isOff ? null : shiftKindOf(s.in);
                      return (
                        <div key={member.id} style={{ borderRadius: 12, border: isOff ? "1.5px solid #f0f0f0" : kind ? `1.5px solid ${kind.border}` : `1.5px solid ${rankColor(member.rank)}55`, boxShadow: kind ? `inset 6px 0 0 ${kind.color}` : "none", background: isOff ? "#fafafa" : kind ? kind.bg : "#FFF5F8", padding: "8px 10px", marginBottom: 8 }}>
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontWeight: 800, fontSize: isOff ? 13 : 17, color: isOff ? "#bbb" : "#5C3344", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{kind && <ShiftBadge kind={kind} big />}{member.name}</div>
                              <div style={{ fontSize: 10, fontWeight: 700, color: isOff ? "#ccc" : rankColor(member.rank) }}>{member.rank}</div>
                            </div>
                            <button onClick={() => updateShift(member.id, selStr, { status: isOff ? "work" : "off" })} style={{ border: "none", borderRadius: 8, padding: "8px 14px", fontSize: 13, fontWeight: 800, cursor: "pointer", background: isOff ? "#f0f0f0" : kind ? kind.btn : "linear-gradient(135deg, #FF8FAB, #FF6B9D)", color: isOff ? "#bbb" : "#fff", flexShrink: 0 }}>{isOff ? "休み" : "出勤"}</button>
                          </div>
                          {!isOff && (
                            <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
                              <div style={{ width: 108 }}><TimeSelect value={s.in || ""} onChange={(v) => updateShift(member.id, selStr, { in: v })} style={{ fontSize: 14, padding: "6px 2px", minWidth: 0 }} /></div>
                              <span style={{ color: "#D4789F", fontWeight: 700 }}>〜</span>
                              <div style={{ width: 108 }}><TimeSelect value={s.out || ""} onChange={(v) => updateShift(member.id, selStr, { out: v })} style={{ fontSize: 14, padding: "6px 2px", minWidth: 0 }} /></div>
                              {hours && <span style={{ fontSize: 12, color: "#D4789F", fontWeight: 700 }}>{hours}h</span>}
                              <button onClick={() => openDetail(member.id, selStr)} style={{ background: "rgba(255,199,60,0.15)", border: "1px solid rgba(255,199,60,0.3)", borderRadius: 8, padding: "6px 8px", fontSize: 11, color: "#FFC93C", cursor: "pointer", fontWeight: 700, marginLeft: "auto" }}>本{stat.douhan} 姫{stat.shimei}</button>
                            </div>
                          )}
                          {!isOff && (
                            <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
                              <button onClick={() => updateShift(member.id, selStr, { kekkin: !s.kekkin })} style={{ border: s.kekkin ? "none" : "1px solid #FFD0D0", borderRadius: 8, padding: "5px 10px", fontSize: 11, fontWeight: 800, cursor: "pointer", background: s.kekkin ? "linear-gradient(135deg, #FF7A7A, #FF5252)" : "#fff", color: s.kekkin ? "#fff" : "#FF8A8A" }}>{s.kekkin ? "🚫 当日欠勤(取消)" : "🚫 当日欠勤"}</button>
                            </div>
                          )}
                          {!isOff && (
                            <div style={{ marginTop: 6 }}>
                              <MemoInput value={s.memo || ""} onSave={(v) => updateShift(member.id, selStr, { memo: v })} placeholder="📝 メモ" style={{ fontSize: 12, padding: "6px 8px", borderRadius: 8 }} />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            {!isMobile && (<>
            {/* Daily cast cards */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 6, marginBottom: 16 }}>
              {dates.map((d, i) => {
                const dateStr = d.toDateString();
                const isToday = d.toDateString() === new Date().toDateString();
                const isWeekend = i >= 5;
                const workingCast = cast.filter((c) => getShift(c.id, dateStr).status !== "off")
                  .sort((a, b) => (getShift(a.id, dateStr).in || "99:99").localeCompare(getShift(b.id, dateStr).in || "99:99"));
                return (
                  <div key={i} style={{ background: isToday ? "linear-gradient(135deg, #FFF3D0, #FFE9A8)" : "#fff", borderRadius: 10, padding: "8px 6px", border: isToday ? "2.5px solid #FFC93C" : "1.5px solid #FFD9E8", minHeight: 80, boxShadow: isToday ? "0 3px 10px rgba(255,201,60,0.4)" : "none" }}>
                    <div style={{ textAlign: "center", marginBottom: 6 }}>
                      {isToday && <div style={{ background: "linear-gradient(135deg, #FFC93C, #FFB03C)", color: "#fff", borderRadius: 10, padding: "1px 0", fontSize: 9, fontWeight: 800, marginBottom: 2 }}>今日</div>}
                      <div style={{ fontSize: 10, fontWeight: 700, color: isWeekend ? "#FF4D8D" : "#D4789F" }}>{DAYS[i]}</div>
                      <div style={{ fontSize: 12, fontWeight: 800, color: isToday ? "#E0930A" : isWeekend ? "#FF4D8D" : "#5C3344" }}>{formatDate(d)}</div>
                      <div style={{ fontSize: 10, color: "#D4789F" }}>{workingCast.length}名</div>
                    </div>
                    {workingCast.length === 0 ? <div style={{ textAlign: "center", fontSize: 9, color: "#FFB6D5" }}>なし</div>
                      : workingCast.map((c) => {
                        const isRoom = c.name.includes("部屋空き") || (c.name.includes("部屋") && c.name.includes("空"));
                        const kind = isRoom ? null : shiftKindOf(getShift(c.id, dateStr).in);
                        return (
                        <div key={c.id} style={{ background: isRoom ? "#DDF0FF" : kind ? kind.bg : `${rankColor(c.rank)}22`, borderRadius: 5, padding: "2px 4px", border: isRoom ? "1px solid #8CC5EE" : kind ? `1px solid ${kind.border}` : `1px solid ${rankColor(c.rank)}44`, marginBottom: 2 }}>
                          <div style={{ fontSize: 10, fontWeight: 700, color: isRoom ? "#2F80C4" : "#5C3344", textAlign: "center", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{isRoom ? "🏠 " : ""}{c.name}</div>
                          {getShift(c.id, dateStr).in && <div style={{ fontSize: 9, color: isRoom ? "#5AA9E0" : kind ? kind.color : "#D4789F", fontWeight: kind ? 700 : 400, textAlign: "center", whiteSpace: "nowrap" }}>{getShift(c.id, dateStr).in}{getShift(c.id, dateStr).out ? ` — ${getShift(c.id, dateStr).out}` : ""}</div>}
                      {!isRoom && shiftDayState(getShift(c.id, dateStr)) === "partial" && <div style={{ fontSize: 9, fontWeight: 800, color: "#D32F2F", textAlign: "center", lineHeight: 1.25 }} title="LINEには「時間は、あとでお知らせします」と送られます">⚠ 時間が足りません</div>}
                          {getShift(c.id, dateStr).memo && <div style={{ fontSize: 8, color: "#B8860B", textAlign: "center", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={getShift(c.id, dateStr).memo}>📝{getShift(c.id, dateStr).memo}</div>}
                        </div>
                        );
                      })}
                  </div>
                );
              })}
            </div>

            <div style={{ overflowX: "auto", WebkitOverflowScrolling: "touch" }}>
            <div style={{ background: "#fff", borderRadius: 14, overflow: "hidden", boxShadow: "0 2px 12px rgba(255,107,157,0.12)", minWidth: 640 }}>
              <div style={{ display: "grid", gridTemplateColumns: "100px repeat(7, 1fr)", background: "#FFF0F5", borderBottom: "2px solid #FFD9E8" }}>
                <div style={{ padding: "12px", fontWeight: 700, fontSize: 11, color: "#D4789F" }}>キャスト</div>
                {dates.map((d, i) => {
                  const isToday = d.toDateString() === new Date().toDateString();
                  const isWeekend = i >= 5;
                  return (
                    <div key={i} style={{ padding: "8px 2px", textAlign: "center", borderLeft: "1px solid #FFD9E8" }}>
                      <div style={{ fontSize: 10, color: isWeekend ? "#FF4D8D" : "#D4789F", fontWeight: 600 }}>{DAYS[i]}</div>
                      <div style={{ fontSize: 13, fontWeight: 700, color: isToday ? "#FFC93C" : isWeekend ? "#FF4D8D" : "#5C3344", background: isToday ? "rgba(255,199,60,0.15)" : "transparent", borderRadius: 6 }}>{formatDate(d)}</div>
                    </div>
                  );
                })}
              </div>

              {[...cast].sort((a, b) => {
                const today = new Date().toDateString();
                const refDate = dates.find(d => d.toDateString() === today) ? today : dates[0].toDateString();
                const sa = getShift(a.id, refDate); const sb = getShift(b.id, refDate);
                if (sa.status === "off" !== sb.status === "off") return sa.status === "off" ? 1 : -1;
                return (sa.in || "99:99").localeCompare(sb.in || "99:99");
              }).map((member, mi) => {
                const isRoom = member.name.includes("部屋空き") || member.name.includes("部屋") && member.name.includes("空");
                return (
                <div key={member.id} style={{ borderBottom: mi < cast.length - 1 ? "1px solid #FFF0F5" : "none", background: isRoom ? "#EAF6FF" : "transparent" }}>
                  <div style={{ display: "grid", gridTemplateColumns: "100px repeat(7, 1fr)" }}>
                    <div style={{ padding: "8px 10px", display: "flex", flexDirection: "column", justifyContent: "center" }}>
                      <div style={{ fontWeight: 700, fontSize: 12, color: isRoom ? "#2F80C4" : "#5C3344" }}>{isRoom ? "🏠 " : ""}{member.name}</div>
                      <div style={{ fontSize: 10, fontWeight: 700, color: isRoom ? "#5AA9E0" : rankColor(member.rank) }}>{isRoom ? "空き部屋" : member.rank}</div>
                    </div>
                    {dates.map((d, di) => {
                      const dateStr = d.toDateString();
                      const s = getShift(member.id, dateStr);
                      const isOff = s.status === "off";
                      const hours = calcHours(s.in, s.out);
                      const stat = getStat(member.id, dateStr);
                      const kind = isOff || isRoom ? null : shiftKindOf(s.in);
                      return (
                        <div key={di} style={{ padding: "5px 3px", borderLeft: "1px solid #FFD9E8", background: isOff ? "transparent" : kind ? kind.bg : "#FFF5F8" }}>
                          <button onClick={() => updateShift(member.id, dateStr, { status: isOff ? "work" : "off" })} style={{ width: "100%", border: "none", borderRadius: 6, padding: "3px 0", fontSize: 11, fontWeight: 700, cursor: "pointer", background: isOff ? "#f0f0f0" : kind ? kind.btn : "linear-gradient(135deg, #FF8FAB, #FF6B9D)", color: isOff ? "#bbb" : "#fff", marginBottom: 3 }}>
                            {isOff ? "休み" : "出勤"}
                          </button>
                          {!isOff && (
                            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                              <TimeSelect value={s.in || ""} onChange={(v) => updateShift(member.id, dateStr, { in: v })} style={{ width: "100%" }} />
                              <TimeSelect value={s.out || ""} onChange={(v) => updateShift(member.id, dateStr, { out: v })} style={{ width: "100%" }} />
                              {(hours || kind) && <div style={{ textAlign: "center", fontSize: 9, color: kind ? kind.color : "#D4789F", fontWeight: kind ? 700 : 400 }}>{kind && <ShiftBadge kind={kind} />}{hours && `${hours}h`}</div>}
                              <button onClick={() => openDetail(member.id, dateStr)} style={{ background: "rgba(255,199,60,0.15)", border: "1px solid rgba(255,199,60,0.3)", borderRadius: 5, padding: "2px 0", fontSize: 9, color: "#FFC93C", cursor: "pointer", fontWeight: 700 }}>
                                本{stat.douhan} 姫{stat.shimei}
                              </button>
                              <button onClick={() => updateShift(member.id, dateStr, { aki: !s.aki })} style={{ border: "none", borderRadius: 5, padding: "3px 0", fontSize: 9, fontWeight: 800, cursor: "pointer", background: s.aki ? "linear-gradient(135deg, #4CD98A, #2FB56A)" : "#EAF7EF", color: s.aki ? "#fff" : "#2FB56A" }}>
                                {s.aki ? "🟢空きあり" : "⚪空き"}
                              </button>
                              <MemoInput value={s.memo || ""} onSave={(v) => updateShift(member.id, dateStr, { memo: v })} />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
                );
              })}

              <div style={{ display: "grid", gridTemplateColumns: "100px repeat(7, 1fr)", background: "#FFF0F5", borderTop: "2px solid #FFD9E8" }}>
                <div style={{ padding: "10px 10px", fontWeight: 700, fontSize: 11, color: "#D4789F", display: "flex", alignItems: "center" }}>出勤数</div>
                {dates.map((d, di) => {
                  const working = cast.filter((c) => getShift(c.id, d.toDateString()).status !== "off").length;
                  return (
                    <div key={di} style={{ padding: "8px 4px", borderLeft: "1px solid #FFD9E8", textAlign: "center" }}>
                      <div style={{ fontWeight: 800, fontSize: 16, color: working === 0 ? "#FF6B6B" : "#FF6B9D" }}>{working}</div>
                      <div style={{ fontSize: 10, color: "#FFB6D5" }}>名</div>
                    </div>
                  );
                })}
              </div>
            </div>
            </div>
            </>)}
            </div>
            )}

            {shiftView === "month" && (
              <div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
                  <button onClick={prevMonth} style={{ background: "#fff", border: "1px solid #FFD9E8", borderRadius: 8, padding: "8px 16px", cursor: "pointer", fontWeight: 600, color: "#FF6B9D" }}>← 前月</button>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>{summaryYear}年{summaryMonth + 1}月</div>
                  <button onClick={nextMonth} style={{ background: "#fff", border: "1px solid #FFD9E8", borderRadius: 8, padding: "8px 16px", cursor: "pointer", fontWeight: 600, color: "#FF6B9D" }}>次月 →</button>
                </div>
                <div style={{ textAlign: "right", marginBottom: 12, display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
                  <button onClick={() => exportShiftCSV(monthDates, `${summaryYear}-${String(summaryMonth + 1).padStart(2, "0")}`)} style={{ background: "linear-gradient(135deg, #7ED9A7, #4CBF87)", border: "none", borderRadius: 8, padding: "8px 16px", cursor: "pointer", fontWeight: 700, fontSize: 13, color: "#fff", boxShadow: "0 2px 8px rgba(76,191,135,0.3)" }}>📥 この月をCSV書き出し</button>
                  {fullFeatures && <button onClick={() => openLineModal(monthDates, `${summaryMonth + 1}月`)} style={{ background: "linear-gradient(135deg, #06C755, #04A544)", border: "none", borderRadius: 8, padding: "8px 16px", cursor: "pointer", fontWeight: 700, fontSize: 13, color: "#fff", boxShadow: "0 2px 8px rgba(6,199,85,0.3)" }}>📩 この月をLINEで送信</button>}
                </div>
                <ShiftLegend />
                {monthDates.map((d, i) => {
                  const dateStr = d.toDateString();
                  const isToday = d.toDateString() === new Date().toDateString();
                  const isWeekend = d.getDay() === 0 || d.getDay() === 6;
                  const dayLabel = ["日", "月", "火", "水", "木", "金", "土"][d.getDay()];
                  const working = cast.filter((c) => getShift(c.id, dateStr).status !== "off").length;
                  return (
                    <div key={i} style={{ background: "#fff", borderRadius: 12, padding: "10px 14px", marginBottom: 8, border: isToday ? "2px solid #FFC93C" : "2px solid transparent" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
                        <div style={{ fontWeight: 700, fontSize: 12, color: isWeekend ? "#FF4D8D" : "#D4789F" }}>{dayLabel}</div>
                        <div style={{ fontWeight: 800, fontSize: 14, color: isToday ? "#FFC93C" : "#5C3344" }}>{d.getMonth() + 1}/{d.getDate()}</div>
                        <div style={{ fontSize: 11, color: "#D4789F" }}>{working}名出勤</div>
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                        {cast.map((member) => {
                          const s = getShift(member.id, dateStr);
                          const isOff = s.status === "off";
                          const hours = calcHours(s.in, s.out);
                          const kind = isOff ? null : shiftKindOf(s.in);
                          return (
                            <div key={member.id} style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: isMobile ? "wrap" : "nowrap", background: isOff ? "transparent" : kind ? kind.bg : "#FFF5F8", borderRadius: 8, padding: "4px 8px" }}>
                              <div style={{ width: 64, fontSize: 12, fontWeight: 700, color: "#5C3344", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{member.name}</div>
                              <button onClick={() => updateShift(member.id, dateStr, { status: isOff ? "work" : "off" })} style={{ border: "none", borderRadius: 6, padding: "4px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer", background: isOff ? "#f0f0f0" : kind ? kind.btn : "linear-gradient(135deg, #FF8FAB, #FF6B9D)", color: isOff ? "#bbb" : "#fff" }}>
                                {isOff ? "休み" : "出勤"}
                              </button>
                              {!isOff && !isMobile && (
                                <>
                                  <TimeSelect value={s.in || ""} onChange={(v) => updateShift(member.id, dateStr, { in: v })} style={{ width: 84 }} />
                                  <span style={{ fontSize: 11, color: "#D4789F" }}>〜</span>
                                  <TimeSelect value={s.out || ""} onChange={(v) => updateShift(member.id, dateStr, { out: v })} style={{ width: 84 }} />
                                  {hours && <span style={{ fontSize: 10, color: "#D4789F" }}>{hours}h</span>}
                                  {kind && <ShiftBadge kind={kind} />}
                                </>
                              )}
                              {/* スマホ: 1行目に時間数と札、2行目に、出勤・退勤の選ぶ箱を、行の幅いっぱいに半分ずつ(横にはみ出さない) */}
                              {!isOff && isMobile && (
                                <>
                                  {hours && <span style={{ fontSize: 11, color: "#D4789F" }}>{hours}h</span>}
                                  {kind && <ShiftBadge kind={kind} />}
                                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexBasis: "100%", minWidth: 0 }}>
                                    <div style={{ flex: 1, minWidth: 0 }}><TimeSelect value={s.in || ""} onChange={(v) => updateShift(member.id, dateStr, { in: v })} style={{ fontSize: 14, padding: "6px 2px", minWidth: 0 }} /></div>
                                    <span style={{ fontSize: 11, color: "#D4789F" }}>〜</span>
                                    <div style={{ flex: 1, minWidth: 0 }}><TimeSelect value={s.out || ""} onChange={(v) => updateShift(member.id, dateStr, { out: v })} style={{ fontSize: 14, padding: "6px 2px", minWidth: 0 }} /></div>
                                  </div>
                                </>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {tab === "sales" && (
          <div>
            <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
              {[{ id: "week", label: "週間" }, { id: "month", label: "月間" }].map((v) => (
                <button key={v.id} onClick={() => setSalesView(v.id)} style={{ flex: 1, padding: "10px 0", border: "none", borderRadius: 10, fontWeight: 700, fontSize: 14, cursor: "pointer", background: salesView === v.id ? "linear-gradient(135deg, #FFB6D5, #FF8FAB)" : "#fff", color: salesView === v.id ? "#fff" : "#D4789F", boxShadow: salesView === v.id ? "0 2px 8px rgba(255,107,157,0.3)" : "none" }}>
                  {v.label}
                </button>
              ))}
            </div>

            {salesView === "week" && (
              <div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
                  <button onClick={() => setWeekOffset((w) => w - 1)} style={{ background: "#fff", border: "1px solid #FFD9E8", borderRadius: 8, padding: "8px 16px", cursor: "pointer", fontWeight: 600, color: "#FF6B9D" }}>← 前週</button>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>{formatDate(dates[0])} 〜 {formatDate(dates[6])}</div>
                  <button onClick={() => setWeekOffset((w) => w + 1)} style={{ background: "#fff", border: "1px solid #FFD9E8", borderRadius: 8, padding: "8px 16px", cursor: "pointer", fontWeight: 600, color: "#FF6B9D" }}>次週 →</button>
                </div>
                <div style={{ background: "linear-gradient(135deg, #FFB6D5, #FF8FAB)", borderRadius: 14, padding: "20px 24px", marginBottom: 16, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <div>
                    <div style={{ color: "#fff", fontSize: 13, fontWeight: 600 }}>週間売上合計</div>
                    <div style={{ color: "#fff", fontSize: 28, fontWeight: 800, marginTop: 4 }}>{formatYen(weekSales)}</div>
                  </div>
                  <div style={{ fontSize: 36 }}>💎</div>
                </div>

                {(() => {
                  const todayStr = new Date().toDateString();
                  const todayInWeek = dates.some((d) => d.toDateString() === todayStr);
                  const selStr = daySumDateStr || (todayInWeek ? todayStr : dates[0].toDateString());
                  const dayDrink = cast.reduce((sum, c) => sum + (Number(getStat(c.id, selStr).drink) || 0), 0);
                  const daySales = cast.reduce((sum, c) => sum + (Number(getStat(c.id, selStr).sales) || 0), 0);
                  const dayShop = dayAutoSales(selStr);
                  const dayTotal = daySales + dayDrink;
                  return (
                    <div style={{ background: "#fff", borderRadius: 14, padding: 16, marginBottom: 16 }}>
                      <div style={{ fontWeight: 700, fontSize: 14, color: "#5C3344", marginBottom: 10 }}>📅 日ごとの合計</div>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
                        {dates.map((d) => {
                          const ds = d.toDateString();
                          const active = ds === selStr;
                          const WD = ["日", "月", "火", "水", "木", "金", "土"];
                          return (
                            <button key={ds} onClick={() => setDaySumDateStr(ds)} style={{ flex: "1 1 40px", padding: "6px 0", border: active ? "none" : "1px solid #FFD9E8", borderRadius: 8, background: active ? "linear-gradient(135deg, #FFB6D5, #FF8FAB)" : "#fff", color: active ? "#fff" : "#D4789F", fontWeight: 700, fontSize: 12, cursor: "pointer" }}>
                              {d.getMonth() + 1}/{d.getDate()}<br />({WD[d.getDay()]})
                            </button>
                          );
                        })}
                      </div>
                      <div style={{ display: "flex", gap: 10 }}>
                        <div style={{ flex: 1, background: "#F2FBFD", borderRadius: 12, padding: "12px 10px", textAlign: "center" }}>
                          <div style={{ fontSize: 11, color: "#5DC9E2", fontWeight: 700, marginBottom: 4 }}>💰 雑費合計</div>
                          <div style={{ fontSize: 20, fontWeight: 800, color: "#3FA9C4" }}>{formatYen(dayDrink)}</div>
                        </div>
                        <div style={{ flex: 1, background: "linear-gradient(135deg, #FFF0F5, #FFE4EF)", borderRadius: 12, padding: "12px 10px", textAlign: "center" }}>
                          <div style={{ fontSize: 11, color: "#FF6B9D", fontWeight: 700, marginBottom: 4 }}>💴 総合合計</div>
                          <div style={{ fontSize: 20, fontWeight: 800, color: "#FF4D8D" }}>{formatYen(dayTotal)}</div>
                          <div style={{ fontSize: 9, color: "#D4789F", marginTop: 2 }}>売上{formatYen(daySales)}＋雑費{formatYen(dayDrink)}</div>
                        </div>
                      </div>
                    </div>
                  );
                })()}
                <button onClick={() => { const pad = (n) => String(n).padStart(2, "0"); exportSalesCSV(dates, `${dates[0].getFullYear()}-${pad(dates[0].getMonth() + 1)}-${pad(dates[0].getDate())}`); }} style={{ width: "100%", background: "linear-gradient(135deg, #7ED9A7, #4CBF87)", border: "none", borderRadius: 10, padding: "12px 16px", cursor: "pointer", fontWeight: 700, fontSize: 14, color: "#fff", marginBottom: 16, boxShadow: "0 2px 8px rgba(76,191,135,0.3)" }}>📊 この週の売上をエクセルに書き出し</button>
                <div style={{ background: "#fff", borderRadius: 14, padding: 16, marginBottom: 16 }}>
                  <div style={{ fontWeight: 700, fontSize: 14, color: "#5C3344", marginBottom: 4 }}>キャスト週間成績</div>
                  <div style={{ fontSize: 11, color: "#D4789F", marginBottom: 12 }}>キャストをタップすると、その場で日ごとの数値を入力できます</div>
                  {[...cast].sort((a, b) => totalStat(b.id, "sales") - totalStat(a.id, "sales")).map((member) => {
                    const isExpanded = expandedStatCastId === member.id;
                    const todayStrStat = new Date().toDateString();
                    const todayInWeekStat = dates.some((d) => d.toDateString() === todayStrStat);
                    const editDateStr = isExpanded ? (statEditDateStr || (todayInWeekStat ? todayStrStat : dates[0].toDateString())) : null;
                    const editStat = isExpanded ? getStat(member.id, editDateStr) : null;
                    return (
                      <div key={member.id} style={{ background: "#FFF5F8", borderRadius: 10, padding: "10px 14px", marginBottom: 8 }}>
                        <div
                          onClick={() => {
                            if (isExpanded) {
                              setExpandedStatCastId(null);
                            } else {
                              setExpandedStatCastId(member.id);
                              const tStr = new Date().toDateString();
                              const tIn = dates.some((d) => d.toDateString() === tStr);
                              setStatEditDateStr(tIn ? tStr : dates[0].toDateString());
                            }
                          }}
                          style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8, cursor: "pointer" }}
                        >
                          <div style={{ width: 32, height: 32, borderRadius: "50%", background: `linear-gradient(135deg, ${rankColor(member.rank)}, #FF8FAB)`, display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontWeight: 800, fontSize: 13 }}>{member.name[0]}</div>
                          <div style={{ flex: 1 }}>
                            <div style={{ fontWeight: 700, fontSize: 13 }}>{member.name}</div>
                            <div style={{ fontSize: 10, color: rankColor(member.rank), fontWeight: 700 }}>{member.rank}</div>
                          </div>
                          <div style={{ textAlign: "right" }}>
                            <div style={{ fontWeight: 800, fontSize: 15, color: "#FF6B9D" }}>{formatYen(totalStat(member.id, "sales"))}</div>
                            <div style={{ fontSize: 9, color: "#D4789F" }}>個人売上</div>
                          </div>
                          <div style={{ fontSize: 16, color: "#D4789F" }}>{isExpanded ? "▲" : "▼"}</div>
                        </div>
                        <div style={{ display: "flex", gap: 8 }}>
                          {[{ key: "douhan", label: "本指名", color: "#FF6B6B" }, { key: "shimei", label: "姫指名", color: "#FFC93C" }, { key: "kekkin", label: "当日欠勤", color: "#FF7A7A" }].map(({ key, label, color }) => (
                            <div key={key} style={{ textAlign: "center", background: `${color}22`, borderRadius: 8, padding: "4px 10px" }}>
                              <div style={{ fontSize: 16, fontWeight: 800, color }}>{key === "kekkin" ? `${monthKekkinTotal(member.id)}回` : totalStat(member.id, key)}</div>
                              <div style={{ fontSize: 9, color: "#D4789F" }}>{label}</div>
                            </div>
                          ))}
                        </div>

                        {isExpanded && (
                          <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid #FFD9E8" }} onClick={(e) => e.stopPropagation()}>
                            <div style={{ display: "flex", gap: 4, marginBottom: 10, flexWrap: "wrap" }}>
                              {dates.map((d, di) => {
                                const ds = d.toDateString();
                                const active = ds === editDateStr;
                                return (
                                  <button
                                    key={di}
                                    onClick={() => setStatEditDateStr(ds)}
                                    style={{
                                      border: "none",
                                      borderRadius: 8,
                                      padding: "6px 8px",
                                      fontSize: 11,
                                      fontWeight: 700,
                                      cursor: "pointer",
                                      background: active ? "linear-gradient(135deg, #FF8FAB, #FF6B9D)" : "#fff",
                                      color: active ? "#fff" : "#D4789F",
                                    }}
                                  >
                                    {DAYS[di]} {d.getMonth() + 1}/{d.getDate()}
                                  </button>
                                );
                              })}
                            </div>

                            {[{ key: "douhan", label: "本指名", color: "#FF6B6B", emoji: "💖" }, { key: "shimei", label: "姫指名", color: "#FFC93C", emoji: "⭐" }].map(({ key, label, color, emoji }) => (
                              <div key={key} style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
                                <div style={{ fontSize: 16 }}>{emoji}</div>
                                <div style={{ flex: 1, fontWeight: 600, fontSize: 13 }}>{label}</div>
                                <button onClick={() => updateStat(member.id, editDateStr, { [key]: Math.max(0, (editStat[key] || 0) - 1) })} style={{ width: 28, height: 28, border: "none", borderRadius: 8, background: "#fff", color: "#5C3344", fontSize: 16, cursor: "pointer", fontWeight: 700 }}>－</button>
                                <div style={{ width: 28, textAlign: "center", fontWeight: 800, fontSize: 16, color }}>{editStat[key] || 0}</div>
                                <button onClick={() => updateStat(member.id, editDateStr, { [key]: (editStat[key] || 0) + 1 })} style={{ width: 28, height: 28, border: "none", borderRadius: 8, background: color, color: "#fff", fontSize: 16, cursor: "pointer", fontWeight: 700 }}>＋</button>
                              </div>
                            ))}

                            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
                              <div style={{ fontSize: 16 }}>💰</div>
                              <div style={{ flex: 1, fontWeight: 600, fontSize: 13 }}>雑費</div>
                              <div style={{ display: "flex", alignItems: "center", gap: 4, background: "#fff", borderRadius: 8, padding: "6px 10px", border: "1.5px solid #BEE9F3" }}>
                                <span style={{ fontSize: 13, fontWeight: 700, color: "#5DC9E2" }}>¥</span>
                                <input
                                  type="number"
                                  placeholder="0"
                                  value={editStat.drink || ""}
                                  onChange={(e) => updateStat(member.id, editDateStr, { drink: e.target.value })}
                                  style={{ width: 90, border: "none", background: "transparent", fontSize: 14, fontWeight: 700, color: "#5C3344", outline: "none" }}
                                />
                              </div>
                            </div>

                            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                              <div style={{ fontSize: 16 }}>💴</div>
                              <div style={{ flex: 1, fontWeight: 600, fontSize: 13 }}>個人売上</div>
                              <div style={{ display: "flex", alignItems: "center", gap: 4, background: "#fff", borderRadius: 8, padding: "6px 10px", border: "1.5px solid #FFD9E8" }}>
                                <span style={{ fontSize: 13, fontWeight: 700, color: "#FFB6D5" }}>¥</span>
                                <input
                                  type="number"
                                  placeholder="0"
                                  value={editStat.sales || ""}
                                  onChange={(e) => updateStat(member.id, editDateStr, { sales: e.target.value })}
                                  style={{ width: 90, border: "none", background: "transparent", fontSize: 14, fontWeight: 700, color: "#5C3344", outline: "none" }}
                                />
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                {dates.map((d, i) => {
                  const dateStr = d.toDateString();
                  const isWeekend = i >= 5;
                  const isToday = d.toDateString() === new Date().toDateString();
                  const dayData = sales[dateStr] || {};
                  const working = cast.filter((c) => getShift(c.id, dateStr).status !== "off").length;
                  const hasSales = dayAutoSales(dateStr) > 0;
                  return (
                    <div key={i} style={{ background: hasSales ? "linear-gradient(135deg, #FFE4EF, #FFD1E3)" : "#fff", borderRadius: 14, padding: "14px 18px", marginBottom: 10, border: isToday ? "2px solid #FFC93C" : hasSales ? "2px solid #FF8FAB" : "2px solid transparent" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                        <div style={{ minWidth: 48 }}>
                          <div style={{ fontSize: 11, fontWeight: 700, color: isWeekend ? "#FF4D8D" : "#D4789F" }}>{DAYS[i]}</div>
                          <div style={{ fontSize: 18, fontWeight: 800, color: isToday ? "#FFC93C" : isWeekend ? "#FF4D8D" : "#5C3344" }}>{formatDate(d)}</div>
                        </div>
                        <div style={{ flex: 1 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 6, background: "#FFF5F8", borderRadius: 10, padding: "8px 12px", border: "1.5px solid #FFD9E8" }}>
                            <span style={{ fontSize: 16, fontWeight: 700, color: "#FFB6D5" }}>¥</span>
                            <div style={{ flex: 1, fontSize: 18, fontWeight: 700, color: "#5C3344" }}>{(dayAutoSales(dateStr)).toLocaleString()}</div>
                            <span style={{ fontSize: 10, color: "#D4789F" }}>自動</span>
                          </div>
                        </div>
                        <div style={{ textAlign: "right", minWidth: 70 }}>
                          <div style={{ fontSize: 12, color: "#FF6B9D", fontWeight: 700 }}>{working}名出勤</div>
                          {dayData.amount && working > 0 && <div style={{ fontSize: 11, color: "#FFC93C", fontWeight: 700 }}>¥{Math.round(Number(dayData.amount) / working).toLocaleString()}/人</div>}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {salesView === "month" && (
              <div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
                  <button onClick={prevMonth} style={{ background: "#fff", border: "1px solid #FFD9E8", borderRadius: 8, padding: "8px 16px", cursor: "pointer", fontWeight: 600, color: "#FF6B9D" }}>← 前月</button>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>{summaryYear}年{summaryMonth + 1}月</div>
                  <button onClick={nextMonth} style={{ background: "#fff", border: "1px solid #FFD9E8", borderRadius: 8, padding: "8px 16px", cursor: "pointer", fontWeight: 600, color: "#FF6B9D" }}>次月 →</button>
                </div>
                {(() => {
                  const monthTotal = monthDates.reduce((sum, d) => sum + dayAutoSales(d.toDateString()), 0);
                  return (
                    <div style={{ background: "linear-gradient(135deg, #FFB6D5, #FF8FAB)", borderRadius: 14, padding: "20px 24px", marginBottom: 16, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                      <div>
                        <div style={{ color: "#fff", fontSize: 13, fontWeight: 600 }}>月間売上合計</div>
                        <div style={{ color: "#fff", fontSize: 28, fontWeight: 800, marginTop: 4 }}>{formatYen(monthTotal)}</div>
                      </div>
                      <div style={{ fontSize: 36 }}>💎</div>
                    </div>
                  );
                })()}

                {(() => {
                  const monthDrink = cast.reduce((sum, c) => sum + monthDates.reduce((s2, d) => s2 + (Number(getStat(c.id, d.toDateString()).drink) || 0), 0), 0);
                  const monthPersonalSales = cast.reduce((sum, c) => sum + monthDates.reduce((s2, d) => s2 + (Number(getStat(c.id, d.toDateString()).sales) || 0), 0), 0);
                  const monthGrand = monthPersonalSales + monthDrink;
                  return (
                    <div style={{ display: "flex", gap: 10, marginBottom: 16 }}>
                      <div style={{ flex: 1, background: "#F2FBFD", borderRadius: 12, padding: "14px 10px", textAlign: "center" }}>
                        <div style={{ fontSize: 12, color: "#5DC9E2", fontWeight: 700, marginBottom: 4 }}>💰 今月の雑費合計</div>
                        <div style={{ fontSize: 22, fontWeight: 800, color: "#3FA9C4" }}>{formatYen(monthDrink)}</div>
                      </div>
                      <div style={{ flex: 1, background: "linear-gradient(135deg, #FFF0F5, #FFE4EF)", borderRadius: 12, padding: "14px 10px", textAlign: "center" }}>
                        <div style={{ fontSize: 12, color: "#FF6B9D", fontWeight: 700, marginBottom: 4 }}>💴 今月の総合合計</div>
                        <div style={{ fontSize: 22, fontWeight: 800, color: "#FF4D8D" }}>{formatYen(monthGrand)}</div>
                        <div style={{ fontSize: 9, color: "#D4789F", marginTop: 2 }}>売上{formatYen(monthPersonalSales)}＋雑費{formatYen(monthDrink)}</div>
                      </div>
                    </div>
                  );
                })()}
                <button onClick={() => exportSalesCSV(monthDates, `${summaryYear}-${String(summaryMonth + 1).padStart(2, "0")}`)} style={{ width: "100%", background: "linear-gradient(135deg, #7ED9A7, #4CBF87)", border: "none", borderRadius: 10, padding: "12px 16px", cursor: "pointer", fontWeight: 700, fontSize: 14, color: "#fff", marginBottom: 16, boxShadow: "0 2px 8px rgba(76,191,135,0.3)" }}>📊 この月の売上をエクセルに書き出し</button>
                {monthDates.map((d, i) => {
                  const dateStr = d.toDateString();
                  const isWeekend = d.getDay() === 0 || d.getDay() === 6;
                  const isToday = d.toDateString() === new Date().toDateString();
                  const dayData = sales[dateStr] || {};
                  const working = cast.filter((c) => getShift(c.id, dateStr).status !== "off").length;
                  const dayLabel = ["日","月","火","水","木","金","土"][d.getDay()];
                  const hasSales = dayAutoSales(dateStr) > 0;
                  return (
                    <div key={i} style={{ background: hasSales ? "linear-gradient(135deg, #FFE4EF, #FFD1E3)" : "#fff", borderRadius: 14, padding: "12px 16px", marginBottom: 8, border: isToday ? "2px solid #FFC93C" : hasSales ? "2px solid #FF8FAB" : "2px solid transparent" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                        <div style={{ minWidth: 52 }}>
                          <div style={{ fontSize: 11, fontWeight: 700, color: isWeekend ? "#FF4D8D" : "#D4789F" }}>{dayLabel}</div>
                          <div style={{ fontSize: 16, fontWeight: 800, color: isToday ? "#FFC93C" : isWeekend ? "#FF4D8D" : "#5C3344" }}>{d.getMonth()+1}/{d.getDate()}</div>
                        </div>
                        <div style={{ flex: 1 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 6, background: "#FFF5F8", borderRadius: 10, padding: "6px 12px", border: "1.5px solid #FFD9E8" }}>
                            <span style={{ fontSize: 14, fontWeight: 700, color: "#FFB6D5" }}>¥</span>
                            <input type="number" placeholder="売上を入力" value={dayData.amount || ""} onChange={(e) => updateSales({ ...sales, [dateStr]: { ...(sales[dateStr] || {}), amount: e.target.value } })} style={{ display: "none" }} />
                            <div style={{ flex: 1, fontSize: 16, fontWeight: 700, color: "#5C3344" }}>{(dayAutoSales(dateStr)).toLocaleString()}</div>
                            <span style={{ fontSize: 10, color: "#D4789F" }}>自動</span>
                          </div>
                        </div>
                        <div style={{ textAlign: "right", minWidth: 60 }}>
                          <div style={{ fontSize: 11, color: "#FF6B9D", fontWeight: 700 }}>{working}名</div>
                          {dayData.amount && working > 0 && <div style={{ fontSize: 10, color: "#FFC93C", fontWeight: 700 }}>¥{Math.round(Number(dayData.amount)/working).toLocaleString()}/人</div>}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {tab === "expenses" && (() => {
          const expDates = expensesView === "month" ? monthDates : dates;
          return (
          <div>
            <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
              {[{ id: "week", label: "週間" }, { id: "month", label: "月間" }].map((v) => (
                <button key={v.id} onClick={() => setExpensesView(v.id)} style={{ flex: 1, padding: "10px 0", border: "none", borderRadius: 10, fontWeight: 700, fontSize: 14, cursor: "pointer", background: expensesView === v.id ? "linear-gradient(135deg, #B6C9FF, #8FA8FF)" : "#fff", color: expensesView === v.id ? "#fff" : "#7B8FE8", boxShadow: expensesView === v.id ? "0 2px 8px rgba(143,168,255,0.3)" : "none" }}>
                  {v.label}
                </button>
              ))}
            </div>

            {expensesView === "week" && (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
              <button onClick={() => setWeekOffset((w) => w - 1)} style={{ background: "#fff", border: "1px solid #FFD9E8", borderRadius: 8, padding: "8px 16px", cursor: "pointer", fontWeight: 600, color: "#FF6B9D" }}>← 前週</button>
              <div style={{ fontWeight: 700, fontSize: 15 }}>{formatDate(dates[0])} 〜 {formatDate(dates[6])}</div>
              <button onClick={() => setWeekOffset((w) => w + 1)} style={{ background: "#fff", border: "1px solid #FFD9E8", borderRadius: 8, padding: "8px 16px", cursor: "pointer", fontWeight: 600, color: "#FF6B9D" }}>次週 →</button>
            </div>
            )}
            {expensesView === "month" && (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
              <button onClick={prevMonth} style={{ background: "#fff", border: "1px solid #FFD9E8", borderRadius: 8, padding: "8px 16px", cursor: "pointer", fontWeight: 600, color: "#FF6B9D" }}>← 前月</button>
              <div style={{ fontWeight: 700, fontSize: 15 }}>{summaryYear}年{summaryMonth + 1}月</div>
              <button onClick={nextMonth} style={{ background: "#fff", border: "1px solid #FFD9E8", borderRadius: 8, padding: "8px 16px", cursor: "pointer", fontWeight: 600, color: "#FF6B9D" }}>次月 →</button>
            </div>
            )}

            {(() => {
              const weekExpenseTotal = expDates.reduce((sum, d) => sum + getExpenseList(d.toDateString()).reduce((s, e) => s + (Number(e.amount) || 0), 0), 0);
              // 費目ごとの内訳を集計する
              const byCat = {};
              expDates.forEach((d) => getExpenseList(d.toDateString()).forEach((e) => {
                const amt = Number(e.amount) || 0;
                if (!amt) return;
                const c = (e.category || "").trim() || "費目なし";
                byCat[c] = (byCat[c] || 0) + amt;
              }));
              const catList = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
              return (
                <div>
                <div style={{ background: "linear-gradient(135deg, #B6C9FF, #8FA8FF)", borderRadius: 14, padding: "20px 24px", marginBottom: 16, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <div>
                    <div style={{ color: "#fff", fontSize: 13, fontWeight: 600 }}>{expensesView === "month" ? "月間経費合計" : "週間経費合計"}</div>
                    <div style={{ color: "#fff", fontSize: 28, fontWeight: 800, marginTop: 4 }}>{formatYen(weekExpenseTotal)}</div>
                  </div>
                  <div style={{ fontSize: 36 }}>🧾</div>
                </div>
                <button onClick={() => { const pad = (n) => String(n).padStart(2, "0"); const lbl = expensesView === "month" ? `${summaryYear}-${pad(summaryMonth + 1)}` : `${expDates[0].getFullYear()}-${pad(expDates[0].getMonth() + 1)}-${pad(expDates[0].getDate())}`; exportExpenseCSV(expDates, lbl); }} style={{ width: "100%", background: "linear-gradient(135deg, #7ED9A7, #4CBF87)", border: "none", borderRadius: 10, padding: "12px 16px", cursor: "pointer", fontWeight: 700, fontSize: 14, color: "#fff", marginBottom: 16, boxShadow: "0 2px 8px rgba(76,191,135,0.3)" }}>📊 {expensesView === "month" ? "この月" : "この週"}の経費をエクセルに書き出し</button>
                {catList.length > 0 && (
                  <div style={{ background: "#fff", borderRadius: 14, padding: "14px 18px", marginBottom: 16, boxShadow: "0 2px 8px rgba(143,168,255,0.15)" }}>
                    <div style={{ fontWeight: 700, fontSize: 14, color: "#5C3344", marginBottom: 10 }}>📊 費目べつ内訳(この{expensesView === "month" ? "月" : "週"})</div>
                    {catList.map(([c, amt]) => {
                      const pct = weekExpenseTotal ? Math.round((amt / weekExpenseTotal) * 100) : 0;
                      return (
                        <div key={c} style={{ marginBottom: 8 }}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 3 }}>
                            <div style={{ fontSize: 13, fontWeight: 700, color: "#5C3344" }}>{c}</div>
                            <div style={{ fontSize: 13, fontWeight: 700, color: "#7B8FE8" }}>{formatYen(amt)} <span style={{ fontSize: 11, color: "#B0BCE8" }}>({pct}%)</span></div>
                          </div>
                          <div style={{ background: "#EEF1FF", borderRadius: 6, height: 8, overflow: "hidden" }}>
                            <div style={{ width: `${pct}%`, height: "100%", background: "linear-gradient(135deg, #B6C9FF, #8FA8FF)", borderRadius: 6 }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
                </div>
              );
            })()}

            {/* 過去に使った費目の候補(入力欄でタップ/クリックすると選べる) */}
            <datalist id="expense-cat-list">
              {(() => {
                const set = new Set();
                Object.values(expenses).forEach((day) => Object.values(day || {}).forEach((e) => {
                  const c = ((e && e.category) || "").trim();
                  if (c) set.add(c);
                }));
                return [...set].sort().map((c) => <option key={c} value={c} />);
              })()}
            </datalist>

            {/* 毎月の支払い(固定費)の登録 */}
            <div style={{ background: "#fff", borderRadius: 14, padding: "14px 18px", marginBottom: 16, boxShadow: "0 2px 8px rgba(255,201,60,0.2)", border: "1.5px solid #FFE9B0" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: recurringList.length ? 10 : 0 }}>
                <div style={{ fontWeight: 700, fontSize: 14, color: "#5C3344" }}>📅 毎月の支払い(家賃など)</div>
                <button onClick={addRecurring} style={{ background: "#FFF7E0", color: "#c9971a", border: "none", borderRadius: 8, padding: "6px 12px", fontWeight: 700, fontSize: 12, cursor: "pointer" }}>+ 追加</button>
              </div>
              {recurringList.length === 0 && <div style={{ fontSize: 12, color: "#D4B98A", marginTop: 8 }}>「+ 追加」で家賃などを登録すると、支払日の3日前からお知らせが出ます</div>}
              {recurringList.map((r) => {
                const paid = isPaidThisMonth(r);
                return (
                <div key={r.id} style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 6, flexWrap: "wrap", background: paid ? "#F0FBF3" : "transparent", borderRadius: 8, padding: paid ? "4px 4px" : 0 }}>
                  <button onClick={() => togglePaid(r)} title="今月の支払い済み" style={{ flexShrink: 0, width: 30, height: 30, borderRadius: 8, border: paid ? "none" : "1.5px solid #FFD9E8", background: paid ? "linear-gradient(135deg, #6FCF97, #4CAF7D)" : "#fff", color: "#fff", fontSize: 15, fontWeight: 800, cursor: "pointer" }}>{paid ? "✓" : ""}</button>
                  <input
                    placeholder="なまえ(例: 家賃)"
                    value={r.name || ""}
                    onChange={(ev) => updateRecurring(r.id, { name: ev.target.value })}
                    style={{ flex: 2, minWidth: 100, border: "1px solid #FFE9B0", borderRadius: 8, padding: "8px 10px", fontSize: 13, outline: "none", textDecoration: paid ? "line-through" : "none", color: paid ? "#9ac9ad" : "#5C3344" }}
                  />
                  <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                    <span style={{ fontSize: 12, color: "#c9971a", fontWeight: 700 }}>毎月</span>
                    <select value={r.day || ""} onChange={(ev) => updateRecurring(r.id, { day: ev.target.value })} style={{ border: "1px solid #FFE9B0", borderRadius: 8, padding: "8px 4px", fontSize: 13, outline: "none", background: "#fff", color: "#5C3344" }}>
                      <option value="">--</option>
                      {Array.from({ length: 31 }, (_, i) => i + 1).map((dd) => <option key={dd} value={dd}>{dd}</option>)}
                    </select>
                    <span style={{ fontSize: 12, color: "#c9971a", fontWeight: 700 }}>日</span>
                  </div>
                  <input
                    type="number"
                    placeholder="金額(任意)"
                    value={r.amount || ""}
                    onChange={(ev) => updateRecurring(r.id, { amount: ev.target.value })}
                    style={{ width: 100, border: "1px solid #FFE9B0", borderRadius: 8, padding: "8px 10px", fontSize: 13, outline: "none" }}
                  />
                  <button onClick={() => removeRecurring(r.id)} style={{ background: "#fff0f0", border: "none", borderRadius: 8, padding: "8px 10px", color: "#FF6B6B", cursor: "pointer", fontSize: 12, fontWeight: 700 }}>削除</button>
                </div>
                );
              })}
            </div>

            {expDates.map((d, i) => {
              const dateStr = d.toDateString();
              const dayIdx = (d.getDay() + 6) % 7;
              const isWeekend = dayIdx >= 5;
              const isToday = d.toDateString() === new Date().toDateString();
              const list = getExpenseList(dateStr);
              const dayTotal = list.reduce((s, e) => s + (Number(e.amount) || 0), 0);
              return (
                <div key={i} style={{ background: "#fff", borderRadius: 14, padding: "14px 18px", marginBottom: 10, border: isToday ? "2px solid #FFC93C" : "2px solid transparent" }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: list.length ? 10 : 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <div style={{ fontSize: 11, fontWeight: 700, color: isWeekend ? "#FF4D8D" : "#D4789F" }}>{DAYS[dayIdx]}</div>
                      <div style={{ fontSize: 16, fontWeight: 800, color: isToday ? "#FFC93C" : "#5C3344" }}>{formatDate(d)}</div>
                      {dayTotal > 0 && <div style={{ fontSize: 12, color: "#8FA8FF", fontWeight: 700 }}>計 {formatYen(dayTotal)}</div>}
                    </div>
                    <button onClick={() => addExpense(dateStr)} style={{ background: "#EEF1FF", color: "#7B8FE8", border: "none", borderRadius: 8, padding: "6px 12px", fontWeight: 700, fontSize: 12, cursor: "pointer" }}>
                      + 追加
                    </button>
                  </div>
                  {list.map((e) => (
                    <div key={e.id} style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 6 }}>
                      <input
                        placeholder="費目(例: 備品)"
                        list="expense-cat-list"
                        value={e.category || ""}
                        onChange={(ev) => updateExpense(dateStr, e.id, { category: ev.target.value })}
                        style={{ flex: 1, border: "1px solid #E0E4FF", borderRadius: 8, padding: "8px 10px", fontSize: 13, outline: "none" }}
                      />
                      <input
                        type="number"
                        placeholder="金額"
                        value={e.amount || ""}
                        onChange={(ev) => updateExpense(dateStr, e.id, { amount: ev.target.value })}
                        style={{ width: 100, border: "1px solid #E0E4FF", borderRadius: 8, padding: "8px 10px", fontSize: 13, outline: "none" }}
                      />
                      <button onClick={() => removeExpense(dateStr, e.id)} style={{ background: "#fff0f0", border: "none", borderRadius: 8, padding: "8px 10px", color: "#FF6B6B", cursor: "pointer", fontSize: 12, fontWeight: 700 }}>
                        削除
                      </button>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
          );
        })()}

        {tab === "summary" && (
          <div>
            {(() => {
              const monthSales = monthDates.reduce((sum, d) => sum + dayAutoSales(d.toDateString()), 0);
              const monthExpense = monthDates.reduce((sum, d) => sum + getExpenseList(d.toDateString()).reduce((s, e) => s + (Number(e.amount) || 0), 0), 0);
              const zankin = monthSales - monthExpense;
              return (
                <div style={{ background: zankin >= 0 ? "linear-gradient(135deg, #7ED9A7, #4CBF87)" : "linear-gradient(135deg, #FF9A9A, #FF6B6B)", borderRadius: 16, padding: "18px 22px", marginBottom: 16, boxShadow: "0 4px 16px rgba(0,0,0,0.12)" }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
                    <div style={{ color: "#fff", fontSize: 13, fontWeight: 700 }}>{summaryYear}年{summaryMonth + 1}月の残金(売上 − 経費)</div>
                    <div style={{ fontSize: 30 }}>{zankin >= 0 ? "💰" : "⚠️"}</div>
                  </div>
                  <div style={{ color: "#fff", fontSize: 32, fontWeight: 800 }}>{formatYen(zankin)}</div>
                  <div style={{ display: "flex", gap: 10, marginTop: 12 }}>
                    <div style={{ flex: 1, background: "rgba(255,255,255,0.22)", borderRadius: 10, padding: "8px 10px" }}>
                      <div style={{ color: "#fff", fontSize: 11, fontWeight: 600, opacity: 0.95 }}>売上</div>
                      <div style={{ color: "#fff", fontSize: 17, fontWeight: 800 }}>{formatYen(monthSales)}</div>
                    </div>
                    <div style={{ flex: 1, background: "rgba(255,255,255,0.22)", borderRadius: 10, padding: "8px 10px" }}>
                      <div style={{ color: "#fff", fontSize: 11, fontWeight: 600, opacity: 0.95 }}>経費</div>
                      <div style={{ color: "#fff", fontSize: 17, fontWeight: 800 }}>− {formatYen(monthExpense)}</div>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* ランキング(本指名・姫指名・売上で切り替え) */}
            {(() => {
              const rankItems = [{ key: "douhan", label: "本指名", emoji: "💖" }, { key: "shimei", label: "姫指名", emoji: "⭐" }, { key: "sales", label: "売上", emoji: "💴" }];
              const cur = rankItems.find((r) => r.key === rankKey) || rankItems[1];
              const ranked = [...cast].map((c) => ({ c, v: monthStatTotal(c.id, rankKey) })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v);
              const medals = ["🥇", "🥈", "🥉"];
              return (
                <div style={{ background: "#fff", borderRadius: 14, padding: 16, marginBottom: 16, boxShadow: "0 2px 8px rgba(255,107,157,0.1)" }}>
                  <div style={{ fontWeight: 700, fontSize: 15, color: "#5C3344", marginBottom: 12 }}>🏆 ランキング</div>
                  <div style={{ display: "flex", gap: 6, marginBottom: 14 }}>
                    {rankItems.map((r) => (
                      <button key={r.key} onClick={() => setRankKey(r.key)} style={{ flex: 1, padding: "8px 0", border: "none", borderRadius: 8, fontWeight: 700, fontSize: 13, cursor: "pointer", background: rankKey === r.key ? "linear-gradient(135deg, #FFB6D5, #FF8FAB)" : "#FFF0F5", color: rankKey === r.key ? "#fff" : "#D4789F" }}>{r.emoji}{r.label}</button>
                    ))}
                  </div>
                  {ranked.length === 0 ? (
                    <div style={{ textAlign: "center", fontSize: 12, color: "#FFB6D5", padding: "10px 0" }}>まだ{cur.label}の記録がありません</div>
                  ) : ranked.map((x, i) => (
                    <div key={x.c.id} style={{ display: "flex", alignItems: "center", gap: 10, background: i < 3 ? "#FFF9E8" : "#FFF5F8", borderRadius: 10, padding: "8px 12px", marginBottom: 6, border: i < 3 ? "1.5px solid #FFE9B0" : "1.5px solid transparent" }}>
                      <div style={{ fontSize: i < 3 ? 20 : 14, fontWeight: 800, width: 30, textAlign: "center", color: "#D4789F" }}>{i < 3 ? medals[i] : i + 1}</div>
                      <div style={{ flex: 1, fontWeight: 700, fontSize: 14, color: "#5C3344" }}>{x.c.name}</div>
                      <div style={{ fontWeight: 800, fontSize: 17, color: "#FF6B9D" }}>{rankKey === "sales" ? formatYen(x.v) : x.v}</div>
                    </div>
                  ))}
                </div>
              );
            })()}

            {/* 当日欠勤 */}
            {(() => {
              const kekList = [...cast].map((c) => ({ c, n: monthKekkinTotal(c.id) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
              const total = kekList.reduce((s, x) => s + x.n, 0);
              return (
                <div style={{ background: "#fff", borderRadius: 14, padding: 16, marginBottom: 16, boxShadow: "0 2px 8px rgba(255,107,157,0.1)" }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
                    <div style={{ fontWeight: 700, fontSize: 15, color: "#5C3344" }}>🚫 当日欠勤</div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: "#FF6B6B" }}>今月 計{total}回</div>
                  </div>
                  {kekList.length === 0 ? (
                    <div style={{ textAlign: "center", fontSize: 12, color: "#B8E6C8", padding: "6px 0" }}>今月の当日欠勤はありません 🌸</div>
                  ) : kekList.map((x) => (
                    <div key={x.c.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: "#FFF0F0", borderRadius: 10, padding: "8px 12px", marginBottom: 6 }}>
                      <div style={{ fontWeight: 700, fontSize: 14, color: "#5C3344" }}>{x.c.name}</div>
                      <div style={{ fontWeight: 800, fontSize: 16, color: "#FF6B6B" }}>{x.n}回</div>
                    </div>
                  ))}
                </div>
              );
            })()}

            <div style={{ background: "#fff", borderRadius: 14, padding: 16, boxShadow: "0 2px 8px rgba(255,107,157,0.1)" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
                <div style={{ fontWeight: 700, fontSize: 15, color: "#5C3344" }}>📅 月間集計</div>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <button onClick={prevMonth} style={{ background: "#FFF0F5", border: "none", borderRadius: 8, padding: "4px 10px", cursor: "pointer", color: "#FF6B9D", fontWeight: 700 }}>←</button>
                  <div style={{ fontSize: 13, fontWeight: 700, color: "#5C3344" }}>{summaryYear}年{summaryMonth + 1}月</div>
                  <button onClick={nextMonth} style={{ background: "#FFF0F5", border: "none", borderRadius: 8, padding: "4px 10px", cursor: "pointer", color: "#FF6B9D", fontWeight: 700 }}>→</button>
                </div>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "80px repeat(3, 1fr)", gap: 4, marginBottom: 8 }}>
                <div />
                {STAT_ITEMS.map(({ label, color, emoji }) => (
                  <div key={label} style={{ textAlign: "center", fontSize: 11, fontWeight: 700, color }}>{emoji}{label}</div>
                ))}
              </div>
              {[...cast].sort((a, b) => monthStatTotal(b.id, "shimei") - monthStatTotal(a.id, "shimei")).map((member) => (
                <div key={member.id} style={{ display: "grid", gridTemplateColumns: "80px repeat(3, 1fr)", gap: 4, marginBottom: 6, background: "#FFF5F8", borderRadius: 10, padding: "8px 10px", alignItems: "center" }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 12, color: "#5C3344" }}>{member.name}</div>
                    <div style={{ fontSize: 10, color: rankColor(member.rank) }}>{member.rank}</div>
                  </div>
                  {STAT_ITEMS.map(({ key, color }) => (
                    <div key={key} style={{ textAlign: "center", fontWeight: 800, fontSize: 20, color }}>{key === "kekkin" ? `${monthKekkinTotal(member.id)}回` : monthStatTotal(member.id, key)}</div>
                  ))}
                </div>
              ))}
              <div style={{ display: "grid", gridTemplateColumns: "80px repeat(3, 1fr)", gap: 4, marginTop: 8, borderTop: "2px solid #FFD9E8", paddingTop: 8 }}>
                <div style={{ fontWeight: 700, fontSize: 12, color: "#D4789F" }}>合計</div>
                {STAT_ITEMS.map(({ key, color }) => (
                  <div key={key} style={{ textAlign: "center", fontWeight: 800, fontSize: 20, color }}>
                    {key === "kekkin" ? `${cast.reduce((sum, m) => sum + monthKekkinTotal(m.id), 0)}回` : cast.reduce((sum, m) => sum + monthStatTotal(m.id, key), 0)}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === "schedule" && (
          <div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
              <button onClick={() => { if (scheduleMonth === 0) { setScheduleMonth(11); setScheduleYear(scheduleYear - 1); } else setScheduleMonth(scheduleMonth - 1); }} style={{ background: "#fff", border: "1px solid #FFD9E8", borderRadius: 8, padding: "6px 14px", cursor: "pointer", color: "#FF6B9D", fontWeight: 700 }}>← 前月</button>
              <div style={{ fontWeight: 800, fontSize: 17, color: "#5C3344" }}>{scheduleYear}年{scheduleMonth + 1}月</div>
              <button onClick={() => { if (scheduleMonth === 11) { setScheduleMonth(0); setScheduleYear(scheduleYear + 1); } else setScheduleMonth(scheduleMonth + 1); }} style={{ background: "#fff", border: "1px solid #FFD9E8", borderRadius: 8, padding: "6px 14px", cursor: "pointer", color: "#FF6B9D", fontWeight: 700 }}>次月 →</button>
            </div>

            <div style={{ marginBottom: 12 }}>
              <button onClick={putMonthToGoogle} disabled={gcalBusy} style={{ width: "100%", background: "#4285F4", border: "none", color: "#fff", borderRadius: 10, padding: "11px 12px", fontWeight: 800, fontSize: 14, cursor: gcalBusy ? "default" : "pointer", opacity: gcalBusy ? 0.6 : 1 }}>
                📅 この月の予定を、Google カレンダーに入れる
              </button>
              <div style={{ fontSize: 11, color: "#888", marginTop: 4, lineHeight: 1.6 }}>
                押すと、Google の許可の画面が出ます(アカウントを選びます)。{GOOGLE_WARN_HELP}予定を直して、もう一度押すと、同じ予定が上書きされます。予定表で消した予定は、Google カレンダーに残ります。
              </div>
              {gcalNote && (
                <div style={{ marginTop: 6, padding: "8px 10px", borderRadius: 8, fontSize: 12, lineHeight: 1.6, fontWeight: 600, background: gcalNote.ok ? "#EAF3FF" : "#FFF0F0", color: gcalNote.ok ? "#1a56c4" : "#C0392B" }}>{gcalNote.text}</div>
              )}
              <button onClick={downloadMonthIcs} style={{ marginTop: 6, background: "none", border: "none", color: "#888", textDecoration: "underline", fontSize: 11, cursor: "pointer", padding: 0 }}>
                ファイルで保存する(予備。Google カレンダーの「インポート」で取り込みます)
              </button>
            </div>

            <div style={{ display: "flex", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
              {Object.entries(PLAN_TYPES).map(([k, v]) => (
                <div key={k} style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11, color: v.color, fontWeight: 700 }}>
                  <span>{v.emoji}</span>{v.label}
                </div>
              ))}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 4 }}>
              {["月", "火", "水", "木", "金", "土", "日"].map((w) => (
                <div key={w} style={{ textAlign: "center", fontSize: 11, fontWeight: 700, color: "#D4789F", padding: "4px 0" }}>{w}</div>
              ))}
              {(() => {
                const firstDay = new Date(scheduleYear, scheduleMonth, 1);
                const daysInMonth = new Date(scheduleYear, scheduleMonth + 1, 0).getDate();
                const startBlank = (firstDay.getDay() + 6) % 7; // 月曜始まり
                const cells = [];
                for (let i = 0; i < startBlank; i++) cells.push(<div key={"b" + i}></div>);
                for (let d = 1; d <= daysInMonth; d++) {
                  const dateObj = new Date(scheduleYear, scheduleMonth, d);
                  const dateStr = dateObj.toDateString();
                  const plans = Object.entries(schedule[dateStr] || {});
                  cells.push(
                    <div key={d} onClick={() => setScheduleDayModal(dateStr)} style={{ background: "#fff", borderRadius: 8, padding: 4, minHeight: 62, cursor: "pointer", border: "1px solid #F3F3F3", overflow: "hidden" }}>
                      <div style={{ fontSize: 11, fontWeight: 700, color: "#5C3344", marginBottom: 2 }}>{d}</div>
                      {plans.slice(0, 3).map(([id, p]) => {
                        const t = PLAN_TYPES[p.type] || PLAN_TYPES.memo;
                        return (
                          <div key={id} style={{ background: t.bg, color: t.color, borderRadius: 4, padding: "1px 3px", fontSize: 9, marginBottom: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                            {t.emoji}{p.text}
                          </div>
                        );
                      })}
                      {plans.length > 3 && <div style={{ fontSize: 8, color: "#999" }}>+{plans.length - 3}件</div>}
                    </div>
                  );
                }
                return cells;
              })()}
            </div>
          </div>
        )}

        {tab === "cast" && (
          <div>
            <ShopSettings shopId={shopId} settings={settings} updateSettings={updateSettings} full={fullFeatures} />
            {lockReady && <StaffLockCard shopId={shopId} locked={locked} cast={cast} castPw={castPw} castLine={castLine} lineShop={fullFeatures} />}
            <div style={{ background: "#fff", borderRadius: 14, padding: 16, marginBottom: 16, border: "2px solid #B7E4C7" }}>
              <div style={{ fontWeight: 700, fontSize: 14, color: "#4CAF50", marginBottom: 4 }}>💾 データのバックアップ</div>
              <div style={{ fontSize: 11, color: "#888", marginBottom: 12 }}>大事なデータを、まるごとファイルに保存できます。パソコンで開くと1日1回、自動でも保存されます。</div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button onClick={() => doBackup(false)} style={{ flex: 1, minWidth: 130, background: "linear-gradient(135deg, #6BCB77, #4CAF50)", color: "#fff", border: "none", borderRadius: 10, padding: "11px 0", fontWeight: 700, fontSize: 13, cursor: "pointer" }}>💾 今すぐバックアップ</button>
                <label style={{ flex: 1, minWidth: 130, background: "#fff", color: "#4CAF50", border: "1.5px solid #B7E4C7", borderRadius: 10, padding: "11px 0", fontWeight: 700, fontSize: 13, cursor: "pointer", textAlign: "center" }}>
                  📥 復元(読み込み)
                  <input type="file" accept="application/json,.json" onChange={(e) => { if (e.target.files && e.target.files[0]) { doRestore(e.target.files[0]); e.target.value = ""; } }} style={{ display: "none" }} />
                </label>
              </div>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <div style={{ fontWeight: 700, fontSize: 16 }}>キャスト一覧</div>
              <button onClick={() => setShowAddForm(!showAddForm)} style={{ background: "linear-gradient(135deg, #FF8FAB, #FF6B9D)", color: "#fff", border: "none", borderRadius: 10, padding: "10px 20px", fontWeight: 700, fontSize: 14, cursor: "pointer" }}>🌸 追加</button>
            </div>
            {showAddForm && (
              <div style={{ background: "#fff", borderRadius: 14, padding: 20, marginBottom: 16, border: "2px solid #FF8FAB" }}>
                <div style={{ fontWeight: 700, marginBottom: 12, color: "#FF6B9D" }}>新しいキャストを追加</div>
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                  <input placeholder="源氏名" value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addCast()} style={{ flex: 1, minWidth: 140, border: "1.5px solid #FFD9E8", borderRadius: 8, padding: "10px 14px", fontSize: 14, outline: "none" }} />
                  <input placeholder="ランク(自由入力)" value={newRank} onChange={(e) => setNewRank(e.target.value)} style={{ border: "1.5px solid #FFD9E8", borderRadius: 8, padding: "10px 14px", fontSize: 14, outline: "none", background: "#fff", minWidth: 120 }} />
                  <button onClick={addCast} style={{ background: "#FF8FAB", color: "#fff", border: "none", borderRadius: 8, padding: "10px 20px", fontWeight: 700, cursor: "pointer" }}>追加</button>
                  <button onClick={() => setShowAddForm(false)} style={{ background: "#FFF0F5", color: "#D4789F", border: "none", borderRadius: 8, padding: "10px 20px", fontWeight: 600, cursor: "pointer" }}>キャンセル</button>
                </div>
              </div>
            )}
            {cast.map((member, idx) => (
              <div key={member.id} style={{ background: "#fff", borderRadius: 14, padding: "16px 20px", marginBottom: 10, display: "flex", alignItems: "center", gap: 14 }}>
                {editingCast?.id !== member.id && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 2, flexShrink: 0 }}>
                    <button onClick={() => moveCast(idx, -1)} disabled={idx === 0} title="上へ" style={{ width: 30, height: 24, border: "1px solid #FFD9E8", borderRadius: 6, background: idx === 0 ? "#f7f7f7" : "#fff", color: idx === 0 ? "#ccc" : "#FF6B9D", cursor: idx === 0 ? "default" : "pointer", fontSize: 13, fontWeight: 800, lineHeight: 1 }}>▲</button>
                    <button onClick={() => moveCast(idx, 1)} disabled={idx === cast.length - 1} title="下へ" style={{ width: 30, height: 24, border: "1px solid #FFD9E8", borderRadius: 6, background: idx === cast.length - 1 ? "#f7f7f7" : "#fff", color: idx === cast.length - 1 ? "#ccc" : "#FF6B9D", cursor: idx === cast.length - 1 ? "default" : "pointer", fontSize: 13, fontWeight: 800, lineHeight: 1 }}>▼</button>
                  </div>
                )}
                <div style={{ width: 46, height: 46, borderRadius: "50%", background: `linear-gradient(135deg, ${rankColor(member.rank)}, #FF8FAB)`, display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontWeight: 800, fontSize: 20 }}>{member.name[0]}</div>
                {editingCast?.id === member.id ? (
                  <div style={{ flex: 1, display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <input value={editingCast.name} onChange={(e) => setEditingCast({ ...editingCast, name: e.target.value })} style={{ flex: 1, minWidth: 120, border: "1.5px solid #FF8FAB", borderRadius: 8, padding: "8px 12px", fontSize: 14, outline: "none" }} />
                    <input placeholder="ランク(自由入力)" value={editingCast.rank} onChange={(e) => setEditingCast({ ...editingCast, rank: e.target.value })} style={{ border: "1.5px solid #FFD9E8", borderRadius: 8, padding: "8px 12px", fontSize: 14, outline: "none", background: "#fff", minWidth: 120 }} />
                    <input placeholder="🔑 パスワード(半角英数)" maxLength={PW_MAX} value={editingCast.password || ""} onChange={(e) => setEditingCast({ ...editingCast, password: e.target.value })} style={{ border: "1.5px solid #FFC93C", borderRadius: 8, padding: "8px 12px", fontSize: 14, outline: "none", background: "#FFFDF5", minWidth: 150 }} />
                    <button onClick={saveEdit} style={{ background: "#FF8FAB", color: "#fff", border: "none", borderRadius: 8, padding: "8px 16px", fontWeight: 700, cursor: "pointer" }}>保存</button>
                    <button onClick={() => setEditingCast(null)} style={{ background: "#FFF0F5", color: "#D4789F", border: "none", borderRadius: 8, padding: "8px 16px", fontWeight: 600, cursor: "pointer" }}>キャンセル</button>
                  </div>
                ) : (
                  <>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 700, fontSize: 16 }}>{member.name}</div>
                      <div style={{ fontSize: 12, fontWeight: 700, color: rankColor(member.rank), marginTop: 2 }}>{member.rank}</div>
                      <div style={{ fontSize: 11, marginTop: 3, fontWeight: 700, color: passwordOf(member) ? "#c9971a" : "#FF6B6B" }}>
                        🔑 {passwordOf(member) || "パスワード未設定"}
                      </div>
                      <div style={{ fontSize: 11, marginTop: 3, fontWeight: 700, color: castLine[String(member.id)]?.lineUserId ? "#04A544" : "#aaa" }}>
                        {fullFeatures ? (castLine[String(member.id)]?.lineUserId ? "📩 LINE登録済み" : "📩 LINE未登録") : ""}
                      </div>
                      <div style={{ display: "flex", gap: 10, marginTop: 6 }}>
                        <span style={{ fontSize: 11, color: "#FF6B6B" }}>本指名 {totalStat(member.id, "douhan")}</span>
                        <span style={{ fontSize: 11, color: "#FFC93C" }}>姫指名 {totalStat(member.id, "shimei")}</span>
                        <span style={{ fontSize: 11, color: "#FF7A7A" }}>当日欠勤 {monthKekkinTotal(member.id)}回</span>
                      </div>
                    </div>
                    <button onClick={() => setEditingCast({ ...member, password: passwordOf(member) })} style={{ background: "#FFF0F5", border: "none", borderRadius: 8, padding: "8px 14px", cursor: "pointer", color: "#FF6B9D", fontWeight: 600, fontSize: 13 }}>編集</button>
                    <button onClick={() => removeCast(member.id)} style={{ background: "#fff0f0", border: "none", borderRadius: 8, padding: "8px 14px", cursor: "pointer", color: "#FF6B6B", fontWeight: 600, fontSize: 13 }}>完全に削除</button>
                  </>
                )}
              </div>
            ))}
          </div>
        )}

        {tab === "interview" && <InterviewTab base={shopBase} />}

        {tab === "commission" && (
          <Suspense fallback={<div style={{ padding: "28px 16px", textAlign: "center", color: "#D4789F" }}>読み込み中...</div>}>
            <CommissionApp base={`${shopBase}/commission`} user={user} />
          </Suspense>
        )}

        {tab === "requests" && (
          <div>
            <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 16 }}>{fullFeatures ? "LINEからの希望シフト" : "キャストからの希望シフト"}</div>

            <div style={{ background: "#fff", borderRadius: 14, padding: "14px 18px", marginBottom: 16, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 13, color: "#5C3344" }}>LINE提出画面に確定シフト表を表示</div>
                <div style={{ fontSize: 11, color: "#D4789F", marginTop: 2 }}>キャストの希望提出画面で、確定済みシフトを見せるかどうかです</div>
              </div>
              <button
                onClick={() => updateSettings({ ...settings, showConfirmedShifts: !settings.showConfirmedShifts })}
                style={{
                  width: 52,
                  height: 30,
                  borderRadius: 20,
                  border: "none",
                  cursor: "pointer",
                  background: settings.showConfirmedShifts ? "linear-gradient(135deg, #FF8FAB, #FF6B9D)" : "#e0e0e0",
                  position: "relative",
                  flexShrink: 0,
                  marginLeft: 12,
                }}
              >
                <div
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: "50%",
                    background: "#fff",
                    position: "absolute",
                    top: 3,
                    left: settings.showConfirmedShifts ? 25 : 3,
                    transition: "left 0.15s",
                    boxShadow: "0 1px 3px rgba(0,0,0,0.3)",
                  }}
                />
              </button>
            </div>

            {/* シフトLINEのお知らせ文(LINE送信と同じく、フル機能のお店だけ) */}
            {fullFeatures && <ShiftNoticeCard value={settings.shiftNotice} onSave={saveShiftNotice} />}

            {/* 抽選・LINE送信は、フル機能のお店(自分のお店)だけ */}
            {fullFeatures && (
            <div style={{ background: "#fff", borderRadius: 14, padding: "16px 18px", marginBottom: 16, border: "2px solid #FFD9E8" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14, color: "#FF6B9D" }}>🎰 全額雑費無料抽選</div>
                  <div style={{ fontSize: 11, color: "#D4789F", marginTop: 2 }}>シフトLINEに抽選リンクを付けます(当たると当日雑費無料)</div>
                </div>
                <button
                  onClick={() => updateSettings({ ...settings, lotteryEnabled: !settings.lotteryEnabled })}
                  style={{ width: 52, height: 30, borderRadius: 20, border: "none", cursor: "pointer", background: settings.lotteryEnabled ? "linear-gradient(135deg, #FF8FAB, #FF6B9D)" : "#e0e0e0", position: "relative", flexShrink: 0, marginLeft: 12 }}
                >
                  <div style={{ width: 24, height: 24, borderRadius: "50%", background: "#fff", position: "absolute", top: 3, left: settings.lotteryEnabled ? 25 : 3, transition: "left 0.15s", boxShadow: "0 1px 3px rgba(0,0,0,0.3)" }} />
                </button>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14, paddingTop: 12, borderTop: "1px solid #FFF0F5" }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: "#5C3344" }}>当たる確率</div>
                <input
                  type="number"
                  step="0.0001"
                  value={settings.lotteryProb != null ? settings.lotteryProb : 0.0001}
                  onChange={(e) => updateSettings({ ...settings, lotteryProb: parseFloat(e.target.value) || 0 })}
                  style={{ width: 120, border: "1.5px solid #FFD9E8", borderRadius: 8, padding: "8px 10px", fontSize: 14, fontWeight: 700, color: "#5C3344", outline: "none", textAlign: "right" }}
                />
                <div style={{ fontSize: 13, fontWeight: 700, color: "#FF6B9D" }}>%</div>
              </div>
              <div style={{ fontSize: 10, color: "#999", marginBottom: 14 }}>例: 1 = 100人に1人 / 10 = 10人に1人 / 0.0001 = 100万人に1人</div>

              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: "#5C3344" }}>出勤1日ごとに上がる確率</div>
                <input
                  type="number"
                  step="0.1"
                  value={settings.lotteryPerShift != null ? settings.lotteryPerShift : 0}
                  onChange={(e) => updateSettings({ ...settings, lotteryPerShift: parseFloat(e.target.value) || 0 })}
                  style={{ width: 80, border: "1.5px solid #FFD9E8", borderRadius: 8, padding: "8px 10px", fontSize: 14, fontWeight: 700, color: "#5C3344", outline: "none", textAlign: "right" }}
                />
                <div style={{ fontSize: 13, fontWeight: 700, color: "#FF6B9D" }}>%</div>
              </div>
              <div style={{ fontSize: 10, color: "#999", marginBottom: 14 }}>例: 2 → 今週3日出勤なら当たる確率が +6%。0なら出勤数で変わりません</div>

              <div style={{ marginBottom: 14, paddingTop: 12, borderTop: "1px solid #FFF0F5" }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: "#5C3344", marginBottom: 6 }}>🏠 今日の空き状況(抽選ページに表示されます)</div>
                <textarea
                  placeholder="例: 本日20時以降、空きあります／満室に近いです など"
                  value={settings.lotteryVacancy || ""}
                  onChange={(e) => updateSettings({ ...settings, lotteryVacancy: e.target.value })}
                  rows={3}
                  style={{ width: "100%", boxSizing: "border-box", border: "1.5px solid #FFD9E8", borderRadius: 8, padding: "10px 12px", fontSize: 14, color: "#5C3344", outline: "none", resize: "vertical", fontFamily: "inherit" }}
                />
              </div>

              <button
                onClick={openLotteryModal}
                style={{ width: "100%", background: "linear-gradient(135deg, #06C755, #04A544)", border: "none", borderRadius: 10, padding: "12px 0", fontWeight: 800, fontSize: 14, cursor: "pointer", color: "#fff", boxShadow: "0 2px 8px rgba(6,199,85,0.3)", marginBottom: 14 }}
              >
                📩 抽選＆空き状況をLINE送信
              </button>

              <button
                onClick={() => openLineModal(dates)}
                style={{ width: "100%", background: "linear-gradient(135deg, #06C755, #04A544)", border: "none", borderRadius: 10, padding: "12px 0", fontWeight: 800, fontSize: 14, cursor: "pointer", color: "#fff", boxShadow: "0 2px 8px rgba(6,199,85,0.3)", marginBottom: 14 }}
              >
                📩 LINEで送信
              </button>

              {(() => {
                // 抽選記録は lottery/<userId>/<日付> のネスト構造。全部平らにして集計
                const entries = [];
                Object.values(lotteryData || {}).forEach((byDate) => {
                  if (byDate && typeof byDate === "object") {
                    Object.values(byDate).forEach((rec) => { if (rec && rec.result) entries.push(rec); });
                  }
                });
                const winners = entries.filter((e) => e.result === "win");
                const winNames = [...new Set(winners.map((w) => w.castName))];
                return (
                  <div style={{ background: "#FFF9E5", borderRadius: 10, padding: "10px 12px", marginBottom: 12 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: "#C97F0A", marginBottom: 4 }}>🎉 当選(のべ{winners.length}回) / 参加のべ {entries.length}回</div>
                    {winNames.length === 0 ? (
                      <div style={{ fontSize: 11, color: "#9A7B3A" }}>まだ当選者はいません</div>
                    ) : (
                      <div style={{ fontSize: 12, color: "#5C3344" }}>{winNames.join("、")}</div>
                    )}
                  </div>
                );
              })()}

              <button
                onClick={() => {
                  if (window.confirm("全員の抽選記録をリセットします。もう一度みんなが引けるようになります。よろしいですか?")) {
                    set(ref(db, `${shopBase}/lottery`), null);
                  }
                }}
                style={{ width: "100%", background: "#fff", color: "#FF6B6B", border: "1.5px solid #FFC0C0", borderRadius: 10, padding: "10px 0", fontWeight: 700, fontSize: 13, cursor: "pointer" }}
              >
                🔄 抽選をリセット(全員もう一度引ける)
              </button>
            </div>
            )}

            {pendingRequests.length === 0 && (
              <div style={{ textAlign: "center", color: "#D4789F", padding: 40, background: "#fff", borderRadius: 14 }}>
                現在、届いている希望シフトはありません
              </div>
            )}
            {pendingRequests.map(([key, req]) => {
              const member = cast.find((c) => String(c.id) === String(req.castId));
              const entryList = Object.entries(req.entries || {}).sort(
                (a, b) => new Date(a[0]) - new Date(b[0])
              );
              return (
                <div key={key} style={{ background: "#fff", borderRadius: 14, padding: 16, marginBottom: 12, border: req.status === "approved" ? "2px solid #B7E4C7" : "2px solid #FFD9E8" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 15, display: "flex", alignItems: "center", gap: 8 }}>
                        {member?.name || "不明なキャスト"}
                        {req.status === "approved" && (
                          <span style={{ fontSize: 10, fontWeight: 700, color: "#fff", background: "#4CAF50", borderRadius: 6, padding: "2px 8px" }}>反映済み</span>
                        )}
                      </div>
                      <div style={{ fontSize: 11, color: "#D4789F" }}>
                        {req.lineName ? `LINE: ${req.lineName}` : ""}
                      </div>
                    </div>
                    <div style={{ fontSize: 11, color: "#D4789F" }}>
                      {(() => {
                        // いつの希望か(週なら「9/7〜の週」、月なら「2026年9月分」)
                        const ws = req.weekStart ? new Date(req.weekStart) : null;
                        if (!ws || isNaN(ws.getTime())) return "";
                        return req.periodType === "month"
                          ? `${ws.getFullYear()}年${ws.getMonth() + 1}月分`
                          : `${ws.getMonth() + 1}/${ws.getDate()}〜の週`;
                      })()}
                    </div>
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
                    {entryList.map(([dateStr, entry]) => {
                      const d = new Date(dateStr);
                      const isWork = entry.status === "work";
                      return (
                        <div key={dateStr} style={{ background: isWork ? "#FFF0F5" : "#f5f5f5", borderRadius: 8, padding: "6px 10px", fontSize: 12 }}>
                          <div style={{ fontWeight: 700 }}>{d.getMonth() + 1}/{d.getDate()}({DAYS[(d.getDay() + 6) % 7]})</div>
                          <div style={{ color: isWork ? "#FF6B9D" : "#999" }}>
                            {isWork ? `${entry.in || "?"}〜${entry.out || "?"}` : "休み希望"}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    {req.status === "approved" ? (
                      <button onClick={() => approveRequest(key, req)} style={{ flex: 1, background: "#EAF7EC", color: "#4CAF50", border: "1.5px solid #B7E4C7", borderRadius: 8, padding: "10px 0", fontWeight: 700, cursor: "pointer" }}>
                        ✓ 反映済み(もう一度反映する)
                      </button>
                    ) : (
                      <button onClick={() => approveRequest(key, req)} style={{ flex: 1, background: "linear-gradient(135deg, #6BCB77, #4CAF50)", color: "#fff", border: "none", borderRadius: 8, padding: "10px 0", fontWeight: 700, cursor: "pointer" }}>
                        承認してシフトに反映
                      </button>
                    )}
                    <button onClick={() => deleteRequest(key)} style={{ background: "#fff0f0", color: "#FF6B6B", border: "none", borderRadius: 8, padding: "10px 16px", fontWeight: 600, cursor: "pointer" }}>
                      削除
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {scheduleDayModal && (() => {
        const dateStr = scheduleDayModal;
        const d = new Date(dateStr);
        const WD = ["日", "月", "火", "水", "木", "金", "土"];
        const plans = Object.entries(schedule[dateStr] || {});
        return (
          <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 100 }} onClick={() => { setScheduleDayModal(null); setNewPlanText(""); }}>
            <div style={{ background: "#fff", borderRadius: 20, padding: 24, width: 360, maxWidth: "92vw", maxHeight: "85vh", overflowY: "auto" }} onClick={(e) => e.stopPropagation()}>
              <div style={{ fontWeight: 800, fontSize: 17, marginBottom: 14, color: "#5C3344" }}>📅 {d.getMonth() + 1}/{d.getDate()}({WD[d.getDay()]})の予定</div>

              <div style={{ marginBottom: 16 }}>
                {plans.length === 0 && <div style={{ fontSize: 13, color: "#999", padding: "8px 0" }}>まだ予定はありません</div>}
                {plans.map(([id, p]) => {
                  const t = PLAN_TYPES[p.type] || PLAN_TYPES.memo;
                  const gUrl = gcalUrl(dateStr, p.text, `${t.label}(キャスト管理の予定表から)`);
                  return (
                    <div key={id} style={{ background: t.bg, borderRadius: 8, padding: "8px 10px", marginBottom: 6 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <span style={{ fontSize: 14 }}>{t.emoji}</span>
                        <span style={{ flex: 1, minWidth: 0, fontSize: 13, color: t.color, fontWeight: 600, wordBreak: "break-word" }}>{p.text}</span>
                        <button onClick={() => removePlan(dateStr, id)} style={{ background: "none", border: "none", color: "#FF6B6B", cursor: "pointer", fontSize: 16, fontWeight: 700 }}>×</button>
                      </div>
                      {/* Google カレンダーの「予定を追加」の画面を開く(開くだけ。「保存」は、Google カレンダーで押す) */}
                      {gUrl && <a href={gUrl} target="_blank" rel="noopener noreferrer" style={{ display: "inline-block", marginTop: 6, background: "#fff", border: "1.5px solid #4285F4", color: "#1a56c4", borderRadius: 999, padding: "6px 12px", fontSize: 12, fontWeight: 800, textDecoration: "none", lineHeight: "18px" }}>📅 Googleカレンダーに入れる</a>}
                    </div>
                  );
                })}
              </div>

              <div style={{ borderTop: "1px solid #F3F3F3", paddingTop: 14 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: "#5C3344", marginBottom: 8 }}>新しい予定を追加</div>
                <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
                  {Object.entries(PLAN_TYPES).map(([k, v]) => (
                    <button key={k} onClick={() => setNewPlanType(k)} style={{ flex: 1, border: newPlanType === k ? "none" : `1px solid ${v.color}55`, borderRadius: 8, padding: "6px 2px", background: newPlanType === k ? v.color : "#fff", color: newPlanType === k ? "#fff" : v.color, fontWeight: 700, fontSize: 10, cursor: "pointer" }}>
                      {v.emoji}<br />{v.label}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  placeholder="内容を入力(例: イベント、通院、備品発注)"
                  value={newPlanText}
                  onChange={(e) => setNewPlanText(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { addPlan(dateStr, newPlanType, newPlanText); setNewPlanText(""); } }}
                  style={{ width: "100%", boxSizing: "border-box", border: "1.5px solid #FFD9E8", borderRadius: 8, padding: "10px 12px", fontSize: 14, outline: "none", marginBottom: 10 }}
                />
                <button onClick={() => { addPlan(dateStr, newPlanType, newPlanText); setNewPlanText(""); }} style={{ width: "100%", background: "linear-gradient(135deg, #FFB6D5, #FF8FAB)", color: "#fff", border: "none", borderRadius: 10, padding: "11px 0", fontWeight: 800, fontSize: 14, cursor: "pointer", marginBottom: 8 }}>追加する</button>
                <button onClick={() => { setScheduleDayModal(null); setNewPlanText(""); }} style={{ width: "100%", background: "#fff", color: "#888", border: "1px solid #ddd", borderRadius: 10, padding: "9px 0", fontWeight: 700, fontSize: 13, cursor: "pointer" }}>閉じる</button>
              </div>
            </div>
          </div>
        );
      })()}

      {magnumModal && (() => {
        const m = magnumModal;
        const set = (patch) => setMagnumModal((x) => (x ? { ...x, ...patch, msg: "" } : x));
        const dates = magnumDates(m.start, Number.isInteger(Number(m.days)) && Number(m.days) >= 1 && Number(m.days) <= MAGNUM_MAX_DAYS ? Number(m.days) : 0);
        const input = { width: "100%", boxSizing: "border-box", padding: "9px 10px", borderRadius: 8, border: "1.5px solid #F0C9A0", fontSize: 15, fontFamily: "inherit", marginTop: 4 };
        const label = { display: "block", fontSize: 12, fontWeight: 700, color: "#9A5A1E", marginBottom: 12 };
        const done = m.msg.startsWith("「");
        const bad = m.msg && !done && !m.busy;
        return (
          <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 100 }} onClick={() => !m.busy && setMagnumModal(null)}>
            <div style={{ background: "#fff", borderRadius: 20, padding: 24, width: 360, maxWidth: "92vw", maxHeight: "88vh", overflowY: "auto", border: "2px solid #F07C2A" }} onClick={(e) => e.stopPropagation()}>
              <div style={{ fontWeight: 800, fontSize: 17, marginBottom: 4, color: "#C45E10" }}>📊 マグナム書き出し</div>
              <div style={{ fontSize: 12, color: "#888", marginBottom: 14, lineHeight: 1.6 }}>出勤を、マグナム用の Excel（シート「スケジュール」）にして、ダウンロードします。休みと、時間を入れていない日は、空のマスです。</div>
              <label style={label}>開始日
                <input type="date" style={input} value={m.start} onChange={(e) => set({ start: e.target.value })} />
              </label>
              <label style={label}>日数（1〜{MAGNUM_MAX_DAYS}）
                <input type="number" min="1" max={MAGNUM_MAX_DAYS} inputMode="numeric" style={input} value={m.days} onChange={(e) => set({ days: e.target.value })} />
              </label>
              <label style={label}>店舗コード
                <input type="text" style={input} value={m.code} onChange={(e) => set({ code: e.target.value })} />
              </label>
              <label style={label}>店舗名
                <input type="text" style={input} value={m.shop} onChange={(e) => set({ shop: e.target.value })} />
              </label>
              <div style={{ fontSize: 12, color: "#666", background: "#FFF6EC", borderRadius: 8, padding: "8px 10px", marginBottom: 12, lineHeight: 1.6 }}>
                {dates.length > 0 ? `${dates[0].ymd} 〜 ${dates[dates.length - 1].ymd}（${dates.length}日）／女性${cast.length}人` : "開始日と日数を入れてください。"}
              </div>
              {m.msg && (
                <div style={{ fontSize: 12, fontWeight: 700, lineHeight: 1.6, marginBottom: 12, padding: "8px 10px", borderRadius: 8, background: bad ? "#FFEBEE" : "#E8F5E9", color: bad ? "#B71C1C" : "#1B5E20" }}>{m.msg}</div>
              )}
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={() => setMagnumModal(null)} disabled={m.busy} style={{ flex: 1, padding: "11px 0", borderRadius: 10, border: "1px solid #ccc", background: "#fff", color: "#666", fontWeight: 700, fontSize: 14, cursor: m.busy ? "default" : "pointer" }}>{done ? "閉じる" : "やめる"}</button>
                <button onClick={runMagnum} disabled={m.busy} style={{ flex: 2, padding: "11px 0", borderRadius: 10, border: "none", background: "linear-gradient(135deg, #FFB26B, #F07C2A)", color: "#fff", fontWeight: 800, fontSize: 14, cursor: m.busy ? "default" : "pointer", opacity: m.busy ? 0.6 : 1 }}>{m.busy ? "作っています..." : "書き出す"}</button>
              </div>
            </div>
          </div>
        );
      })()}

      {lineModal && (() => {
        const rows = lineModal.rows;
        const registered = rows.filter((r) => r.registered);
        const notRegistered = rows.filter((r) => !r.registered);
        const checkedCount = rows.filter((r) => r.checked && r.registered).length;
        const problemRows = rows.filter((r) => r.registered && r.days.some((d) => d.state === "partial"));
        return (
          <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 100 }} onClick={() => !lineSending && setLineModal(null)}>
            <div style={{ background: "#fff", borderRadius: 20, padding: 24, width: 360, maxWidth: "92vw", maxHeight: "85vh", overflowY: "auto", border: "2px solid #06C755" }} onClick={(e) => e.stopPropagation()}>
              <div style={{ fontWeight: 800, fontSize: 17, marginBottom: 4, color: "#04A544" }}>{lineModal.mode === "lottery" ? "🎰 抽選＆空き状況を送信" : "📩 LINEで送信"}</div>
              <div style={{ fontSize: 12, color: "#888", marginBottom: 14 }}>{lineModal.mode === "lottery" ? "送る人にチェックを入れてください。抽選リンクと空き状況が届きます。" : `送る人にチェックを入れてください。${lineModal.periodLabel || "来週"}のシフト(${lineModal.dateList.length}日ぶん)が届きます。`}</div>

              {problemRows.length > 0 && (
                <div style={{ background: "#FFEBEE", border: "1px solid #F4B6BE", borderRadius: 10, padding: "9px 12px", marginBottom: 12, fontSize: 12, color: "#B71C1C", fontWeight: 700, lineHeight: 1.6 }}>
                  ⚠ 時間が足りない日がある人が、{problemRows.length}人います（下の赤い字）。表で時間を入れてから送ると、LINEに時間が出ます。このまま送ると、その日は「出勤（時間は、あとでお知らせします）」と送られます。
                </div>
              )}

              <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
                <button onClick={() => setLineModal((m) => ({ ...m, rows: m.rows.map((r) => r.registered ? { ...r, checked: true } : r) }))} style={{ flex: 1, fontSize: 12, padding: "6px 0", borderRadius: 8, border: "1px solid #06C755", background: "#fff", color: "#04A544", cursor: "pointer", fontWeight: 700 }}>全員チェック</button>
                <button onClick={() => setLineModal((m) => ({ ...m, rows: m.rows.map((r) => ({ ...r, checked: false })) }))} style={{ flex: 1, fontSize: 12, padding: "6px 0", borderRadius: 8, border: "1px solid #ccc", background: "#fff", color: "#666", cursor: "pointer", fontWeight: 700 }}>全部はずす</button>
              </div>

              <div style={{ marginBottom: 12 }}>
                {registered.map((r) => {
                  const open = lineModal.previewId === r.castId;
                  return (
                    <div key={r.castId} style={{ padding: "8px 6px", borderBottom: "1px solid #F3F3F3" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <label style={{ flex: 1, display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}>
                          <input type="checkbox" checked={r.checked} onChange={() => toggleLineTarget(r.castId)} style={{ width: 18, height: 18 }} />
                          <span style={{ fontWeight: 600 }}>{r.castName}さん</span>
                        </label>
                        <button type="button" onClick={() => setLineModal((m) => ({ ...m, previewId: m.previewId === r.castId ? null : r.castId }))} style={{ fontSize: 11, padding: "4px 10px", borderRadius: 8, border: "1px solid #06C755", background: open ? "#E8F8EE" : "#fff", color: "#04A544", cursor: "pointer", fontWeight: 700 }}>{open ? "閉じる" : "文面を見る"}</button>
                      </div>
                      {r.days.filter((d) => d.state === "partial").map((d) => (
                        <div key={d.date} style={{ marginLeft: 28, fontSize: 11, color: "#D32F2F", fontWeight: 700 }}>⚠ {d.date}({d.weekday}) {d.problem}</div>
                      ))}
                      {open && (
                        <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", fontFamily: "inherit", fontSize: 12, lineHeight: 1.55, background: "#F6FBF7", border: "1px solid #CDE9D3", borderRadius: 8, padding: 10, margin: "8px 0 0", maxHeight: 240, overflowY: "auto" }}>{lineTextFor(r)}</pre>
                      )}
                    </div>
                  );
                })}
                {registered.length === 0 && (
                  <div style={{ fontSize: 13, color: "#999", padding: "10px 0" }}>送れる人がまだいません。キャストさんに希望シフトを一度提出してもらってください。</div>
                )}
              </div>

              {notRegistered.length > 0 && (
                <div style={{ background: "#FFF6E5", borderRadius: 10, padding: "10px 12px", marginBottom: 14, fontSize: 12, color: "#9A7B3A" }}>
                  <div style={{ fontWeight: 700, marginBottom: 4 }}>まだLINE未登録（{notRegistered.length}人）</div>
                  <div>{notRegistered.map((r) => r.castName).join("、")}</div>
                  <div style={{ marginTop: 4 }}>希望シフトを一度提出すると送れるようになります。</div>
                </div>
              )}

              <button onClick={doSendLine} disabled={lineSending || checkedCount === 0} style={{ width: "100%", background: lineSending || checkedCount === 0 ? "#B7E4C7" : "linear-gradient(135deg, #06C755, #04A544)", color: "#fff", border: "none", borderRadius: 12, padding: "13px 0", fontWeight: 800, fontSize: 15, cursor: lineSending || checkedCount === 0 ? "default" : "pointer", marginBottom: 8 }}>
                {lineSending ? "送信中..." : `この${checkedCount}人に送信する`}
              </button>
              <button onClick={() => !lineSending && setLineModal(null)} style={{ width: "100%", background: "#fff", color: "#888", border: "1px solid #ddd", borderRadius: 12, padding: "10px 0", fontWeight: 700, fontSize: 14, cursor: "pointer" }}>閉じる</button>
            </div>
          </div>
        );
      })()}

      {detailModal && (() => {
        const { castId, dateStr } = detailModal;
        const stat = getStat(castId, dateStr);
        const member = cast.find((c) => c.id === castId);
        return (
          <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 100 }} onClick={closeDetail}>
            <div style={{ background: "#fff", borderRadius: 20, padding: 28, minWidth: 300, border: "2px solid #FF8FAB" }} onClick={(e) => e.stopPropagation()}>
              <div style={{ fontWeight: 800, fontSize: 18, marginBottom: 6 }}>{member?.name}</div>
              <div style={{ fontSize: 12, color: "#D4789F", marginBottom: 20 }}>{dateStr}</div>
              {[{ key: "douhan", label: "本指名", color: "#FF6B6B", emoji: "💖" }, { key: "shimei", label: "姫指名", color: "#FFC93C", emoji: "⭐" }].map(({ key, label, color, emoji }) => (
                <div key={key} style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 14 }}>
                  <div style={{ fontSize: 20 }}>{emoji}</div>
                  <div style={{ flex: 1, fontWeight: 600 }}>{label}</div>
                  <button onClick={() => updateStat(castId, dateStr, { [key]: Math.max(0, (stat[key] || 0) - 1) })} style={{ width: 32, height: 32, border: "none", borderRadius: 8, background: "#FFF0F5", color: "#5C3344", fontSize: 18, cursor: "pointer", fontWeight: 700 }}>－</button>
                  <div style={{ width: 36, textAlign: "center", fontWeight: 800, fontSize: 20, color }}>{stat[key] || 0}</div>
                  <button onClick={() => updateStat(castId, dateStr, { [key]: (stat[key] || 0) + 1 })} style={{ width: 32, height: 32, border: "none", borderRadius: 8, background: color, color: "#fff", fontSize: 18, cursor: "pointer", fontWeight: 700 }}>＋</button>
                </div>
              ))}
              <div style={{ borderTop: "1px solid #FFF0F5", paddingTop: 14, marginTop: 4, marginBottom: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <div style={{ fontSize: 20 }}>💰</div>
                  <div style={{ flex: 1, fontWeight: 600 }}>雑費</div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, background: "#F2FBFD", borderRadius: 10, padding: "8px 12px", border: "1.5px solid #BEE9F3", marginTop: 8 }}>
                  <span style={{ fontSize: 16, fontWeight: 700, color: "#5DC9E2" }}>¥</span>
                  <input
                    type="number"
                    placeholder="0"
                    value={stat.drink || ""}
                    onChange={(e) => updateStat(castId, dateStr, { drink: e.target.value })}
                    style={{ flex: 1, border: "none", background: "transparent", fontSize: 16, fontWeight: 700, color: "#5C3344", outline: "none" }}
                  />
                </div>
              </div>
              <div style={{ borderTop: "1px solid #FFF0F5", paddingTop: 14, marginTop: 4, marginBottom: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <div style={{ fontSize: 20 }}>💴</div>
                  <div style={{ flex: 1, fontWeight: 600 }}>個人売上</div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, background: "#FFF5F8", borderRadius: 10, padding: "8px 12px", border: "1.5px solid #FFD9E8", marginTop: 8 }}>
                  <span style={{ fontSize: 16, fontWeight: 700, color: "#FFB6D5" }}>¥</span>
                  <input
                    type="number"
                    placeholder="0"
                    value={stat.sales || ""}
                    onChange={(e) => updateStat(castId, dateStr, { sales: e.target.value })}
                    style={{ flex: 1, border: "none", background: "transparent", fontSize: 16, fontWeight: 700, color: "#5C3344", outline: "none" }}
                  />
                </div>
              </div>
              <div style={{ borderTop: "1px solid #FFF0F5", paddingTop: 14, marginTop: 4, marginBottom: 8 }}>
                <button onClick={() => updateShift(castId, dateStr, { kekkin: !getShift(castId, dateStr).kekkin })} style={{ width: "100%", border: getShift(castId, dateStr).kekkin ? "none" : "1.5px solid #FF9A9A", borderRadius: 10, padding: "10px 0", fontWeight: 800, fontSize: 14, cursor: "pointer", background: getShift(castId, dateStr).kekkin ? "linear-gradient(135deg, #FF7A7A, #FF5252)" : "#fff", color: getShift(castId, dateStr).kekkin ? "#fff" : "#FF6B6B" }}>
                  {getShift(castId, dateStr).kekkin ? "🚫 当日欠勤(取り消すにはもう一度)" : "🚫 当日欠勤にする"}
                </button>
              </div>
              <button onClick={closeDetail} style={{ width: "100%", background: "linear-gradient(135deg, #FF8FAB, #FF6B9D)", color: "#fff", border: "none", borderRadius: 10, padding: "12px 0", fontWeight: 700, fontSize: 15, cursor: "pointer", marginTop: 8 }}>閉じる</button>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
