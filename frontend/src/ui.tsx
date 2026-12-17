import { createContext, useContext, useState, type ReactNode } from "react";
import type { Json } from "./api";
import { dateTime } from "./format";

// ---------- icons (stroke, 16px) ----------
const I = ({ d, size = 16 }: { d: ReactNode; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);
export const Icon = {
  home: <I d={<><path d="M3 11.5 12 4l9 7.5" /><path d="M5.5 10v10h13V10" /><path d="M10 20v-5h4v5" /></>} size={22} />,
  grid: <I d={<><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" /></>} />,
  cal: <I d={<><rect x="3.5" y="5" width="17" height="15.5" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>} />,
  chart: <I d={<path d="M5 20v-7M10 20V5M15 20v-9M20 20v-4" />} />,
  sliders: <I d={<><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>} />,
  check: <I d={<path d="m5 12.5 4.5 4.5L19 7.5" />} size={14} />,
  key: <I d={<><circle cx="8" cy="15" r="4" /><path d="m11 12 8-8M16 7l3 3" /></>} size={14} />,
  wave: <I d={<path d="M4 12h3l2-5 4 10 2-5h5" />} size={14} />,
  clock: <I d={<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>} size={14} />,
  alert: <I d={<><path d="M12 4 2.5 20h19L12 4Z" /><path d="M12 10v4M12 17v.5" /></>} size={14} />,
  arrowIn: <I d={<><path d="M4 12h11M11 8l4 4-4 4" /><path d="M20 4v16" /></>} size={14} />,
  arrowOut: <I d={<><path d="M9 12h11M16 8l4 4-4 4" /><path d="M4 4v16" /></>} size={14} />,
  tag: <I d={<><path d="M3.5 12.5V4.5a1 1 0 0 1 1-1h8l8 8a1.5 1.5 0 0 1 0 2.1l-6.9 6.9a1.5 1.5 0 0 1-2.1 0l-8-8Z" /><circle cx="8.5" cy="8.5" r="1.2" /></>} />,
  sun: <I d={<><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" /></>} />,
  moon: <I d={<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z" />} />,
  menu: <I d={<path d="M4 7h16M4 12h16M4 17h16" />} size={20} />,
  close: <I d={<path d="m6 6 12 12M18 6 6 18" />} size={20} />,
  block: <I d={<><circle cx="12" cy="12" r="8.5" /><path d="m6 6 12 12" /></>} size={14} />,
  refresh: <I d={<><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 5v6h-6" /></>} size={14} />,
  star: <I d={<path d="m12 4 2.5 5.2 5.5.8-4 3.9 1 5.6-5-2.7-5 2.7 1-5.6-4-3.9 5.5-.8L12 4Z" />} size={14} />,
};

// ---------- toast ----------
const ToastCtx = createContext<(msg: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<string | null>(null);
  const show = (m: string) => {
    setMsg(m);
    window.setTimeout(() => setMsg((cur) => (cur === m ? null : cur)), 3500);
  };
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {msg && <div className="toast" role="status">{msg}</div>}
    </ToastCtx.Provider>
  );
}

// ---------- small pieces ----------
export function Sparkline({ values, color = "var(--accent)" }: { values: number[]; color?: string }) {
  if (values.length < 2) return null;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${28 - ((v - min) / (max - min || 1)) * 26}`).join(" ");
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" width="100%" height="30" aria-hidden="true">
      <polyline points={pts} fill="none" style={{ stroke: color }} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function Delta({ now, before, suffix = "%", points = false, label = "vs last month" }: { now: number; before: number; suffix?: string; points?: boolean; label?: string }) {
  if (!before && !now) return <span className="delta faint">— {label}</span>;
  const diff = points ? Math.round((now - before) * 100) : before ? Math.round(((now - before) / before) * 100) : 100;
  const cls = diff > 0 ? "up" : diff < 0 ? "down" : "faint";
  return (
    <span className="delta">
      <span className={`num ${cls}`}>
        {diff > 0 ? "↑" : diff < 0 ? "↓" : ""} {Math.abs(diff)}
        {points ? " pts" : suffix}
      </span>{" "}
      <span className="faint">{label}</span>
    </span>
  );
}

export const KIND_LABEL: Record<string, string> = {
  confirmation: "Booking confirmation",
  checkin: "Check-in · door codes",
  wifi: "Wi-Fi details",
  checkout: "Checkout reminder",
  review: "Review request",
};

/** Visual state of one message row (or none). */
export function messageState(m: Json | undefined): { tone: "ok" | "warn" | "bad" | "idle"; label: string; detail: string } {
  if (!m) return { tone: "idle", label: "Not scheduled", detail: "" };
  // Check-in goes in two steps: the button first, the door codes once the guest taps it.
  if (m.kind === "checkin" && m.reply_status) {
    if (m.reply_status === "failed") return { tone: "bad", label: "Door codes not sent", detail: m.reply_error ?? "" };
    const how: Record<string, string> = { sending: "Sending door codes…", sent: "Door codes sent", delivered: "Door codes delivered", read: "Door codes read" };
    return { tone: m.reply_status === "sending" ? "warn" : "ok", label: how[m.reply_status] ?? m.reply_status, detail: [dateTime(m.reply_at), m.reply_error].filter(Boolean).join(" · ") };
  }
  if (m.kind === "checkin" && ["sent", "delivered", "read"].includes(m.status) && !m.error?.startsWith("Dry run"))
    return { tone: "warn", label: "Waiting for the guest to tap the button", detail: `${m.status} ${dateTime(m.read_at ?? m.delivered_at ?? m.sent_at)}` };
  switch (m.status) {
    case "read":
      return { tone: "ok", label: "Read", detail: dateTime(m.read_at) };
    case "delivered":
      return { tone: "ok", label: "Delivered", detail: dateTime(m.delivered_at) };
    case "sent":
      return { tone: "ok", label: m.error?.startsWith("Dry run") ? "Sent (dry run)" : "Sent", detail: dateTime(m.sent_at) };
    case "sending":
      return { tone: "warn", label: "Sending…", detail: "" };
    case "scheduled":
      return m.error
        ? { tone: "warn", label: "Waiting", detail: m.error }
        : { tone: "idle", label: "Scheduled", detail: dateTime(m.due_at) };
    case "failed":
      return { tone: "bad", label: "Failed", detail: m.error ?? "" };
    case "cancelled":
      return { tone: "idle", label: "Cancelled", detail: m.error ?? "" };
    default:
      return { tone: "idle", label: m.status, detail: "" };
  }
}

const TONE_COLOR = { ok: "var(--ok)", warn: "var(--warn)", bad: "var(--bad)", idle: "var(--idle)" };

/** One dot per message. */
export function MessageDots({ messages }: { messages: Record<string, Json> }) {
  return (
    <span style={{ display: "inline-flex", gap: 6 }}>
      {(["confirmation", "checkin", "wifi", "checkout", "review"] as const).map((k) => {
        const s = messageState(messages?.[k]);
        return <span key={k} className="dot" title={`${KIND_LABEL[k]}: ${s.label}`} style={{ color: TONE_COLOR[s.tone], width: 8, height: 8 }} />;
      })}
    </span>
  );
}

export function StatusChip({ status }: { status: string }) {
  const cls = status === "confirmed" ? "ok" : status === "cancelled" ? "bad" : "warn";
  return <span className={`chip ${cls}`}>{status[0].toUpperCase() + status.slice(1)}</span>;
}

export function ListingName({ listing }: { listing: Json }) {
  if (!listing) return <span className="muted">—</span>;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
      <span className="dot" style={{ color: listing.color }} />
      {listing.short_name || listing.name}
    </span>
  );
}

export function Loading({ error }: { error?: string | null }) {
  return <div className="skeleton">{error ? <span className="error">Couldn't load: {error}</span> : "Loading…"}</div>;
}
