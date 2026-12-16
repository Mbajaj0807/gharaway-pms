import { useState } from "react";
import { api, useApi, type Json } from "../api";
import { ago, inr } from "../format";
import { Icon, Loading, useToast } from "../ui";

/** Prices and discounts per listing. Airbnb locks these in its own app while Repull is connected. */
export default function Discounts() {
  const { data, error, reload } = useApi("/discounts");
  const [picked, setPicked] = useState<string | null>(null);
  if (!data) return <Loading error={error} />;
  const listing = data.listings.find((l: Json) => l.id === picked) ?? data.listings[0];
  if (!listing) return null;
  return (
    <section className="card" aria-label="Standard prices and discounts">
      <div className="card-head">
        <h2>Standard prices &amp; discounts</h2>
        <span className="hint">{listing.discounts ? `read ${ago(listing.discounts.fetchedAt)}` : ""}</span>
      </div>
      <div className="disc-tabs">
        <div className="tabs" role="group" aria-label="Listing">
          {data.listings.map((l: Json) => (
            <button key={l.id} type="button" className={`tab${l.id === listing.id ? " active" : ""}`} aria-pressed={l.id === listing.id} onClick={() => setPicked(l.id)}>
              <span className="dot" style={{ color: l.color }} /> {l.name}
            </button>
          ))}
        </div>
      </div>
      <Panel key={`${listing.id}-${listing.discounts?.fetchedAt}-${JSON.stringify([listing.discounts?.lengthOfStay, listing.discounts?.basePrice, listing.discounts?.weekendPrice, listing.discounts?.lastMinute])}`} listing={listing} dryRun={data.dryRun} reload={reload} />
    </section>
  );
}

function Panel({ listing, dryRun, reload }: { listing: Json; dryRun: boolean; reload: () => Promise<void> }) {
  const toast = useToast();
  const d = listing.discounts;
  const [tiers, setTiers] = useState<Array<{ minNights: string; percent: string }>>(() => (d?.lengthOfStay ?? []).map((t: Json) => ({ minNights: String(t.minNights), percent: String(t.percent) })));
  const [base, setBase] = useState(String(d?.basePrice ?? ""));
  const [weekend, setWeekend] = useState(String(d?.weekendPrice ?? ""));
  const [late, setLate] = useState<Array<{ days: string; percent: string }>>(() => (d?.lastMinute ?? []).map((t: Json) => ({ days: String(t.days), percent: String(t.percent) })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<Json>, done: string) => {
    setBusy(true);
    setError(null);
    try {
      const r = await fn();
      toast(r?.dryRun ? "Dry run: logged, nothing sent to Airbnb" : done);
      await reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const load = (
    <button className="btn small" disabled={busy} title="Uses 4 API calls" onClick={() => run(() => api(`/discounts/${listing.id}/refresh`, { method: "POST" }), "Discounts read from Airbnb")}>
      {Icon.refresh} Read from Airbnb
    </button>
  );
  if (!d)
    return (
      <div className="card-pad">
        <p className="muted" style={{ marginTop: 0 }}>Not loaded yet. Reading this listing uses 4 API calls.</p>
        {load}
        {error && <div className="error" role="alert">{error}</div>}
      </div>
    );

  const changed = JSON.stringify(tiers.map((t) => [Number(t.minNights), Number(t.percent)])) !== JSON.stringify(d.lengthOfStay.map((t: Json) => [t.minNights, t.percent]));
  const edit = (i: number, k: "minNights" | "percent", v: string) => setTiers((ts) => ts.map((t, j) => (j === i ? { ...t, [k]: v } : t)));
  const where = dryRun ? "This is a dry run, so nothing will be sent." : "This changes your live Airbnb listing.";
  const saveTiers = () => {
    const text = tiers.length ? tiers.map((t) => `${t.percent}% off from ${t.minNights} nights`).join("\n") : "No stay discounts";
    if (window.confirm(`Set stay discounts for ${listing.name}?\n\n${text}\n\n${where}`))
      void run(() => api(`/discounts/${listing.id}/length-of-stay`, { method: "PUT", body: { discounts: tiers.map((t) => ({ minNights: Number(t.minNights), percent: Number(t.percent) })) } }), "Stay discounts updated on Airbnb");
  };
  const pricing = { basePrice: base, weekendPrice: weekend, lastMinute: late.map((t) => ({ days: Number(t.days), percent: Number(t.percent) })) };
  const pricingChanged = Number(base) !== d.basePrice || Number(weekend) !== d.weekendPrice || JSON.stringify(pricing.lastMinute) !== JSON.stringify(d.lastMinute);
  const editLate = (i: number, k: "days" | "percent", v: string) => setLate((ts) => ts.map((t, j) => (j === i ? { ...t, [k]: v } : t)));
  const savePricing = () => {
    const lines = [`Base price: ${inr(d.basePrice)} → ${inr(Number(base))}`, `Weekend price: ${inr(d.weekendPrice)} → ${inr(Number(weekend))}`, `Last-minute: ${late.length ? late.map((t) => `${t.percent}% off within ${t.days} days`).join(", ") : "none"}`];
    if (window.confirm(`Change standard prices for ${listing.name}?\n\n${lines.join("\n")}\n\nNights with their own price in the calendar keep it.\n\n${where}`))
      void run(() => api(`/discounts/${listing.id}/pricing`, { method: "PUT", body: pricing }), "Standard prices updated on Airbnb");
  };
  const togglePromo = (p: Json) => {
    if (window.confirm(`Turn ${p.on ? "off" : "on"} “${p.label}” for ${listing.name}?\n\n${where}`))
      void run(() => api(`/discounts/${listing.id}/promotions`, { method: "PUT", body: { type: p.type, on: !p.on } }), `${p.label} turned ${p.on ? "off" : "on"}`);
  };

  return (
    <div className="disc-grid">
      <div>
        <h3>Longer stays</h3>
        {tiers.length === 0 && <p className="muted">No discount for longer stays.</p>}
        {tiers.map((t, i) => (
          <div key={i} className="tier">
            <input className="input" type="number" min={1} max={99} aria-label="Percent off" value={t.percent} onChange={(e) => edit(i, "percent", e.target.value)} />
            <span>% off from</span>
            <input className="input" type="number" min={2} max={90} aria-label="Minimum nights" value={t.minNights} onChange={(e) => edit(i, "minNights", e.target.value)} />
            <span>nights</span>
            <button className="btn small ghost" aria-label={`Remove the ${t.minNights}-night discount`} onClick={() => setTiers((ts) => ts.filter((_, j) => j !== i))}>Remove</button>
          </div>
        ))}
        <div className="row" style={{ marginTop: 12 }}>
          {tiers.length < 10 && <button className="btn small" onClick={() => setTiers((ts) => [...ts, { minNights: "", percent: "" }])}>Add</button>}
          {changed && <button className="btn small primary" disabled={busy} onClick={saveTiers}>Save</button>}
        </div>
      </div>

      <div>
        <h3>Airbnb promotions</h3>
        {d.promotionsError && <p className="error">Couldn't read promotions: {d.promotionsError}</p>}
        {!d.promotionsError && d.promotions.length === 0 && <p className="muted">Airbnb offers none for this listing.</p>}
        {d.promotions.map((p: Json) => (
          <div key={p.type} className="promo">
            <div style={{ flex: 1 }}>
              <div>{p.label}{p.percent ? ` · ${p.percent}%` : ""}</div>
              <div className="footnote">{!p.on && !p.canAdd && p.reason ? p.reason : p.description}</div>
            </div>
{p.type === "custom" ? <span className={`chip ${p.on ? "warn" : ""}`}>{p.on ? "Running" : "Off"}</span> : <button className={`switch${p.on ? " on" : ""}`} role="switch" aria-checked={p.on} aria-label={p.label} disabled={busy || (p.on ? !p.canRemove : !p.canAdd)} onClick={() => togglePromo(p)} />}
          </div>
        ))}
      </div>

      <div>
        <h3>Standard price</h3>
        <div className="cal-two">
          <label className="field">
            Base price (₹)
            <input className="input" type="number" min={100} step={1} value={base} onChange={(e) => setBase(e.target.value)} />
          </label>
          <label className="field">
            Weekend price (₹)
            <input className="input" type="number" min={100} step={1} value={weekend} onChange={(e) => setWeekend(e.target.value)} />
          </label>
        </div>
        <h3 style={{ marginTop: 20 }}>Last-minute bookings</h3>
        {late.length === 0 && <p className="muted">No last-minute discount.</p>}
        {late.map((t, i) => (
          <div key={i} className="tier">
            <input className="input" type="number" min={1} max={99} aria-label="Last-minute percent off" value={t.percent} onChange={(e) => editLate(i, "percent", e.target.value)} />
            <span>% off within</span>
            <input className="input" type="number" min={1} max={28} aria-label="Days before arrival" value={t.days} onChange={(e) => editLate(i, "days", e.target.value)} />
            <span>days</span>
            <button className="btn small ghost" aria-label={`Remove the ${t.days}-day last-minute discount`} onClick={() => setLate((ts) => ts.filter((_, j) => j !== i))}>Remove</button>
          </div>
        ))}
        {d.otherRules.map((r: Json, i: number) => (
          <div key={i} className="kv"><span>{r.type.toLowerCase().replace(/_/g, " ")} ({r.threshold})</span><span className="num">{r.change}{r.unit === "PERCENT" ? "%" : ""}</span></div>
        ))}
        <div className="row" style={{ margin: "12px 0" }}>
          <button className="btn small" onClick={() => setLate((ts) => [...ts, { days: "", percent: "" }])}>Add last-minute</button>
          {pricingChanged && <button className="btn small primary" disabled={busy} onClick={savePricing}>Save</button>}
        </div>
        {load}
      </div>
      {error && <div className="error disc-error" role="alert">{error}</div>}
    </div>
  );
}
