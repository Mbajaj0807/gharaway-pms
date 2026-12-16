import { useState } from "react";
import { api, useApi, type Json } from "../api";
import { time12 } from "../format";
import { Loading, useToast } from "../ui";

/** Auto-block across listings, and tonight's price when the night is still unbooked. */
export default function Automation({ listings }: { listings: Json[] }) {
  const { data, error, setData } = useApi("/automation");
  if (!data) return <Loading error={error} />;
  return <Form key={JSON.stringify([data.autoBlock, data.tonight])} data={data} listings={listings} setData={setData} />;
}

const RESULT: Record<string, string> = {
  changed: "Tonight's price was changed.",
  booked: "Tonight is booked, so the price stayed the same.",
  nothing: "Tonight's price already matched, or the night is closed.",
};

function Form({ data, listings, setData }: { data: Json; listings: Json[]; setData: (d: Json) => void }) {
  const toast = useToast();
  const [time, setTime] = useState<string>(data.tonight.time);
  const [prices, setPrices] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(data.tonight.prices).map(([k, v]) => [k, String(v)])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (patch: { autoBlock?: boolean; enabled?: boolean }, done: string) => {
    setBusy(true);
    setError(null);
    try {
      const body = { autoBlock: patch.autoBlock ?? data.autoBlock, tonight: { enabled: patch.enabled ?? data.tonight.enabled, time, prices } };
      setData(await api("/automation", { method: "PUT", body }));
      toast(done);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const t = data.tonight;
  const changed = time !== t.time || listings.some((l) => (prices[l.id] ?? "") !== String(t.prices[l.id] ?? ""));
  const run = data.tonightResult?.date === data.today ? data.tonightResult : null;

  return (
    <section className="card" aria-label="Automation">
      <div className="card-head">
        <h2>Automation</h2>
        {data.dryRun && <span className="hint">paused while in dry run</span>}
      </div>
      <div className="disc-grid auto-grid">
        <div>
          <div className="promo">
            <div style={{ flex: 1 }}>
              <div>Close the other listings when one is booked</div>
              <div className="footnote">If the booking is cancelled, the nights the app closed are opened again. Nights you block yourself stay blocked.</div>
            </div>
            <button className={`switch${data.autoBlock ? " on" : ""}`} role="switch" aria-checked={data.autoBlock} aria-label="Close the other listings when one is booked" disabled={busy} onClick={() => save({ autoBlock: !data.autoBlock }, data.autoBlock ? "Auto-block is off" : "Auto-block is on")} />
          </div>
        </div>
        <div>
          <div className="promo" style={{ borderBottom: 0 }}>
            <div style={{ flex: 1 }}>
              <div>Change tonight's price if nobody has booked</div>
              <div className="footnote">After {time12(t.time)}, for tonight only. Leave a listing empty to keep its price.</div>
            </div>
            <button className={`switch${t.enabled ? " on" : ""}`} role="switch" aria-checked={t.enabled} aria-label="Change tonight's price if nobody has booked" disabled={busy} onClick={() => save({ enabled: !t.enabled }, t.enabled ? "Tonight's price rule is off" : "Tonight's price rule is on")} />
          </div>
          <div className="auto-prices">
            <label className="field">
              Time
              <input className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </label>
            {listings.map((l) => (
              <label key={l.id} className="field">
                <span><span className="dot" style={{ color: l.color }} /> {l.short_name || l.name} (₹)</span>
                <input className="input" type="number" min={100} step={1} inputMode="numeric" placeholder="No change" value={prices[l.id] ?? ""} onChange={(e) => setPrices((p) => ({ ...p, [l.id]: e.target.value }))} />
              </label>
            ))}
          </div>
          {changed && <button className="btn small primary" disabled={busy} onClick={() => save({}, "Saved")}>Save</button>}
          {run && <p className={run.status === "failed" ? "error" : "footnote"}>{run.status === "failed" ? `Couldn't change tonight's price: ${run.detail}` : RESULT[run.status]}</p>}
          {error && <div className="error" role="alert">{error}</div>}
        </div>
      </div>
    </section>
  );
}
