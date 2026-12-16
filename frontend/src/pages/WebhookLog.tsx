import { useEffect, useState } from "react";
import { api, useApi, type Json } from "../api";
import { ago, dateTime } from "../format";
import { Loading } from "../ui";

const LABEL: Record<string, string> = {
  "reservation.created": "New booking",
  "reservation.updated": "Booking changed",
  "reservation.cancelled": "Booking cancelled",
  "repull.ping": "Connection test",
  "whatsapp.sent": "WhatsApp sent",
  "whatsapp.delivered": "WhatsApp delivered",
  "whatsapp.read": "WhatsApp read",
  "whatsapp.tap": "Guest asked for instructions",
  "whatsapp.failed": "WhatsApp not delivered",
};
const RESULT: Record<string, [string, string]> = {
  working: ["warn", "Working…"],
  done: ["ok", "Done"],
  failed: ["bad", "Needs a look"],
  duplicate: ["", "Repeat"],
  refused: ["bad", "Refused"],
};

/** Every event Repull and WhatsApp sent, and what the app did with it. */
export default function WebhookLog() {
  const { data, error, reload } = useApi("/webhook-log");
  const [tab, setTab] = useState<"events" | "whatsapp" | "refused">("events");

  useEffect(() => {
    const t = window.setInterval(() => document.visibilityState === "visible" && void reload(), 10_000);
    return () => window.clearInterval(t);
  }, [reload]);

  if (!data) return <Loading error={error} />;
  const refused = data.entries.filter((e: Json) => e.result === "refused");
  const isWhatsApp = (e: Json) => Boolean(e.event_type?.startsWith("whatsapp."));
  const whatsapp = data.entries.filter((e: Json) => e.result !== "refused" && isWhatsApp(e));
  const events = data.entries.filter((e: Json) => e.result !== "refused" && !isWhatsApp(e));
  const shown = { events, whatsapp, refused }[tab];
  return (
    <>
      <header className="page-head">
        <div>
          <div className="sub">What Repull and WhatsApp sent, and what the app did with it · refreshes by itself</div>
          <h1>Webhook log</h1>
        </div>
      </header>
      {!data.ready && <div className="notice warn">Webhooks are off: REPULL_WEBHOOK_SECRET is not set on the server.</div>}
      {error && <div className="error" role="alert">Couldn't refresh: {error}</div>}

      <div className="tabs" role="tablist">
        {([["events", "Bookings", events], ["whatsapp", "WhatsApp", whatsapp], ["refused", "Refused", refused]] as const).map(([key, label, list]) => (
          <button key={key} role="tab" aria-selected={tab === key} className={`tab${tab === key ? " active" : ""}`} onClick={() => setTab(key)}>
            {label} <span className="num">{list.length}</span>
          </button>
        ))}
      </div>

      <section className="card" style={{ overflow: "hidden" }}>
        {shown.length === 0 && <div className="empty">{{ events: "Nothing yet. A new booking will show up here within seconds.", whatsapp: "Nothing yet. Delivered and read updates show up here.", refused: "No refused requests." }[tab]}</div>}
        {shown.map((e: Json) => <Entry key={e.id} entry={e} />)}
      </section>
      <div className="footnote">Refused requests weren't signed by Repull or Meta. They are usually internet bots, and the app ignores them.</div>
    </>
  );
}

function Entry({ entry: e }: { entry: Json }) {
  const [raw, setRaw] = useState<string | null>(null);
  const [tone, label] = RESULT[e.result] ?? ["", e.result];
  const toggle = async () => {
    if (raw !== null) return setRaw(null);
    setRaw(await api(`/webhook-log/${e.id}/payload`).then((p) => JSON.stringify(p, null, 2), (err) => (err as Error).message));
  };
  return (
    <article className="wh">
      <div className="wh-head">
        <div className="row">
          <span style={{ fontWeight: 700 }}>{e.result === "refused" ? "Refused request" : (LABEL[e.event_type] ?? e.event_type)}</span>
          <span className={`chip ${tone}`}>{label}</span>
        </div>
        <span className="faint" style={{ fontSize: 12.5 }} title={new Date(e.received_at).toLocaleString("en-GB")}>{dateTime(e.received_at)} · {ago(e.received_at)}</span>
      </div>
      <ul className="wh-steps">
        {e.steps.map((s: Json, i: number) => (
          <li key={i}>
            <span className="dot" style={{ color: s.ok ? "var(--ok)" : "var(--warn)" }} />
            <span>{s.text}</span>
          </li>
        ))}
      </ul>
      {e.event_id && (
        <div><button className="btn small" aria-expanded={raw !== null} onClick={toggle}>{raw === null ? "Show what Repull sent" : "Hide"}</button></div>
      )}
      {raw !== null && <pre className="wh-raw">{raw}</pre>}
    </article>
  );
}
