import { useState, useEffect } from "react";
import liff from "@line/liff";
import { db } from "./firebase";
import { ref, push, onValue, set, get } from "firebase/database";
import { pwToKey } from "./staff-lock";

const DAYS = ["月", "火", "水", "木", "金", "土", "日"];

// 黒地に白い線が交差する背景デザイン(App.jsxと共通デザイン)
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

function TimeSelect({ value, onChange }) {
  const [h, m] = (value || "").split(":");
  const hour = h || "";
  const minute = m || "";
  const setHour = (newH) => onChange(newH && minute ? `${newH}:${minute}` : newH ? `${newH}:00` : "");
  const setMinute = (newM) => onChange(hour ? `${hour}:${newM}` : "");
  const selectStyle = {
    flex: 1,
    padding: 8,
    borderRadius: 8,
    border: "1px solid #FFD9E8",
    background: "#fff",
    fontSize: 14,
  };
  return (
    <div style={{ display: "flex", gap: 4, flex: 1 }}>
      <select value={hour} onChange={(e) => setHour(e.target.value)} style={selectStyle}>
        <option value="">--</option>
        {Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0")).map((hh) => (
          <option key={hh} value={hh}>{hh}</option>
        ))}
      </select>
      <select value={minute} onChange={(e) => setMinute(e.target.value)} style={selectStyle}>
        <option value="">--</option>
        <option value="00">00</option>
        <option value="30">30</option>
      </select>
    </div>
  );
}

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

function getMonthDates(monthOffset = 1) {
  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth() + monthOffset, 1);
  const year = target.getFullYear();
  const month = target.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  return Array.from({ length: daysInMonth }, (_, i) => new Date(year, month, i + 1));
}

// 希望シフト提出  URL: /?request=1&shop=お店ID
export default function ShiftRequestForm({ shopId }) {
  const shopBase = `shops/${shopId}`;
  const [ready, setReady] = useState(false);
  const [liffId, setLiffId] = useState(null); // null = お店の設定をまだ読んでいない
  const [profile, setProfile] = useState(null);
  const [castList, setCastList] = useState([]);
  const [selectedCastId, setSelectedCastId] = useState("");
  const [entries, setEntries] = useState({});
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [requestView, setRequestView] = useState("week");
  const [monthOffset, setMonthOffset] = useState(1);
  const [showConfirmedShifts, setShowConfirmedShifts] = useState(true);

  // キャストごとのパスワード(名前を選んだあとに入力してもらう)
  const [castPwInput, setCastPwInput] = useState("");
  const [pwError, setPwError] = useState("");
  const selectedCast = castList.find((c) => String(c.id) === String(selectedCastId));
  const castPassword = (selectedCast && selectedCast.password) || "";
  // そのスマホで前に入れたパスワード(合っていれば入力を省略)
  const savedPw = typeof window !== "undefined" && selectedCastId ? localStorage.getItem("shiftReqPw_" + selectedCastId) : null;
  // お店が「キャストさんのページの鍵」をかけているか(null = まだ読んでいない)。かかっているとき、パスワードは、このスマホには届かない。
  // 合っているかだけを、データベースに聞く(src/staff-lock.js)
  const [locked, setLocked] = useState(null);
  const [verified, setVerified] = useState(null); // 本人と確かめられたもの。{ castId, pw }(パスワード) か { castId, line: true }(LINE の登録)
  const [checking, setChecking] = useState(false);
  const [autoChecking, setAutoChecking] = useState(false); // 名前を選んだあと、聞かずに確かめているあいだ
  const rememberPw = (castId, pw) => { try { localStorage.setItem("shiftReqPw_" + castId, pw); } catch {} };
  // パスワードが未設定の子は、そのまま進める(鍵がかかっていないときだけ)
  const passOk = locked === null ? false : locked ? !!verified && verified.castId === selectedCastId : !castPassword || savedPw === castPassword;

  // 鍵がかかっているとき: パスワードが合っているか聞く。"ok" / "wrong" / "error"(通信できない)
  // 「合っているときだけ読める場所」を読んでみる(中身は、いつも空)
  const probe = async (path) => {
    try { await get(ref(db, `${shopBase}/${path}`)); return "ok"; }
    catch (e) { return /permission/i.test(String((e && (e.code || e.message)) || e)) ? "wrong" : "error"; }
  };
  const askPassword = (castId, pw) => { const key = pwToKey(pw); return key ? probe(`castCheck/${castId}/${key}`) : Promise.resolve("wrong"); };
  const lineId = (profile && profile.userId) || "";
  useEffect(() => onValue(ref(db, `${shopBase}/staffLock`), (s) => setLocked(s.val() === true), () => setLocked(false)), [shopBase]);
  // 聞かずに確かめる: ① 開いている LINE が、その人の登録と同じ ② 前に入れたパスワードを覚えている
  useEffect(() => {
    if (!locked || !selectedCastId || (!lineId && !savedPw)) return undefined;
    let off = false;
    setAutoChecking(true);
    (async () => {
      if (lineId && (await probe(`lineCheck/${selectedCastId}/${lineId}`)) === "ok") return { castId: selectedCastId, line: true };
      if (savedPw && (await askPassword(selectedCastId, savedPw)) === "ok") return { castId: selectedCastId, pw: savedPw.trim() };
      return null;
    })().then((v) => {
      if (off) return;
      if (v) setVerified(v);
      setAutoChecking(false);
    });
    return () => { off = true; setAutoChecking(false); };
  }, [locked, selectedCastId, lineId]);

  const tryUnlock = async () => {
    if (locked) {
      const pw = castPwInput.trim();
      if (checking || !pw) return;
      setChecking(true); setPwError("");
      const r = await askPassword(selectedCastId, pw);
      setChecking(false);
      if (r === "ok") { rememberPw(selectedCastId, pw); setVerified({ castId: selectedCastId, pw }); setCastPwInput(""); }
      else { setPwError(r === "error" ? "通信できませんでした。もう一度押してください" : "パスワードがちがうか、まだ決まっていません。お店に聞いてください"); if (r === "wrong") setCastPwInput(""); }
      return;
    }
    if (castPwInput.trim() === castPassword) {
      localStorage.setItem("shiftReqPw_" + selectedCastId, castPassword);
      setCastPwInput("");
      setPwError("");
    } else {
      setPwError("パスワードがちがいます");
      setCastPwInput("");
    }
  };

  // 来週分の希望を出す想定(必要なら offset を 0 に変えて今週分にできます)
  const weekDates = getWeekDates(1);
  const monthDates = getMonthDates(monthOffset);
  const dates = requestView === "week" ? weekDates : monthDates;

  const switchView = (v) => {
    setRequestView(v);
    setEntries({});
  };

  // お店の設定(LIFF ID)がわかってから LINE にログインする
  useEffect(() => {
    if (liffId === null) return;
    if (!liffId) { setReady(true); return; }
    liff
      .init({ liffId })
      .then(() => {
        if (!liff.isLoggedIn()) {
          liff.login();
          return null;
        }
        return liff.getProfile();
      })
      .then((p) => {
        if (p) setProfile(p);
        setReady(true);
      })
      .catch((e) => setError("LINEの初期化に失敗しました: " + e.message));
  }, [liffId]);

  useEffect(() => {
    const castRef = ref(db, `${shopBase}/data/cast`);
    const unsub = onValue(castRef, (snap) => {
      const data = snap.val();
      if (data) setCastList(Array.isArray(data) ? data.filter(Boolean) : Object.values(data));
    });
    return () => unsub();
  }, [shopBase]);

  const [confirmedShifts, setConfirmedShifts] = useState({});

  useEffect(() => {
    const shiftsRef = ref(db, `${shopBase}/data/shifts`);
    const unsub = onValue(shiftsRef, (snap) => {
      setConfirmedShifts(snap.val() || {});
    });
    return () => unsub();
  }, [shopBase]);

  useEffect(() => {
    const settingsRef = ref(db, `${shopBase}/data/settings`);
    const unsub = onValue(settingsRef, (snap) => {
      const data = snap.val();
      // 未設定の場合は表示する(true)がデフォルト
      setShowConfirmedShifts(data && data.showConfirmedShifts === false ? false : true);
      setLiffId((data && data.liffId) || "");
    });
    return () => unsub();
  }, [shopBase]);

  const getConfirmedShift = (castId, dateStr) =>
    (confirmedShifts[castId] || {})[dateStr] || { status: "off", in: "", out: "" };

  const updateEntry = (dateStr, patch) => {
    setEntries((prev) => ({
      ...prev,
      [dateStr]: { ...(prev[dateStr] || { status: "off" }), ...patch },
    }));
  };

  const submit = () => {
    if (!selectedCastId) {
      setError("お名前を選択してください");
      return;
    }
    if (submitting) return; // 送信中の二重押し防止
    // 出勤希望なのに時間が入っていない日があれば、送信前に知らせる
    // (時間なしで送るとお店側で「?〜?」になり、確定シフトにも反映できないため)
    const missing = dates.filter((d) => {
      const e = entries[d.toDateString()];
      return e && e.status === "work" && (!e.in || !e.out);
    });
    if (missing.length > 0) {
      const list = missing.map((d) => `${d.getMonth() + 1}/${d.getDate()}`).join("、");
      setError(`出勤希望の日は開始と終了の時間を入れてください(${list})`);
      return;
    }
    setError("");
    setSubmitting(true);
    // 鍵がかかっているときは、本人の確かめのために、合っていたパスワードをつけて送る(お店のログインだけが読める場所に入る)
    // LINE の登録で確かめた人は、パスワードなし(LINE の ID が、登録と同じかを、データベースが見る)
    const proof = locked && verified && verified.pw ? { pw: pwToKey(verified.pw) } : {};
    // お知らせLINE送信用:この子の名前とLINEの対応を1か所にまとめて保存(最新の1件だけ残す)
    if (profile?.userId) {
      set(ref(db, `${shopBase}/castLine/${selectedCastId}`), {
        castId: selectedCastId,
        castName: (selectedCast && selectedCast.name) || "",
        lineUserId: profile.userId,
        lineName: profile.displayName || "",
        updatedAt: Date.now(),
        ...proof,
      }).then(() => (locked ? set(ref(db, `${shopBase}/lineCast/${profile.userId}`), String(selectedCastId)) : null)).catch(() => {});
    }
    const requestsRef = ref(db, `${shopBase}/shiftRequests`);
    push(requestsRef, {
      castId: selectedCastId,
      lineUserId: profile?.userId || null,
      lineName: profile?.displayName || null,
      periodType: requestView,
      weekStart: dates[0].toDateString(),
      entries,
      createdAt: Date.now(),
      status: "pending",
      ...proof,
    })
      .then(() => {
        setSubmitting(false);
        setSubmitted(true);
        // 完了メッセージが見えるように、画面をいちばん上に戻す
        window.scrollTo(0, 0);
      })
      .catch((e) => {
        // 保存に失敗したら、はっきり知らせてもう一度押せるようにする
        setSubmitting(false);
        if (locked && /permission/i.test(String((e && (e.code || e.message)) || e))) {
          // 開いているあいだに、お店がパスワードや LINE の登録を変えた。パスワードを入れてもらう(選んだ日と時間は、消さない)
          setVerified(null);
          setPwError("もう一度、確かめが必要です。パスワードを入れてください（わからないときは、お店に聞いてください）");
          window.scrollTo(0, 0);
          return;
        }
        setError("送信できませんでした。電波の良い場所で、もう一度「送信する」を押してください。");
      });
  };

  if (!ready) {
    return (
      <div style={{ minHeight: "100vh", padding: 60, textAlign: "center", color: "#D4789F", ...DARK_LINE_BG }}>
        読み込み中...
      </div>
    );
  }

  // お店側でLIFF IDが未設定でも、名前＋パスワードで提出できる(LINEでのお知らせだけ届かない)
  const noLine = !liffId;


  if (submitted) {
    return (
      <div
        style={{
          minHeight: "100vh",
          padding: 60,
          textAlign: "center",
          ...DARK_LINE_BG,
        }}
      >
        <div style={{ fontWeight: 700, fontSize: 18, color: "#FF6B9D", marginBottom: 16 }}>
          🌸 希望シフトを送信しました!
        </div>
        <div style={{ fontWeight: 600, fontSize: 14, color: "#5C3344", lineHeight: 1.7, maxWidth: 340, margin: "0 auto" }}>
          確認のご連絡が届きますので、少々お待ちください。<br />
          3分たっても返信が来ない場合はお問い合わせください。
        </div>
      </div>
    );
  }

  return (
    <div
      style={{
        fontFamily: "'Segoe UI','Noto Sans JP',sans-serif",
        minHeight: "100vh",
        ...DARK_LINE_BG,
        padding: 20,
      }}
    >
      <h2 style={{ color: "#5C3344", textAlign: "center", marginBottom: 4 }}>
        希望シフト提出
      </h2>
      {noLine && (
        <div style={{ textAlign: "center", fontSize: 11, color: "#D4789F", marginBottom: 12 }}>
          このお店はLINE連携なしで使っています(確定シフトはお店から直接お知らせがあります)
        </div>
      )}

      {showConfirmedShifts && (
      <div style={{ marginBottom: 16 }}>
        <div
          style={{ fontWeight: 700, color: "#5C3344", fontSize: 13, marginBottom: 6 }}
        >
          🌸 現在のシフト表(確定分)
        </div>
        <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 6 }}>
          {dates.map((d, i) => {
            const dateStr = d.toDateString();
            const isToday = d.toDateString() === new Date().toDateString();
            const working = castList
              .filter((c) => getConfirmedShift(c.id, dateStr).status !== "off")
              .sort((a, b) => (getConfirmedShift(a.id, dateStr).in || "99:99").localeCompare(getConfirmedShift(b.id, dateStr).in || "99:99"));
            return (
              <div
                key={i}
                style={{
                  background: isToday ? "rgba(255,199,60,0.15)" : "#fff",
                  borderRadius: 10,
                  padding: "6px 6px",
                  border: isToday ? "1.5px solid #FFC93C" : "1.5px solid #FFD9E8",
                  minWidth: 78,
                  flexShrink: 0,
                }}
              >
                <div style={{ textAlign: "center", marginBottom: 4 }}>
                  <div style={{ fontSize: 9, fontWeight: 700, color: "#D4789F" }}>
                    {requestView === "week" ? DAYS[i] : DAYS[(d.getDay() + 6) % 7]}
                  </div>
                  <div style={{ fontSize: 11, fontWeight: 800, color: isToday ? "#FFC93C" : "#5C3344" }}>
                    {d.getMonth() + 1}/{d.getDate()}
                  </div>
                </div>
                {working.length === 0 ? (
                  <div style={{ textAlign: "center", fontSize: 8, color: "#FFB6D5" }}>なし</div>
                ) : (
                  working.map((c) => {
                    const s = getConfirmedShift(c.id, dateStr);
                    return (
                      <div key={c.id} style={{ marginBottom: 2 }}>
                        <div style={{ fontSize: 9, fontWeight: 700, color: "#5C3344", textAlign: "center", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {c.name}
                        </div>
                        {s.in && (
                          <div style={{ fontSize: 8, color: "#D4789F", textAlign: "center" }}>
                            {s.in}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            );
          })}
        </div>
      </div>
      )}
      {false && profile && (
        <div
          style={{
            textAlign: "center",
            marginBottom: 16,
            color: "#D4789F",
            fontSize: 13,
          }}
        >
          LINE: {profile.displayName}
        </div>
      )}
      {error && (
        <div style={{ color: "#FF6B6B", textAlign: "center", marginBottom: 10 }}>
          {error}
        </div>
      )}

      <div style={{ marginBottom: 16 }}>
        <label style={{ fontWeight: 700, color: "#5C3344", fontSize: 13 }}>
          お名前を選択
        </label>
        <select
          value={selectedCastId}
          onChange={(e) => { setSelectedCastId(e.target.value); setCastPwInput(""); setPwError(""); }}
          style={{
            width: "100%",
            padding: 10,
            marginTop: 6,
            borderRadius: 8,
            border: "1px solid #FFD9E8",
          }}
        >
          <option value="">選択してください</option>
          {castList.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>

      {/* 名前を選んだあとのパスワード確認 */}
      {selectedCastId && !passOk && (locked === null || autoChecking) && (
        <div style={{ textAlign: "center", color: "#D4789F", padding: 16 }}>読み込み中...</div>
      )}
      {selectedCastId && !passOk && locked !== null && !autoChecking && (
        <div style={{ background: "#fff", borderRadius: 14, padding: "20px 18px", marginBottom: 16, border: "2px solid #FFC93C" }}>
          <div style={{ textAlign: "center", fontSize: 28, marginBottom: 4 }}>🔑</div>
          <div style={{ textAlign: "center", fontWeight: 800, fontSize: 15, color: "#5C3344", marginBottom: 2 }}>
            {selectedCast ? selectedCast.name : ""} さんのパスワード
          </div>
          <div style={{ textAlign: "center", fontSize: 11, color: "#D4789F", marginBottom: 14 }}>お店から聞いたパスワードを入れてね</div>
          <input
            type="password"
            value={castPwInput}
            onChange={(e) => setCastPwInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && tryUnlock()}
            placeholder="パスワード"
            style={{ width: "100%", boxSizing: "border-box", padding: "12px 14px", borderRadius: 10, border: "1.5px solid #FFD9E8", fontSize: 16, outline: "none", textAlign: "center" }}
          />
          {pwError && <div style={{ color: "#FF6B6B", fontSize: 12, textAlign: "center", marginTop: 8, fontWeight: 700 }}>{pwError}</div>}
          <button
            onClick={tryUnlock}
            disabled={checking}
            style={{ width: "100%", marginTop: 14, padding: 13, borderRadius: 10, border: "none", background: "linear-gradient(135deg, #FF8FAB, #FF6B9D)", color: "#fff", fontWeight: 800, fontSize: 15, cursor: "pointer" }}
          >
            {checking ? "たしかめています…" : "すすむ"}
          </button>
          <div style={{ textAlign: "center", fontSize: 11, color: "#FFB6D5", marginTop: 12 }}>一度入れたら次回からは省略されます</div>
        </div>
      )}

      {selectedCastId && passOk && (<>

      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        {[{ id: "week", label: "週間" }, { id: "month", label: "月間" }].map((v) => (
          <button
            key={v.id}
            onClick={() => switchView(v.id)}
            style={{
              flex: 1,
              padding: "10px 0",
              border: "none",
              borderRadius: 10,
              fontWeight: 700,
              fontSize: 14,
              cursor: "pointer",
              background: requestView === v.id ? "linear-gradient(135deg, #FFB6D5, #FF8FAB)" : "#fff",
              color: requestView === v.id ? "#fff" : "#D4789F",
              boxShadow: requestView === v.id ? "0 2px 8px rgba(255,107,157,0.3)" : "none",
            }}
          >
            {v.label}
          </button>
        ))}
      </div>

      {requestView === "week" && (
        <div style={{ marginBottom: 12, fontWeight: 700, color: "#5C3344" }}>
          {dates[0].getMonth() + 1}/{dates[0].getDate()} 〜 {dates[dates.length - 1].getMonth() + 1}/
          {dates[dates.length - 1].getDate()} の希望(来週分)
        </div>
      )}

      {requestView === "month" && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
          <button
            onClick={() => setMonthOffset((m) => m - 1)}
            style={{ background: "#fff", border: "1px solid #FFD9E8", borderRadius: 8, padding: "6px 14px", cursor: "pointer", fontWeight: 600, color: "#FF6B9D" }}
          >
            ← 前月
          </button>
          <div style={{ fontWeight: 700, color: "#5C3344" }}>
            {dates[0].getFullYear()}年{dates[0].getMonth() + 1}月 の希望
          </div>
          <button
            onClick={() => setMonthOffset((m) => m + 1)}
            style={{ background: "#fff", border: "1px solid #FFD9E8", borderRadius: 8, padding: "6px 14px", cursor: "pointer", fontWeight: 600, color: "#FF6B9D" }}
          >
            次月 →
          </button>
        </div>
      )}

      {dates.map((d, i) => {
        const dateStr = d.toDateString();
        const entry = entries[dateStr] || { status: "off" };
        const isWork = entry.status === "work";
        const dayLabel = requestView === "week" ? DAYS[i] : DAYS[(d.getDay() + 6) % 7];
        return (
          <div
            key={i}
            style={{
              background: "#fff",
              borderRadius: 12,
              padding: 12,
              marginBottom: 8,
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <div style={{ fontWeight: 700 }}>
                {dayLabel} {d.getMonth() + 1}/{d.getDate()}
              </div>
              <button
                onClick={() =>
                  updateEntry(dateStr, { status: isWork ? "off" : "work" })
                }
                style={{
                  border: "none",
                  borderRadius: 8,
                  padding: "6px 16px",
                  fontWeight: 700,
                  cursor: "pointer",
                  color: isWork ? "#fff" : "#999",
                  background: isWork ? "#FF6B9D" : "#eee",
                }}
              >
                {isWork ? "出勤希望" : "休み希望"}
              </button>
            </div>
            {isWork && (
              <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                <TimeSelect value={entry.in || ""} onChange={(v) => updateEntry(dateStr, { in: v })} />
                <span style={{ alignSelf: "center" }}>〜</span>
                <TimeSelect value={entry.out || ""} onChange={(v) => updateEntry(dateStr, { out: v })} />
              </div>
            )}
          </div>
        );
      })}

      {error && (
        <div style={{ color: "#FF6B6B", textAlign: "center", marginTop: 12, fontWeight: 700 }}>
          {error}
        </div>
      )}

      <button
        onClick={submit}
        disabled={submitting}
        style={{
          width: "100%",
          padding: 14,
          borderRadius: 10,
          border: "none",
          background: submitting ? "#ccc" : "linear-gradient(135deg, #FF8FAB, #FF6B9D)",
          color: "#fff",
          fontWeight: 700,
          fontSize: 16,
          marginTop: 12,
          cursor: submitting ? "default" : "pointer",
        }}
      >
        {submitting ? "送信中…" : "送信する"}
      </button>
      </>)}
    </div>
  );
}
