import { useEffect, useRef, useState } from "react";
import { NOTICE_MAX, cleanNotice, defaultNoticeText } from "./shift-notice";

// 「希望シフト」タブの、シフトLINEの「お知らせ文」の枠
//  value … いま保存されている文(settings.shiftNotice。なければ空)
//  onSave(text) … 保存する(Promise を返す)。空の文を渡すと、これまでの文に戻る
const S = {
  card: { background: "#fff", borderRadius: 14, padding: "16px 18px", marginBottom: 16, border: "2px solid #FFD9E8" },
  title: { fontWeight: 700, fontSize: 14, color: "#FF6B9D" },
  note: { fontSize: 11, color: "#D4789F", marginTop: 2, lineHeight: 1.6 },
  badge: { display: "inline-block", fontSize: 11, fontWeight: 700, borderRadius: 999, padding: "2px 10px", marginTop: 8 },
  ta: { display: "block", width: "100%", boxSizing: "border-box", marginTop: 10, border: "1.5px solid #FFD9E8", borderRadius: 8, padding: "10px 12px", fontSize: 16, lineHeight: 1.6, color: "#5C3344", outline: "none", resize: "vertical", fontFamily: "inherit" },
  row: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 8 },
  count: { fontSize: 11, color: "#999", marginLeft: "auto" },
  ghost: { font: "inherit", fontSize: 12, fontWeight: 700, border: "1px solid #FFD9E8", background: "#fff", color: "#FF6B9D", borderRadius: 999, padding: "6px 14px", minHeight: 36, cursor: "pointer" },
  save: { font: "inherit", fontSize: 14, fontWeight: 800, border: "none", color: "#fff", borderRadius: 10, padding: "0 22px", minHeight: 44, cursor: "pointer" },
};

export default function ShiftNoticeCard({ value, onSave }) {
  const saved = cleanNotice(value);
  const [draft, setDraft] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null); // { ok, text }
  const touched = useRef(false); // 手で直しているあいだは、ほかの端末の変更で、書きかけを消さない

  useEffect(() => { if (!touched.current) setDraft(saved); }, [saved]);

  const dirty = cleanNotice(draft) !== saved;
  const edit = (t) => { touched.current = true; setMsg(null); setDraft(t); };

  const save = async () => {
    if (busy || !dirty) return;
    setBusy(true); setMsg(null);
    try {
      await onSave(draft);
      touched.current = false;
      setMsg({ ok: true, text: cleanNotice(draft) ? "保存しました。次の「LINEで送信」から、この文が付きます。" : "保存しました。これまでの文が、送られます。" });
    } catch (e) {
      setMsg({ ok: false, text: "保存できませんでした。通信を確かめて、もう一度押してください。" });
    } finally { setBusy(false); }
  };

  const count = Array.from(draft).length;
  return (
    <div style={S.card}>
      <div style={S.title}>📩 シフトLINEの、お知らせ文</div>
      <div style={S.note}>「LINEで送信」のとき、シフトの一覧のあとに付く文です。見出しも含めて、ここに書いたとおりに送ります（改行もそのまま）。</div>
      <span style={{ ...S.badge, background: saved ? "#E8F8EE" : "#F3F3F3", color: saved ? "#04A544" : "#888" }}>
        {saved ? "いまは、ここに書いた文が送られます" : "いまは、これまでの文が送られます（何も書いていません）"}
      </span>
      <textarea
        aria-label="シフトLINEのお知らせ文"
        value={draft}
        onChange={(e) => edit(e.target.value)}
        maxLength={NOTICE_MAX * 2}
        rows={8}
        placeholder="空のままにすると、これまでの文が送られます。「いまの文を入れる」を押すと、これまでの文を、ここに入れて直せます。"
        style={S.ta}
      />
      <div style={S.row}>
        {!draft.trim() && <button type="button" onClick={() => edit(defaultNoticeText())} style={S.ghost}>いまの文を入れる</button>}
        <span style={{ ...S.count, color: count > NOTICE_MAX ? "#D32F2F" : "#999", fontWeight: count > NOTICE_MAX ? 700 : 400 }}>{count} / {NOTICE_MAX}文字</span>
      </div>
      {count > NOTICE_MAX && <div style={{ fontSize: 12, color: "#D32F2F", fontWeight: 700, marginTop: 4 }}>{NOTICE_MAX}文字までです。それより後ろは、保存されません。</div>}
      <button
        type="button"
        onClick={save}
        disabled={busy || !dirty}
        style={{ ...S.save, width: "100%", marginTop: 12, background: busy || !dirty ? "#F0F0F0" : "linear-gradient(135deg, #FF8FAB, #FF6B9D)", color: busy || !dirty ? "#888" : "#fff", cursor: busy || !dirty ? "default" : "pointer" }}
      >
        {busy ? "保存しています…" : dirty ? "保存" : "保存ずみ"}
      </button>
      {dirty && !busy && <div style={{ fontSize: 11, color: "#9A7B3A", marginTop: 6 }}>まだ保存していません。「保存」を押すまで、送る文は変わりません。</div>}
      {msg && <div role="status" style={{ fontSize: 12, fontWeight: 700, marginTop: 8, color: msg.ok ? "#04A544" : "#D32F2F" }}>{msg.text}</div>}
    </div>
  );
}
