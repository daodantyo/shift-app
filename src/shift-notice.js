// ============================================================
//  シフトLINEの「お知らせ文」(シフトの一覧のあとに付く文)
//  ・お店の設定 shops/<お店ID>/data/settings/shiftNotice に、文を入れる
//  ・空(または入っていない)なら、これまでの文(DEFAULT_NOTICE)を送る
//  画面には依存しない(単体でテストできる)
// ============================================================

export const NOTICE_MAX = 1000; // 文字数の上限

// これまでの文(見出しも含めて、全部)。お店が何も入れていないとき、これが送られる
export const DEFAULT_NOTICE = [
  "【シフトについてのお知らせ🌸】",
  "シフト確定後の当日欠勤・急な変更がありますと、お店の運営や他のスタッフのシフトに大きな影響が出てしまいます。",
  "そのため、今後は当日欠勤や急な変更が多い方につきましては、シフトを減らす・シフト確定が難しくなる場合があります。",
  "また、店舗の運営状況により、確定後のシフトについてもお店の都合で変更またはキャンセルをお願いする場合があります。",
  "やむを得ない事情でお休みされる場合は、できる限り前日の15:00までにご連絡をお願いいたします。",
  "皆さんが気持ちよく働ける環境と、円滑な店舗運営のため、ご理解・ご協力をよろしくお願いいたします🌸",
];

export const defaultNoticeText = () => DEFAULT_NOTICE.join("\n");

// 入れた文をそろえる。改行は \n に、前後の空白は取り、上限で切る(絵文字を、途中で割らない)。文字でなければ ""
export function cleanNotice(v) {
  if (typeof v !== "string") return "";
  const t = v.replace(/\r\n?/g, "\n").trim();
  return Array.from(t).slice(0, NOTICE_MAX).join("").trim();
}

// 送るお知らせの行(空ならこれまでの文)
export function noticeLines(settings) {
  const t = cleanNotice(settings && settings.shiftNotice);
  return t ? t.split("\n") : DEFAULT_NOTICE;
}

// 保存する値。空なら null(データベースから、項目ごと消える = これまでの文に戻る)
export const noticeToSave = (text) => cleanNotice(text) || null;

// 自分の文が入っているか(画面の「いま送られる文」の表示用)
export const hasCustomNotice = (settings) => !!cleanNotice(settings && settings.shiftNotice);
