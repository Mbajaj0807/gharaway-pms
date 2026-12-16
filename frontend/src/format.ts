const inrFmt = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const inr2Fmt = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const inr = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `₹${inrFmt.format(Math.round(n))}`);
export const inr2 = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `₹${inr2Fmt.format(n)}`);

/** Compact: ₹4.1L, ₹38.9K */
export function inrShort(n: number): string {
  if (Math.abs(n) >= 1e7) return `₹${(n / 1e7).toFixed(1)}Cr`;
  if (Math.abs(n) >= 1e5) return `₹${(n / 1e5).toFixed(1)}L`;
  if (Math.abs(n) >= 1e3) return `₹${(n / 1e3).toFixed(1)}K`;
  return `₹${Math.round(n)}`;
}

export const pct = (x: number) => `${Math.round(x * 100)}%`;

const d = (s: string) => new Date(`${s.slice(0, 10)}T00:00:00Z`);

export const dayMonth = (s: string) => d(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
export const weekdayDay = (s: string) => d(s).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", timeZone: "UTC" });
export const longDate = (s: string) => d(s).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
export const monthShort = (ym: string) => d(`${ym}-01`).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });

export function dateRange(a: string, b: string): string {
  const da = d(a), db = d(b);
  const sameMonth = da.getUTCMonth() === db.getUTCMonth() && da.getUTCFullYear() === db.getUTCFullYear();
  return sameMonth ? `${da.getUTCDate()}–${dayMonth(b)}` : `${dayMonth(a)} – ${dayMonth(b)}`;
}

/** Period [from, to) with exclusive end, as "1–14 Dec". */
export function periodLabel(p: { from: string; to: string }): string {
  const last = new Date(Date.parse(`${p.to}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  return p.from === last ? dayMonth(p.from) : dateRange(p.from, last);
}

export function time12(t: string | null | undefined): string {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
}

/** "14 Dec, 3:42 PM" in the browser's time zone. */
export function dateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });
}

export function ago(iso: string | null | undefined): string {
  if (!iso) return "never";
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

export const initials = (name?: string | null) =>
  (name ?? "?")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");

export function maskPhone(p: string | null | undefined): string {
  if (!p) return "";
  return p.length > 6 ? `+${p.slice(0, p.length - 10 > 0 ? p.length - 10 : 0)} ${p.slice(-10, -5)} ${p.slice(-5)}`.trim() : `+${p}`;
}
