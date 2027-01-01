import { useState } from "react";
import { api, useApi, type Json } from "../api";
import { dateRange, dateTime, inr2, longDate, maskPhone, time12 } from "../format";
import { Icon, KIND_LABEL, ListingName, Loading, StatusChip, messageState, useToast } from "../ui";

export default function Booking({ id }: { id: string }) {
  const { data: r, error, reload } = useApi(`/reservations/${id}`);
  const toast = useToast();
  const [gate, setGate] = useState("");
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const [editPhone, setEditPhone] = useState<string | null>(null);
  const [preview, setPreview] = useState<"confirmation" | "checkin" | "wifi" | "checkout" | "review">("checkin");

  if (!r) return <Loading error={error} />;
  const checkin = r.messages?.checkin;
  const codeSent = checkin && ["sent", "delivered", "read"].includes(checkin.status);
  const canSend = r.guestMessages && r.status === "confirmed" && gate.length >= 3 && code.length >= 3 && !sending;

  const send = async () => {
    setSending(true);
    try {
      const m = await api(`/reservations/${id}/checkin`, { method: "POST", body: { gateCode: gate, passcode: code } });
      if (m.status === "failed") toast(`Not sent: ${m.error}`);
      else if (m.status === "scheduled") toast(m.error ?? "Queued");
      else toast(m.error?.startsWith("Dry run") ? "Button sent (dry run: logged, not delivered)" : "Button sent. The guest taps it to get the door codes");
      setGate("");
      setCode("");
      await reload();
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const savePhone = async () => {
    try {
      await api(`/reservations/${id}`, { method: "PATCH", body: { phone: editPhone } });
      setEditPhone(null);
      toast("Phone number saved");
      await reload();
    } catch (err) {
      toast((err as Error).message);
    }
  };

  const retry = async (mid: number) => {
    const m = await api(`/messages/${mid}/retry`, { method: "POST" }).catch((e) => ({ status: "failed", error: e.message }));
    toast(m.status === "failed" ? `Still failing: ${m.error}` : "Message sent");
    await reload();
  };

  const roomAfterDiscount = (r.accommodation ?? 0) - (r.discounts ?? 0);
  const otherFees = Math.round(((r.gross_total ?? 0) - roomAfterDiscount - (r.cleaning_fee ?? 0) - (r.gst ?? 0)) * 100) / 100;
  /** What Airbnb took off beyond its fee and the GST; negative when it took less. */
  const otherTaken = Math.round(((r.gross_total ?? 0) - (r.airbnb_fee ?? 0) - (r.gst ?? 0) - (r.net_revenue ?? 0)) * 100) / 100;

  return (
    <>
      <header className="page-head">
        <div>
          <div className="sub">
            <a href="#/reservations" className="muted">Reservations</a> / <span className="num">{r.confirmation_code}</span>
          </div>
          <h1 style={{ display: "flex", alignItems: "center", gap: 12 }}>
            {r.guest_name ?? "Guest"} <StatusChip status={r.status} />
          </h1>
          <div className="muted" style={{ marginTop: 6, display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
            <ListingName listing={r.listing} /> · <span className="num">{dateRange(r.check_in, r.check_out)}</span> · {r.nights} night{r.nights === 1 ? "" : "s"} · {r.guests ?? "?"} guest{r.guests === 1 ? "" : "s"}
          </div>
        </div>
      </header>

      <div className="grid-2">
        <div style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
          {/* Door code */}
          <section className="card card-pad" aria-labelledby="code" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "baseline" }}>
              <h2 id="code">Check-in · door codes</h2>
              <span className="muted" style={{ fontSize: 12.5 }}>
                Arrives {longDate(r.check_in)} {r.check_in_time ? `· from ${time12(r.check_in_time)}` : ""}
              </span>
            </div>
            {!r.guestMessages ? (
              <div className="notice warn">Messages to guests are switched off in Settings, so the app won't send door codes. Send them to the guest yourself.</div>
            ) : codeSent ? (
              <div className="notice">
                {checkin.gate_code && <>Main gate <span className="num" style={{ color: "var(--text)" }}>{checkin.gate_code}#</span> and </>}
                door <span className="num" style={{ color: "var(--text)" }}>{checkin.passcode}#</span> · {messageState(checkin).label}.
                {!checkin.reply_status && " If they don't tap it before they arrive, send the codes yourself."} Typing new door codes below sends a new button.
              </div>
            ) : (
              <div className="muted" style={{ fontSize: 13 }}>Type both door codes, without the #. The guest gets a WhatsApp message with a “{r.checkinReply.button}” button. When they tap it, the app sends the codes{r.hasCheckinVideo ? " with your check-in video" : ""} and the Wi-Fi details.</div>
            )}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
              {([["Main gate (white door)", gate, setGate], ["Property (brown door)", code, setCode]] as const).map(([label, value, set]) => (
                <label key={label} className="field" style={{ flex: "1 1 180px" }}>
                  {label}
                  <input
                    className="input code-input"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={13}
                    placeholder="• • • •"
                    value={value}
                    onChange={(e) => set(e.target.value.replace(/[\s#]/g, ""))}
                    onKeyDown={(e) => e.key === "Enter" && canSend && send()}
                    disabled={r.status !== "confirmed" || !r.guestMessages}
                  />
                </label>
              ))}
              <button className="btn primary" style={{ height: 52, padding: "0 20px" }} disabled={!canSend} onClick={send}>
                {sending ? "Sending…" : codeSent ? "Send again" : "Send on WhatsApp"}
              </button>
            </div>
            {r.guestMessages && r.lastGateCode && gate !== r.lastGateCode && r.status === "confirmed" && (
              <button className="btn small ghost" style={{ alignSelf: "flex-start" }} onClick={() => setGate(r.lastGateCode)}>Use the last main gate door code ({r.lastGateCode})</button>
            )}
            {r.guestMessages && !r.phone && r.status === "confirmed" && (
              <div className="notice warn">No WhatsApp number for this guest yet. Add it below and the message goes out right away.</div>
            )}
          </section>

          {r.hostAlerts.length > 0 && (
            <section className="card card-pad" aria-labelledby="alerts">
              <h2 id="alerts" style={{ marginBottom: 8 }}>New booking alerts</h2>
              {r.hostAlerts.map((a: Json) => {
                const s = messageState(a);
                return (
                  <div className="kv" key={a.id}>
                    <span className="num">{maskPhone(a.phone)}</span>
                    <span>{s.label}{s.detail ? ` · ${s.detail}` : ""}</span>
                  </div>
                );
              })}
            </section>
          )}

          {/* Messages timeline */}
          <section className="card" aria-labelledby="msgs">
            <div className="card-head">
              <h2 id="msgs">WhatsApp messages</h2>
              <span className="hint">tap one to preview</span>
            </div>
            <div className="tl">
              {(["confirmation", "checkin", "wifi", "checkout", "review"] as const).map((k) => {
                const m = r.messages?.[k];
                const s = messageState(m);
                const auto = k === "checkin" ? "Sent by you; the codes follow when the guest taps the button" : k === "wifi" ? "Automatic, right after the door codes" : k === "confirmation" ? "Automatic, right after booking" : k === "review" ? "Automatic, the day after check-out" : "Automatic, on check-out day";
                return (
                  <div
                    key={k}
                    className={`tl-item${preview === k ? " selected" : ""}`}
                    onClick={() => setPreview(k)}
                    style={{ cursor: "pointer" }}
                  >
                    <span className={`tl-icon ${s.tone === "idle" ? "" : s.tone}`}>
                      {k === "confirmation" ? Icon.check : k === "checkin" || k === "wifi" ? Icon.key : k === "checkout" ? Icon.arrowOut : Icon.star}
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 500 }}>{KIND_LABEL[k]}</div>
                      <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                        {s.label}
                        {s.detail ? ` · ${s.detail}` : ""}
                        {!m && ` · ${auto}`}
                      </div>
                    </div>
                    {m && (m.status === "failed" || m.reply_status === "failed" || (m.status === "scheduled" && m.error && r.phone)) && r.guestMessages && (
                      <button
                        className="btn small"
                        onClick={(e) => {
                          e.stopPropagation();
                          void retry(m.id);
                        }}
                      >
                        Retry
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          <section className="card card-pad" aria-label="Preview">
            <div className="muted" style={{ fontSize: 12.5, marginBottom: 10 }}>
              Preview · {KIND_LABEL[preview]}
            </div>
            <div className="wa">
              <div className="wa-bubble">
                {r.messages?.[preview]?.body ?? r.previews?.[preview]}
                <div className="wa-meta">{r.messages?.[preview]?.sent_at ? dateTime(r.messages[preview].sent_at) : "not sent"}</div>
              </div>
              {preview === "checkin" && (
                <>
                  <div className="wa-button">↩ {r.checkinReply.button}</div>
                  <div className="wa-note">When the guest taps it:</div>
                  <div className="wa-bubble">
                    {(checkin?.reply_at ? checkin.with_video : r.hasCheckinVideo) ? <div className="wa-video">▶ Check-in video</div> : null}
                    {r.checkinReply.body}
                    <div className="wa-meta">{checkin?.reply_at ? dateTime(checkin.reply_at) : "not sent"}</div>
                  </div>
                </>
              )}
            </div>
          </section>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
          {/* Guest */}
          <section className="card card-pad" aria-labelledby="guest">
            <h2 id="guest" style={{ marginBottom: 8 }}>Guest</h2>
            <div className="kv">
              <span>WhatsApp</span>
              {editPhone === null ? (
                <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <span className="num">{r.phone ? maskPhone(r.phone) : <span className="faint">none yet</span>}</span>
                  {r.phoneSource === "host" && <span className="chip">typed in</span>}
                  <button className="btn small ghost" onClick={() => setEditPhone(r.phone_override ?? r.guest_phone ?? "")}>
                    {r.phone ? "Edit" : "Add"}
                  </button>
                </span>
              ) : (
                <span style={{ display: "flex", gap: 6 }}>
                  <input className="input num" style={{ height: 30, width: 170 }} placeholder="+91 98765 43210" value={editPhone} autoFocus onChange={(e) => setEditPhone(e.target.value)} onKeyDown={(e) => e.key === "Enter" && savePhone()} />
                  <button className="btn small primary" onClick={savePhone}>Save</button>
                  <button className="btn small ghost" onClick={() => setEditPhone(null)}>Cancel</button>
                </span>
              )}
            </div>
            <div className="kv"><span>Language</span><span>{r.guest_language ?? "—"}</span></div>
            <div className="kv"><span>Guests</span><span className="num">{r.guests ?? "—"}</span></div>
            <div className="kv"><span>Confirmation code</span><span className="num">{r.confirmation_code}</span></div>
            <div className="kv"><span>Booked</span><span>{dateTime(r.booked_at)}</span></div>
            <div className="kv"><span>Check-in</span><span>{longDate(r.check_in)} {time12(r.check_in_time)}</span></div>
            <div className="kv"><span>Check-out</span><span>{longDate(r.check_out)} {time12(r.check_out_time)}</span></div>
          </section>

          {/* Money */}
          <section className="card card-pad" aria-labelledby="money">
            <h2 id="money" style={{ marginBottom: 8 }}>Money</h2>
            <div className="kv"><span>Room · {r.nights} night{r.nights === 1 ? "" : "s"}</span><span className="num">{inr2(r.accommodation)}</span></div>
            {r.discounts > 0 && <div className="kv"><span>Discounts</span><span className="num muted">−{inr2(r.discounts)}</span></div>}
            {r.cleaning_fee > 0 && <div className="kv"><span>Cleaning fee</span><span className="num">{inr2(r.cleaning_fee)}</span></div>}
            {Math.abs(otherFees) > 1 && <div className="kv"><span>Other guest fees</span><span className="num">{inr2(otherFees)}</span></div>}
            <div className="kv"><span>GST (paid by guest)</span><span className="num">{inr2(r.gst)}</span></div>
            <div className="kv"><span style={{ color: "var(--text)" }}>Guest paid</span><span className="num">{inr2(r.gross_total)}</span></div>
            <div className="kv"><span>Airbnb fee</span><span className="num muted">−{inr2(r.airbnb_fee)}</span></div>
            <div className="kv"><span>GST</span><span className="num muted">−{inr2(r.gst)}</span></div>
            {Math.abs(otherTaken) > 1 && <div className="kv"><span>{otherTaken > 0 ? "Other Airbnb deductions" : "Adjustment by Airbnb"}</span><span className="num muted">{otherTaken > 0 ? "−" : "+"}{inr2(Math.abs(otherTaken))}</span></div>}
            <div className="kv" style={{ paddingTop: 14 }}>
              <span style={{ color: "var(--text)", fontWeight: 500 }}>Your payout</span>
              <span className="num" style={{ fontSize: 20, color: "var(--ok-text)" }}>{inr2(r.net_revenue)}</span>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
