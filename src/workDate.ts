// The software's working date ("কাজের তারিখ"). Defaults to the real Asia/Dhaka
// day; the user can pick another date and every new entry, "today" view and
// API request then uses it. A pick only lasts for the real day it was made on.
const KEY = 'chaler-arot-work-date';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const realToday = () => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const value = (key: string) => parts.find(p => p.type === key)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')}`;
};

let picked: { date: string; setOn: string } | null = (() => {
  try {
    if (typeof localStorage === 'undefined') return null;
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return saved && DATE_RE.test(saved.date) && saved.setOn === realToday() ? saved : null;
  } catch { return null; }
})();

/** The working date as YYYY-MM-DD. */
export const workDate = () => (picked && picked.setOn === realToday() ? picked.date : realToday());

export const isWorkDateChanged = () => workDate() !== realToday();

export function setWorkDate(date: string) {
  const real = realToday();
  picked = DATE_RE.test(date) && date !== real ? { date, setOn: real } : null;
  try {
    if (typeof localStorage === 'undefined') return;
    if (picked) localStorage.setItem(KEY, JSON.stringify(picked));
    else localStorage.removeItem(KEY);
  } catch {}
}
