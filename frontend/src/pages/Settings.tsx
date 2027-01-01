import { useEffect, useState } from "react";
import { LOGGED_OUT, api, useApi, type Json } from "../api";
import { ago } from "../format";
import { Loading, useToast } from "../ui";
import CheckinVideo from "./CheckinVideo";

const KINDS = [
  ["confirmation", "Booking confirmation", "Automatic, right after a new booking"],
  ["checkin", "Check-in · door codes", "Sent by you from the booking page. The codes follow when the guest taps the button"],
  ["wifi", "Wi-Fi details", "Automatic, right after the door codes"],
  ["checkout", "Checkout reminder", "Automatic, on check-out day"],
  ["review", "Review request", "Automatic, the day after check-out"],
] as const;

/** "discover:properties 1, sync:daily 2, ..." -> "setup 9 · sync 7" */
function groupCalls(rows: Json[]): string {
  const label: Record<string, string> = { discover: "setup", sync: "sync", webhook: "webhook look-ups" };
  const totals = new Map<string, number>();
  for (const r of rows) {
    const key = label[String(r.purpose ?? "").split(":")[0]] ?? "other";
    totals.set(key, (totals.get(key) ?? 0) + r.n);
  }
  return [...totals].map(([k, n]) => `${k} ${n}`).join(" · ");
}

function fill(body: string, vars: string[]) {
  return body.replace(/\{\{(\d+)\}\}/g, (_, n) => `[${vars[Number(n) - 1] ?? n}]`);
}

export default function Settings() {
  const { data: status, reload: reloadStatus } = useApi("/status");
  const { data: settings, error } = useApi("/settings");
  const { data: listings, reload: reloadListings } = useApi<Json[]>("/listings");
  const toast = useToast();
  const [msg, setMsg] = useState<Json | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (settings && !msg) setMsg(settings.messages);
  }, [settings, msg]);

  if (!settings || !status || !msg) return <Loading error={error} />;
  const rp = status.repull;
  const used = rp.callsThisMonth / rp.monthlyLimit;

  const sync = async (kind: string, label: string) => {
    setBusy(kind);
    try {
      const r = await api(`/sync/${kind}`, { method: "POST" });
      toast(`${label} done · ${JSON.stringify(r).replace(/[{}"]/g, "").replace(/:/g, ": ")}`);
      await reloadStatus();
    } catch (err) {
      toast(`${label} failed: ${(err as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  const saveMessages = async () => {
    try {
      setMsg(await api("/settings/messages", { method: "PUT", body: msg }));
      toast("Message settings saved");
    } catch (err) {
      toast((err as Error).message);
    }
  };

  const setT = (kind: string, patch: Json) => setMsg({ ...msg, templates: { ...msg.templates, [kind]: { ...msg.templates[kind], ...patch } } });

  const saveListing = async (id: string, patch: Json) => {
    try {
      await api(`/listings/${id}`, { method: "PATCH", body: patch });
      toast("Listing saved");
      await reloadListings();
    } catch (err) {
      toast((err as Error).message);
    }
  };

  const mode = status.whatsapp.mode;
  return (
    <>
      <header className="page-head">
        <div>
          <div className="sub">Connections, WhatsApp templates and listing details</div>
          <h1>Settings</h1>
        </div>
        <button
          className="btn small"
          onClick={async () => {
            if (!window.confirm("Log out on this device?")) return;
            await api("/logout", { method: "POST" }).then(() => window.dispatchEvent(new Event(LOGGED_OUT)), (err) => toast((err as Error).message));
          }}
        >
          Log out
        </button>
      </header>

      <div className="grid-2 even">
        <section className="card card-pad" aria-labelledby="rp" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h2 id="rp">Repull</h2>
            <span className={`chip ${rp.keySet ? "ok" : "bad"}`}>{rp.keySet ? "Connected" : "No API key"}</span>
          </div>
          <div className="muted" style={{ fontSize: 13, lineHeight: 1.6 }}>
            {status.counts.listings} listings · {status.counts.reservations} bookings stored ·{" "}
            {rp.lastWebhook ? <>last webhook {ago(rp.lastWebhook.received_at)}</> : <span style={{ color: "var(--warn)" }}>no webhook received yet</span>} ·{" "}
            signature {rp.webhookSecretSet ? "verified" : <span style={{ color: "var(--warn)" }}>not checked (no secret)</span>}
          </div>
          <div className="notice">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
              <span>API calls this month</span>
              <span className="num"><span style={{ color: "var(--text)", fontSize: 15 }}>{rp.callsThisMonth}</span> / {rp.monthlyLimit.toLocaleString("en-IN")}</span>
            </div>
            <div className="meter" style={{ marginTop: 10 }}>
              <div style={{ width: `${Math.min(100, used * 100)}%`, background: rp.callsThisMonth >= rp.warnAt ? "var(--warn)" : "var(--accent)" }} />
            </div>
            <div className="faint" style={{ marginTop: 8, fontSize: 11.5 }}>
              About 80 a month expected · warning at {rp.warnAt} · webhooks don't count
              {rp.byPurpose.length > 0 && <> · {groupCalls(rp.byPurpose)}</>}
            </div>
          </div>
          <div className="muted" style={{ fontSize: 12.5 }}>
            Daily check {ago(rp.lastReservationSync)} · availability {ago(rp.lastAvailabilitySync)}
          </div>
          <div className="row">
            <button className="btn" disabled={!!busy} onClick={() => sync("daily", "Sync")}>{busy === "daily" ? "Syncing…" : "Sync bookings now"}</button>
            <button className="btn" disabled={!!busy} onClick={() => sync("availability", "Availability check")}>{busy === "availability" ? "Checking…" : "Check blocked nights"}</button>
            <a className="btn" href="#/webhooks">Webhook log</a>
          </div>
        </section>

        <section className="card card-pad" aria-labelledby="wa" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h2 id="wa">WhatsApp</h2>
            <span className={`chip ${mode === "live" ? "ok" : mode === "dry-run" ? "warn" : "bad"}`}>
              {mode === "live" ? "Live" : mode === "dry-run" ? "Dry run" : "Not set up"}
            </span>
          </div>
          <div className="muted" style={{ fontSize: 13, lineHeight: 1.6 }}>
            Meta Cloud API on your own number · English templates
            {status.whatsapp.phoneNumberId && <> · phone number ID <span className="num">{status.whatsapp.phoneNumberId}</span></>}
          </div>
          {mode === "dry-run" && (
            <div className="notice warn">Dry run: messages are logged on the server, not sent. Set WHATSAPP_DRY_RUN=false in backend/.env once Meta approves your templates.</div>
          )}
          {mode === "not-configured" && (
            <div className="notice warn">Add WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID to backend/.env.</div>
          )}
          <label className="field">
            New booking alerts go to (one phone number per line, with country code)
            <textarea
              className="textarea num"
              rows={3}
              placeholder="+91 98765 43210"
              value={msg.hosts.phones.join("\n")}
              onChange={(e) => setMsg({ ...msg, hosts: { phones: e.target.value.split("\n") } })}
            />
          </label>
          <div className="row" style={{ justifyContent: "space-between", flexWrap: "nowrap" }}>
            <div>
              <div style={{ fontWeight: 500 }}>Send messages to guests</div>
              <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                {msg.guestMessages ? "Guests get the messages switched on below." : "Off: guests get nothing from this app, including door codes. Only the alerts above are sent."}
              </div>
            </div>
            <button className={`switch${msg.guestMessages ? " on" : ""}`} role="switch" aria-checked={msg.guestMessages} aria-label="Send messages to guests" onClick={() => setMsg({ ...msg, guestMessages: !msg.guestMessages })} />
          </div>
          <div className="row" style={{ gap: 16 }}>
            <label className="field">
              Checkout message time
              <input className="input num" type="time" value={msg.checkoutSendTime} onChange={(e) => setMsg({ ...msg, checkoutSendTime: e.target.value })} />
            </label>
            <label className="field">
              Review message time
              <input className="input num" type="time" value={msg.reviewSendTime} onChange={(e) => setMsg({ ...msg, reviewSendTime: e.target.value })} />
            </label>
            <label className="field">
              Remind me to send the door codes
              <select className="select" value={msg.checkinReminderDays} onChange={(e) => setMsg({ ...msg, checkinReminderDays: Number(e.target.value) })}>
                {[0, 1, 2, 3, 5, 7].map((d) => (
                  <option key={d} value={d}>{d === 0 ? "on arrival day" : `${d} day${d > 1 ? "s" : ""} before`}</option>
                ))}
              </select>
            </label>
            <button className="btn" style={{ alignSelf: "flex-end" }} onClick={saveMessages}>Save</button>
          </div>
        </section>
      </div>

      <CheckinVideo />

      <section className="card" aria-labelledby="tpl">
        <div className="card-head">
          <h2 id="tpl">Message templates</h2>
          <button className="btn small primary" onClick={saveMessages}>Save templates</button>
        </div>
        <div className="footnote" style={{ padding: "0 20px 10px" }}>
          The name must match the template approved in Meta WhatsApp Manager, and the text must match its body. Meta sends the approved text; this copy is for previews.
        </div>
        {KINDS.map(([kind, label, when]) => {
          const t = msg.templates[kind];
          const vars: string[] = settings.variables[kind];
          return (
            <div key={kind} className="tpl-row">
              <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <div>
                    <div style={{ fontWeight: 500 }}>{label}</div>
                    <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>{when}</div>
                  </div>
                  <button className={`switch${t.enabled ? " on" : ""}`} role="switch" aria-checked={t.enabled} aria-label={`${label} enabled`} onClick={() => setT(kind, { enabled: !t.enabled })} />
                </div>
                {kind !== "wifi" && (
                  <label className="field">
                    Template name in Meta
                    <input className="input num" value={t.name} onChange={(e) => setT(kind, { name: e.target.value })} />
                  </label>
                )}
                {kind === "wifi" && (
                  <div className="cal-two">
                    <label className="field">
                      Wi-Fi name
                      <input className="input" value={msg.wifi.name} onChange={(e) => setMsg({ ...msg, wifi: { ...msg.wifi, name: e.target.value } })} />
                    </label>
                    <label className="field">
                      Wi-Fi password
                      <input className="input" value={msg.wifi.password} onChange={(e) => setMsg({ ...msg, wifi: { ...msg.wifi, password: e.target.value } })} />
                    </label>
                  </div>
                )}
                <label className="field">
                  {kind === "checkin" ? "Message with the button" : "Body"}
                  <textarea className="textarea" rows={6} value={t.body} onChange={(e) => setT(kind, { body: e.target.value })} />
                </label>
                {kind === "checkin" && (
                  <>
                    <label className="field">
                      Button
                      <input className="input" maxLength={25} value={t.button ?? ""} onChange={(e) => setT(kind, { button: e.target.value })} />
                    </label>
                    <label className="field">
                      Reply when the guest taps it
                      <textarea className="textarea" rows={10} value={t.reply ?? ""} onChange={(e) => setT(kind, { reply: e.target.value })} />
                      <span className="faint" style={{ fontSize: 12 }}>You can change this any time: it doesn't need Meta's approval. Sent with the check-in video when there is one.</span>
                    </label>
                  </>
                )}
                {kind === "wifi" && <div className="faint" style={{ fontSize: 12 }}>Sent as a reply, so it doesn't need Meta's approval.</div>}
                <div className="faint" style={{ fontSize: 12 }}>{vars.map((v, i) => `{{${i + 1}}} ${v}`).join(" · ")}</div>
              </div>
              <div className="wa" style={{ alignSelf: "start" }}>
                <div className="wa-bubble">{fill(t.body, vars)}</div>
                {kind === "checkin" && (
                  <>
                    <div className="wa-button">↩ {t.button}</div>
                    <div className="wa-note">When the guest taps it:</div>
                    <div className="wa-bubble">{fill(t.reply ?? "", vars)}</div>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </section>

      <section className="card" aria-labelledby="lst">
        <div className="card-head">
          <h2 id="lst">Listings</h2>
          <span className="hint">name and colour in this app</span>
        </div>
        {(listings ?? []).map((l) => (
          <ListingRow key={l.id} listing={l} onSave={(patch) => saveListing(l.id, patch)} />
        ))}
      </section>
      <div className="footnote">Time zone {status.timezone} · automatic confirmations only for bookings made after {new Date(status.automationSince).toLocaleString("en-GB")}</div>
    </>
  );
}

function ListingRow({ listing, onSave }: { listing: Json; onSave: (patch: Json) => void }) {
  const [v, setV] = useState({ short_name: listing.short_name ?? "", color: listing.color ?? "#FF385C" });
  const dirty = v.short_name !== (listing.short_name ?? "") || v.color !== listing.color;
  return (
    <div className="lst-row">
      <label className="field">
        <span className="faint">Colour</span>
        <input type="color" value={v.color} onChange={(e) => setV({ ...v, color: e.target.value })} style={{ width: 36, height: 36, border: 0, background: "none", padding: 0 }} aria-label="Colour" />
      </label>
      <label className="field">
        Short name
        <input className="input" value={v.short_name} onChange={(e) => setV({ ...v, short_name: e.target.value })} title={listing.name} />
      </label>
      <button className="btn small" disabled={!dirty} onClick={() => onSave(v)} style={{ height: 36 }}>Save</button>
    </div>
  );
}
