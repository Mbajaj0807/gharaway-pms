import { useEffect, useRef, useState } from "react";
import { api, useApi, useReloadOnCalendarChange, type Json } from "../api";
import { ago, dateTime, dayMonth, inr, longDate } from "../format";
import { Icon, Loading, useToast } from "../ui";
import Automation from "./Automation";
import Discounts from "./Discounts";

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const weekday = (d: string) => (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;
export const shiftMonth = (m: string, n: number) => {
  const d = new Date(`${m}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
};
export const monthTitle = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/** ["2026-12-01","2026-12-02","2026-12-05"] -> "1 Dec – 2 Dec, 5 Dec" */
export function datesLabel(dates: string[], max = 4): string {
  const runs: Array<[string, string]> = [];
  for (const d of [...dates].sort()) {
    const last = runs[runs.length - 1];
    if (last && Date.parse(d) - Date.parse(last[1]) === 86_400_000) last[1] = d;
    else runs.push([d, d]);
  }
  const text = runs.slice(0, max).map(([a, b]) => (a === b ? dayMonth(a) : `${dayMonth(a)} – ${dayMonth(b)}`)).join(", ");
  return runs.length > max ? `${text} and ${runs.length - max} more` : text;
}

const nights = (n: number) => `${n} night${n === 1 ? "" : "s"}`;

/** "Dr. Asha Verma" -> "Asha" */
const firstName = (full?: string | null) => (full ?? "").split(/\s+/).filter((w) => w && !/^(dr|mr|mrs|ms|prof)\.?$/i.test(w))[0] ?? "Booked";

function cellText(c: Json): string {
  if (c.state === "booked") return firstName(c.booking.guest);
  if (c.state === "open") return c.price ? inr(c.price) : "Open";
  if (c.state === "unknown") return "—";
  return c.state === "closed_booked" ? "Closed" : "Blocked";
}

/** Nobody booked it, but it's closed on every listing. */
const isBlocked = (d: Json) => !d.past && d.cells.length > 0 && d.cells.every((c: Json) => c.state === "closed");

export default function Calendar() {
  const toast = useToast();
  const [month, setMonth] = useState<string | null>(null);
  const { data, error, reload } = useApi(month ? `/calendar?month=${month}` : "/calendar");
  useReloadOnCalendarChange(reload);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [listingIds, setListingIds] = useState<string[] | null>(null);
  const [price, setPrice] = useState("");
  const [minNights, setMinNights] = useState("");
  const [open, setOpen] = useState<"keep" | "open" | "close">("keep");
  const [plan, setPlan] = useState<Json | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const anchor = useRef<string | null>(null);
  const drag = useRef<{ from: string; base: Set<string>; moved: boolean } | null>(null);

  /** A drag that ends where it began also fires a click; don't let it undo the drag. */
  const dragged = useRef(false);

  useEffect(() => {
    const up = () => (drag.current = null);
    window.addEventListener("pointerup", up);
    return () => window.removeEventListener("pointerup", up);
  }, []);

  if (!data) return <Loading error={error} />;

  const ids: string[] = listingIds ?? data.listings.map((l: Json) => l.id);
  const can = (d: Json) => !d.past && !d.full && d.date <= data.lastDate;
  const selectable: Json[] = data.days.filter(can);
  const between = (a: string, b: string) => {
    const [lo, hi] = a < b ? [a, b] : [b, a];
    return selectable.filter((d) => d.date >= lo && d.date <= hi).map((d) => d.date);
  };
  const toggle = (date: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (!next.delete(date)) next.add(date);
      return next;
    });
  const click = (date: string, shift: boolean) => {
    if (shift && anchor.current) setSelected((s) => new Set([...s, ...between(anchor.current!, date)]));
    else toggle(date);
    anchor.current = date;
  };

  const goto = (m: string) => setMonth(m);
  const dates = [...selected].sort();
  const change = () => ({
    listingIds: ids,
    dates,
    price: price === "" ? undefined : Number(price),
    minNights: minNights === "" ? undefined : Number(minNights),
    available: open === "keep" ? undefined : open === "open",
  });

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setFormError(null);
    try {
      await fn();
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const review = () => run(async () => setPlan(await api("/calendar/preview", { method: "POST", body: change() })));
  const finish = async (r: Json, done: string) => {
    if (r.dryRun) toast("Dry run: logged, nothing sent to Airbnb");
    else if (r.ok) toast(r.keptClosed.length ? `${done}. ${nights(r.keptClosed.length)} stayed closed (booked)` : done);
    else setFormError(r.results.filter((x: Json) => !x.ok).map((x: Json) => `${x.name}: ${x.error}`).join(" · "));
    await reload();
  };
  const apply = () =>
    run(async () => {
      const body = { listingIds: plan!.perListing.map((l: Json) => l.listingId), dates: plan!.dates, ...plan!.values };
      setPlan(null);
      const r = await api("/calendar/apply", { method: "POST", body });
      if (r.ok && !r.dryRun) {
        setSelected(new Set());
        setPrice("");
        setMinNights("");
        setOpen("keep");
      }
      await finish(r, "Airbnb updated");
    });
  const closeBooked = () => run(async () => finish(await api("/calendar/close-booked", { method: "POST", body: {} }), "Nights closed on Airbnb"));
  const sync = () =>
    run(async () => {
      await api("/sync/availability", { method: "POST" });
      await reload();
      toast("Calendar read from Airbnb");
    });

  /** Current price of the selected nights in this month, e.g. "₹2,400" or "₹6,000–₹6,749". */
  const priceNow = (id: string) => {
    const cells = data.days.filter((d: Json) => selected.has(d.date)).map((d: Json) => d.cells.find((c: Json) => c.listingId === id));
    const prices = cells.filter((c: Json) => c?.price).map((c: Json) => c.price);
    const closed = cells.filter((c: Json) => c?.state === "closed").length;
    const lo = Math.min(...prices), hi = Math.max(...prices);
    const text = !prices.length ? "" : lo === hi ? inr(lo) : `${inr(lo)}–${inr(hi)}`;
    return closed ? `${text} (${closed} blocked)` : text;
  };

  const riskNights = data.risks.reduce((n: number, r: Json) => n + r.dates.length, 0);
  const name = (id: string) => {
    const l = data.listings.find((x: Json) => x.id === id);
    return l?.short_name || l?.name || id;
  };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="sub">Prices and open nights on Airbnb · read {ago(data.lastSync)}</div>
          <h1>Calendar &amp; pricing</h1>
        </div>
        <div className="row">
          <span className={`chip ${data.dryRun ? "warn" : "ok"}`}>{data.dryRun ? "Dry run" : "Live on Airbnb"}</span>
          <button className="btn" onClick={sync} disabled={busy} title={`Uses ${data.listings.length} API calls`}>
            {Icon.refresh} Read from Airbnb
          </button>
        </div>
      </div>

      {data.dryRun && (
        <div className="notice warn">
          Dry run: you can try everything here, but changes are only logged. To change Airbnb, set REPULL_WRITES_DRY_RUN=false in backend/.env and restart the backend.
        </div>
      )}
      {!data.hasPrices && <div className="notice">No prices stored yet. Choose “Read from Airbnb” to load them ({data.listings.length} API calls).</div>}
      {riskNights > 0 && (
        <section className="card card-pad risk" aria-label="Double-booking risk">
          <div>
            <h2>Booked nights are still open on another listing</h2>
            <p className="muted">These could be double-booked. If the booking is cancelled, the app opens them again.</p>
            {data.risks.map((r: Json) => (
              <div key={r.listingId} className="risk-line">
                <b>{name(r.listingId)}</b>: {datesLabel(r.dates)}
              </div>
            ))}
          </div>
          <button className="btn primary" onClick={closeBooked} disabled={busy}>
            Close {nights(riskNights)}
          </button>
        </section>
      )}

      <div className="grid-2 cal-layout">
        <section className="card" aria-label="Calendar">
          <div className="card-head cal-head">
            <div className="row">
              <button className="btn small" onClick={() => goto(shiftMonth(data.month, -1))} disabled={data.month <= data.today.slice(0, 7)} aria-label="Previous month">‹</button>
              <h2 className="cal-month">{monthTitle(data.month)}</h2>
              <button className="btn small" onClick={() => goto(shiftMonth(data.month, 1))} disabled={data.month >= data.lastDate.slice(0, 7)} aria-label="Next month">›</button>
            </div>
            <div className="row">
              <button className="btn small" onClick={() => setSelected((s) => new Set([...s, ...selectable.map((d) => d.date)]))}>All free nights</button>
              <button className="btn small" onClick={() => setSelected((s) => new Set([...s, ...selectable.filter((d) => [4, 5].includes(weekday(d.date))).map((d) => d.date)]))}>Fri + Sat</button>
            </div>
          </div>
          <div className="cal">
            {WEEKDAYS.map((w) => <div key={w} className="cal-wd">{w}</div>)}
            {data.days.map((d: Json, i: number) => {
              const on = selected.has(d.date);
              const ok = can(d);
              return (
                <button
                  key={d.date}
                  type="button"
                  className={`cal-day${on ? " on" : ""}${d.date === data.today ? " today" : ""}${d.past ? " past" : ""}`}
                  style={i === 0 ? { gridColumnStart: weekday(d.date) + 1 } : undefined}
                  disabled={!ok}
                  aria-pressed={on}
                  aria-label={`${longDate(d.date)}. ${d.cells.map((c: Json) => `${name(c.listingId)}: ${cellText(c)}`).join(", ")}`}
                  title={d.full ? "Booked nights can't be changed" : d.past ? undefined : d.cells.map((c: Json) => `${name(c.listingId)}: ${cellText(c)}`).join("\n")}
                  onPointerDown={(e) => {
                    dragged.current = false;
                    if (e.button === 0 && !e.shiftKey) drag.current = { from: d.date, base: new Set(selected), moved: false };
                  }}
                  onPointerEnter={() => {
                    const s = drag.current;
                    if (!s || (s.from === d.date && !s.moved)) return;
                    s.moved = true;
                    dragged.current = true;
                    anchor.current = d.date;
                    setSelected(new Set([...s.base, ...between(s.from, d.date)]));
                  }}
                  onClick={(e) => {
                    if (dragged.current && e.detail > 0) return;
                    click(d.date, e.shiftKey);
                  }}
                >
                  <span className="cal-num num">{Number(d.date.slice(8))}</span>
                  {d.cells.filter((c: Json) => c.booking).map((c: Json) => (
                    <span key={c.listingId} className="cal-guest" title={`${c.booking.guest ?? "Booked"} · ${name(c.listingId)}`}>{cellText(c)}</span>
                  ))}
                  {!d.cells.some((c: Json) => c.booking) && (d.past || isBlocked(d) || !d.cells.some((c: Json) => c.price)) && (
                    <span className={`cal-free${isBlocked(d) ? " blocked" : ""}`}>{isBlocked(d) ? "Blocked" : "Vacant"}</span>
                  )}
                  {!d.cells.some((c: Json) => c.booking) && !d.past && !isBlocked(d) && d.cells.some((c: Json) => c.price) && d.cells.map((c: Json, j: number) => (
                    <span key={c.listingId} className="cal-price num">
                      <span className="dot" style={{ color: data.listings[j].color }} />
                      {c.state === "open" && c.price ? <span><span className="rupee">₹</span>{inr(c.price).slice(1)}</span> : <span className="faint">{cellText(c)}</span>}
                    </span>
                  ))}
                </button>
              );
            })}
          </div>
          <div className="cal-legend">
            {data.listings.map((l: Json) => <span key={l.id}><span className="dot" style={{ color: l.color }} /> {l.short_name || l.name}</span>)}
          </div>
        </section>

        <section className="card card-pad cal-form" aria-label="Change selected nights">
          <div>
            <h2>{dates.length ? nights(dates.length) + " selected" : "Change nights"}</h2>
            <p className="muted">{dates.length ? datesLabel(dates) : "Click nights, drag across them, or hold Shift for a range."}</p>
          </div>
          <div className="field">
            Listings
            <div className="cal-listings">
              {data.listings.map((l: Json) => (
                <label key={l.id} className="check">
                  <input type="checkbox" checked={ids.includes(l.id)} onChange={(e) => setListingIds(e.target.checked ? [...ids, l.id] : ids.filter((x) => x !== l.id))} />
                  <span className="dot" style={{ color: l.color }} />
                  {l.short_name || l.name}
                  <span className="num cal-now">{priceNow(l.id)}</span>
                </label>
              ))}
            </div>
          </div>
          <div className="cal-two">
            <label className="field">
              Price per night (₹)
              <input className="input" type="number" min={100} step={1} inputMode="numeric" placeholder="No change" value={price} onChange={(e) => setPrice(e.target.value)} />
            </label>
            <label className="field">
              Minimum nights
              <input className="input" type="number" min={1} max={365} step={1} inputMode="numeric" placeholder="No change" value={minNights} onChange={(e) => setMinNights(e.target.value)} />
            </label>
          </div>
          <div className="field">
            Open or block
            <div className="tabs" role="group" aria-label="Open or block">
              {([["keep", "No change"], ["open", "Open"], ["close", "Block"]] as const).map(([k, label]) => (
                <button key={k} type="button" className={`tab${open === k ? " active" : ""}`} aria-pressed={open === k} onClick={() => setOpen(k)}>{label}</button>
              ))}
            </div>
          </div>
          {formError && <div className="error" role="alert">{formError}</div>}
          <div className="row">
            <button className="btn primary" onClick={review} disabled={busy || !dates.length || !ids.length || (price === "" && minNights === "" && open === "keep")}>Review change</button>
            {dates.length > 0 && <button className="btn ghost" onClick={() => setSelected(new Set())}>Clear selection</button>}
          </div>
        </section>
      </div>

      <Automation listings={data.listings} />

      <Discounts />

      {data.changes.length > 0 && (
        <section className="card" aria-label="Recent changes">
          <div className="card-head"><h2>Recent changes</h2></div>
          {data.changes.map((c: Json) => <ChangeRow key={c.id} change={c} name={name} />)}
        </section>
      )}

      {plan && <Confirm plan={plan} onCancel={() => setPlan(null)} onConfirm={apply} />}
    </>
  );
}

const STATUS: Record<string, [string, string]> = { dry_run: ["warn", "Dry run"], sent: ["ok", "Sent"], partial: ["warn", "Partly sent"], failed: ["bad", "Failed"] };

function describe(v: Json): string {
  const out: string[] = [];
  if (v.price !== undefined) out.push(`Price ${inr(v.price)}`);
  if (v.minNights !== undefined) out.push(`Minimum ${nights(v.minNights)}`);
  if (v.available !== undefined) out.push(v.available ? "Opened" : "Blocked");
  if (v.lengthOfStay) out.push(v.lengthOfStay.length ? `Stay discounts: ${v.lengthOfStay.map((t: Json) => `${t.percent}% from ${t.minNights} nights`).join(", ")}` : "Stay discounts removed");
  if (v.basePrice !== undefined) out.push(`Base ${inr(v.basePrice)}, weekend ${inr(v.weekendPrice)}`, v.lastMinute.length ? `Last-minute: ${v.lastMinute.map((t: Json) => `${t.percent}% within ${t.days} days`).join(", ")}` : "No last-minute discount");
  if (v.lastMinuteRemoved) out.push("Last-minute discounts removed");
  if (v.promotion) out.push(`${v.promotion} ${v.on ? "on" : "off"}`);
  return out.join(" · ");
}

function ChangeRow({ change, name }: { change: Json; name: (id: string) => string }) {
  const dates: string[] = JSON.parse(change.dates);
  const [tone, label] = STATUS[change.status] ?? ["", change.status];
  return (
    <div className="list-row">
      <div style={{ flex: 1, minWidth: 0 }}>
        <div>{describe(JSON.parse(change.change))}</div>
        <div className="footnote">
          {JSON.parse(change.listing_ids).map(name).join(", ")}
          {dates.length ? ` · ${datesLabel(dates)}` : ""} · {dateTime(change.made_at)}
        </div>
        {change.error && <div className="error">{change.error}</div>}
      </div>
      <span className={`chip ${tone}`}>{label}</span>
    </div>
  );
}

function Confirm({ plan, onCancel, onConfirm }: { plan: Json; onCancel: () => void; onConfirm: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  const v = plan.values;
  return (
    <dialog ref={ref} className="dialog" aria-labelledby="confirm-title" onCancel={(e) => { e.preventDefault(); onCancel(); }}>
      <h2 id="confirm-title">{plan.dates.length ? `Change ${nights(plan.dates.length)} on ${plan.perListing.length} listing${plan.perListing.length === 1 ? "" : "s"}?` : "Nothing to change"}</h2>
      <p className="muted">{plan.dates.length ? datesLabel(plan.dates, 8) : "Every chosen night is booked."}</p>
      {plan.dates.length > 0 && plan.perListing.map((l: Json) => (
        <div key={l.listingId} className="kv">
          <span><span className="dot" style={{ color: l.color }} /> {l.name}</span>
          <span style={{ textAlign: "right" }}>
            {v.price !== undefined && (
              <div className="num">
                {l.priceNow ? (l.priceNow.min === l.priceNow.max ? inr(l.priceNow.min) : `${inr(l.priceNow.min)}–${inr(l.priceNow.max)}`) : "Unknown"} → {inr(v.price)}
              </div>
            )}
            {v.minNights !== undefined && <div>Minimum {nights(v.minNights)}</div>}
            {v.available === true && <div>Open {l.closedNow ? `(${l.closedNow} closed now)` : "(already open)"}</div>}
            {v.available === false && <div>Block {l.openNow ? `(${l.openNow} open now)` : "(already closed)"}</div>}
          </span>
        </div>
      ))}
      {plan.warnings.map((w: string) => <div key={w} className="notice warn">{w}</div>)}
      {plan.skipped.length > 0 && <div className="notice">Booked, so left alone: {datesLabel(plan.skipped)}</div>}
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <button className="btn" onClick={onCancel}>Cancel</button>
        {plan.dates.length > 0 && <button className="btn primary" onClick={onConfirm}>{plan.dryRun ? "Log as dry run" : "Send to Airbnb"}</button>}
      </div>
    </dialog>
  );
}
