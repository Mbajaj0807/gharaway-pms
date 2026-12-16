import { useEffect, useRef, useState } from "react";
import { CALENDAR_CHANGED, api, useApi, type Json } from "./api";
import { longDate } from "./format";
import { datesLabel, monthTitle, shiftMonth, weekday, WEEKDAYS } from "./pages/Calendar";
import { Icon, useToast } from "./ui";

const nights = (n: number) => `${n} night${n === 1 ? "" : "s"}`;
const isClosed = (d: Json) => d.cells.every((c: Json) => c.state === "closed");

/** Opens a dialog that blocks every listing, today or on chosen dates. */
export default function BlockListings() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn block-btn" onClick={() => setOpen(true)}>{Icon.block} Block</button>
      {open && <BlockDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function BlockDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const ref = useRef<HTMLDialogElement>(null);
  const [month, setMonth] = useState<string | null>(null);
  const { data, error: loadError, loading } = useApi(month ? `/calendar?month=${month}` : "/calendar");
  const [step, setStep] = useState<"choose" | "dates">("choose");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [plan, setPlan] = useState<Json | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => ref.current?.showModal(), []);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  /** Says what would happen; sends nothing. */
  const review = (dates: string[]) =>
    run(async () => setPlan(await api("/calendar/preview", { method: "POST", body: { listingIds: data.listings.map((l: Json) => l.id), dates, available: false } })));
  const block = () =>
    run(async () => {
      const r = await api("/calendar/apply", { method: "POST", body: { listingIds: plan!.perListing.map((l: Json) => l.listingId), dates: plan!.dates, available: false } });
      window.dispatchEvent(new Event(CALENDAR_CHANGED));
      if (!r.ok) throw new Error(`Not blocked everywhere. ${r.results.map((x: Json) => `${x.name}: ${x.ok ? "blocked" : x.error}`).join(" · ")}`);
      onClose();
      toast(r.dryRun ? "Dry run: logged, nothing sent to Airbnb" : `Blocked on all listings: ${datesLabel(plan!.dates)}`);
    });
  const toggle = (date: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (!next.delete(date)) next.add(date);
      return next;
    });

  const dates = [...selected].sort();
  const openNow = plan?.perListing.some((l: Json) => l.openNow + l.closedNow < plan.dates.length || l.openNow > 0);
  const back = () => {
    setError(null);
    if (plan) setPlan(null);
    else setStep("choose");
  };

  let title = "Block all listings";
  let body;
  if (!data) body = <p className={loadError ? "error" : "muted"}>{loadError ? `Couldn't load the calendar: ${loadError}` : "Loading…"}</p>;
  else if (plan) {
    title = !plan.dates.length ? "Nothing to block" : !openNow ? "Already blocked" : `Block ${nights(plan.dates.length)} on all listings?`;
    body = (
      <>
        <p>{plan.dates.length ? (plan.dates.length === 1 ? longDate(plan.dates[0]) : datesLabel(plan.dates, 12)) : "A guest has booked, so the place is already taken."}</p>
        {openNow && <p className="muted">Guests won't be able to book {plan.perListing.map((l: Json) => l.name).join(", ")}. To open the nights again, use Calendar &amp; pricing.</p>}
        {plan.dates.length > 0 && plan.skipped.length > 0 && <div className="notice">Booked, so left alone: {datesLabel(plan.skipped, 12)}</div>}
      </>
    );
  } else if (step === "choose")
    body = (
      <div className="block-choices">
        <button className="btn" disabled={busy} onClick={() => review([data.today])}>
          <b>Today</b>
          <span className="muted">{longDate(data.today)}</span>
        </button>
        <button className="btn" disabled={busy} onClick={() => setStep("dates")}>
          <b>Choose dates</b>
          <span className="muted">Pick nights on a calendar</span>
        </button>
      </div>
    );
  else
    body = (
      <>
        <div className="pick-head">
          <button className="btn small" onClick={() => setMonth(shiftMonth(data.month, -1))} disabled={loading || data.month <= data.today.slice(0, 7)} aria-label="Previous month">‹</button>
          <b>{monthTitle(data.month)}</b>
          <button className="btn small" onClick={() => setMonth(shiftMonth(data.month, 1))} disabled={loading || data.month >= data.lastDate.slice(0, 7)} aria-label="Next month">›</button>
        </div>
        <div className="pick">
          {WEEKDAYS.map((w) => <div key={w} className="cal-wd">{w}</div>)}
          {data.days.map((d: Json, i: number) => {
            const state = d.full ? "booked" : isClosed(d) ? "blocked" : "";
            const on = selected.has(d.date);
            return (
              <button
                key={d.date}
                type="button"
                className={`pick-day num${on ? " on" : ""}${d.date === data.today ? " today" : ""} ${state}`}
                style={i === 0 ? { gridColumnStart: weekday(d.date) + 1 } : undefined}
                disabled={d.past || Boolean(state) || d.date > data.lastDate}
                aria-pressed={on}
                aria-label={`${longDate(d.date)}${state ? `, ${state}` : ""}`}
                onClick={() => toggle(d.date)}
              >
                {Number(d.date.slice(8))}
              </button>
            );
          })}
        </div>
        <div className="footnote pick-legend"><span className="booked">Booked</span><span className="blocked">Already blocked</span></div>
        <p className="muted">{dates.length ? `${nights(dates.length)}: ${datesLabel(dates, 6)}` : "Tap the nights to block. You can pick from several months."}</p>
      </>
    );

  return (
    <dialog ref={ref} className="dialog" aria-labelledby="block-title" onCancel={(e) => { e.preventDefault(); if (!busy) onClose(); }}>
      <h2 id="block-title">{title}</h2>
      {body}
      {error && <div className="error" role="alert">{error}</div>}
      <div className="row" style={{ justifyContent: "flex-end" }}>
        {(plan || step === "dates") && <button className="btn ghost" onClick={back} disabled={busy}>Back</button>}
        <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        {data && !plan && step === "dates" && <button className="btn primary" onClick={() => review(dates)} disabled={busy || !dates.length}>Continue</button>}
        {plan && openNow && <button className="btn primary" onClick={block} disabled={busy}>{busy ? "Blocking…" : plan.dryRun ? "Log as dry run" : "Block on Airbnb"}</button>}
      </div>
    </dialog>
  );
}
