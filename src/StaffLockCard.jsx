// 「キャスト」タブの「🔒 キャストさんのページの鍵」。かける・はずす・外から見えないかの確かめ(計算は staff-lock.js)
import { useState } from "react";
import { ref, update } from "firebase/database";
import { db, DB_URL } from "./firebase";
import { castWithoutProof, lockConfirmText, lockUpdates, outsideView, unlockUpdates } from "./staff-lock";

const S = {
  note: { fontSize: 12, color: "#777", lineHeight: 1.7 },
  main: { width: "100%", marginTop: 12, minHeight: 48, border: "none", borderRadius: 10, background: "linear-gradient(135deg, #6BCB77, #4CAF50)", color: "#fff", fontWeight: 800, fontSize: 15, cursor: "pointer" },
  sub: { marginTop: 12, minHeight: 40, padding: "0 14px", border: "1px solid #ddd", borderRadius: 8, background: "#fff", color: "#888", fontWeight: 600, fontSize: 12, cursor: "pointer" },
};

export default function StaffLockCard({ shopId, locked, cast, castPw, castLine, lineShop }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null); // { ok, text }
  const base = `shops/${shopId}`;
  const missing = castWithoutProof(cast, castPw, lineShop ? castLine : null);
  const hasPasswords = Object.keys(castPw || {}).length > 0;

  const lock = async () => {
    setMsg(null); setBusy(true);
    try {
      // 新しいルールが入っていないうちに押しても、守れないし、キャストさんのページが止まる。先に、外から確かめる
      const ready = await outsideView(DB_URL, `${base}/lockRules2`);
      if (ready === "error") { setMsg({ ok: false, text: "通信できませんでした。電波を確かめて、もう一度押してください。" }); return; }
      if (ready === "closed") { setMsg({ ok: false, text: "まだ、かけられません。先に、Firebase の「ルール」の貼りかえが必要です。" }); return; }
      if (!window.confirm(lockConfirmText(missing, lineShop))) return;
      await update(ref(db, base), lockUpdates({ cast, castPw, castLine }));
      const seen = await Promise.all([outsideView(DB_URL, `${base}/castPw`), outsideView(DB_URL, `${base}/castLine`)]);
      if (seen.includes("open")) setMsg({ ok: false, text: "かけましたが、まだ外から読めるようです。このまま、管理している人に知らせてください。" });
      else if (seen.includes("error")) setMsg({ ok: true, text: "鍵をかけました。（外から見えないかは、通信できなくて、確かめられませんでした）" });
      else setMsg({ ok: true, text: "鍵をかけました。パスワードと LINE の ID が、外から読めないことも確かめました。" });
    } catch {
      setMsg({ ok: false, text: "鍵をかけられませんでした。通信を確かめて、もう一度押してください。" });
    } finally { setBusy(false); }
  };

  const unlock = async () => {
    if (!window.confirm("鍵をはずしますか？\n\nキャストさんのパスワードと LINE の ID が、また、くわしい人には外から読める状態に戻ります。")) return;
    setMsg(null); setBusy(true);
    try {
      await update(ref(db, base), unlockUpdates({ cast, castPw, castLine }));
      setMsg({ ok: true, text: "鍵をはずしました。" });
    } catch { setMsg({ ok: false, text: "はずせませんでした。通信を確かめて、もう一度押してください。" }); } finally { setBusy(false); }
  };

  return (
    <div style={{ background: "#fff", borderRadius: 14, padding: 16, marginBottom: 16, border: `2px solid ${locked ? "#B7E4C7" : "#FFC93C"}` }}>
      <div style={{ fontWeight: 700, fontSize: 14, color: locked ? "#2E7D32" : "#B26A00", marginBottom: 6 }}>
        {locked ? "🔒 キャストさんのページの鍵：かかっています" : "🔓 キャストさんのページの鍵：かかっていません"}
      </div>
      <div style={S.note}>
        {locked
          ? `パスワード${lineShop ? "と LINE の ID" : ""}は、お店のログインの人だけが見られます。`
          : `いまは、キャストさんのパスワード${lineShop ? "と LINE の ID" : ""}が、くわしい人には外から読めます。かけると、お店のログインの人だけになります。`}
      </div>
      {locked && lineShop && (
        <div style={{ ...S.note, marginTop: 6 }}>LINE の登録がある人は、今までどおり出せます。新しく入った人と、LINE を変えた人は、最初の1回だけ、パスワードがいります（下の「編集」で決めて、伝えてください）。</div>
      )}
      {locked && missing.length > 0 && (
        <div style={{ ...S.note, color: "#C62828", fontWeight: 700, marginTop: 8 }}>{lineShop ? "LINE の登録もパスワードもないので" : "パスワードがないので"}、いま、希望シフトを出せない人：{missing.join("、")}</div>
      )}
      {locked && hasPasswords && <div style={{ ...S.note, marginTop: 6 }}>前から使っているパスワードは、下の「編集」で、新しいものに変えると安心です。</div>}
      {msg && <div role="status" style={{ marginTop: 10, borderRadius: 8, padding: "8px 12px", fontSize: 12, fontWeight: 700, lineHeight: 1.6, background: msg.ok ? "#EAF7EC" : "#FFF0F0", color: msg.ok ? "#2E7D32" : "#C62828" }}>{msg.text}</div>}
      {locked
        ? <button style={S.sub} onClick={unlock} disabled={busy}>{busy ? "お待ちください…" : "鍵をはずす"}</button>
        : <button style={{ ...S.main, opacity: busy ? 0.6 : 1 }} onClick={lock} disabled={busy}>{busy ? "お待ちください…" : "🔒 鍵をかける"}</button>}
    </div>
  );
}
