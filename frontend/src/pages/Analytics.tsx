import { useState } from "react";
import { useApi, type Json } from "../api";
import { inr, inrShort, monthShort, pct, periodLabel } from "../format";
import { Loading } from "../ui";

function Ring({ value, color }: { value: number; color: string }) {
  const C = 2 * Math.PI * 22;
  return (
    <svg width="48" height="48" viewBox="0 0 52 52" aria-hidden="true">
      <circle cx="26" cy="26" r="22" fill="none" style={{ stroke: "var(--track)" }} strokeWidth="5" />
      <circle cx="26" cy="26" r="22" fill="none" style={{ stroke: color }} strokeWidth="5" strokeLinecap="round" strokeDasharray={`${(C * value).toFixed(1)} ${C.toFixed(1)}`} transform="rotate(-90 26 26)" />
    </svg>
  );
}

function change(now: number, before: number, points = false) {
  if (!before) return <span className="faint">no data for the same dates last year</span>;
  const d = points ? Math.round((now - before) * 100) : Math.round(((now - before) / before) * 100);
  return <span className={d >= 0 ? "up" : "down"}>{d >= 0 ? "↑" : "↓"} {Math.abs(d)}{points ? " pts" : "%"}</span>;
}

export default function Analytics() {
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [listing, setListing] = useState("");
  const { data, error } = useApi(`/analytics?year=${year}${listing ? `&listing=${listing}` : ""}`);
  const { data: listings } = useApi<Json[]>("/listings");
  const [hover, setHover] = useState<number | null>(null);

  if (!data) return <Loading error={error} />;
  const t = data.total;
  const p = data.previous;
  const yearOf = (d: string) => d.slice(0, 4);
  const span = (q: { from: string; to: string }) => `${periodLabel(q)} ${yearOf(q.from)}`;
  const months: Json[] = data.months;
  const max = Math.max(...months.map((m) => m.netRevenue + m.deductions), 1);
  const nice = (() => {
    const steps = [1e3, 2e3, 5e3, 1e4, 2e4, 5e4, 1e5, 2e5, 5e5, 1e6];
    const step = steps.find((s) => s * 4 >= max) ?? 1e6;
    return step * 4;
  })();
  const best = months.reduce((a, b) => (b.netRevenue > a.netRevenue ? b : a), months[0]);
  const active = months.filter((m) => m.netRevenue > 0);
  const low = active.reduce((a, b) => (b.netRevenue < a.netRevenue ? b : a), active[0] ?? months[0]);

  const kpis = [
    ["Net revenue", inrShort(t.netRevenue), change(t.netRevenue, p.netRevenue)],
    ["Airbnb fee + GST", inrShort(t.deductions), <span className="faint">{t.grossRevenue ? ((t.deductions / t.grossRevenue) * 100).toFixed(1) : 0}% of what guests paid</span>],
    ["Occupancy", pct(t.occupancy), change(t.occupancy, p.occupancy, true)],
    ["Avg nightly price", inr(t.avgNightlyPrice), change(t.avgNightlyPrice, p.avgNightlyPrice)],
    ["Avg payout / booking", inr(t.avgPayoutPerStay), <span className="faint">{t.stays} stays</span>],
    ["RevPAR", inr(t.revpar), change(t.revpar, p.revpar)],
  ] as const;

  return (
    <>
      <header className="page-head">
        <div>
          <div className="sub">{span(data.period)} compared with {span(data.previousPeriod)} · INR · net = what guests paid − Airbnb fee − GST</div>
          <h1>Analytics</h1>
        </div>
        <div className="row">
          <select className="select" value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Year">
            {[thisYear + 1, thisYear, thisYear - 1].map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
          <select className="select" value={listing} onChange={(e) => setListing(e.target.value)} aria-label="Listing">
            <option value="">All listings</option>
            {(listings ?? []).map((l) => (
              <option key={l.id} value={l.id}>{l.short_name || l.name}</option>
            ))}
          </select>
        </div>
      </header>

      <section className="card kpi-strip" aria-label="Year figures">
        {kpis.map(([label, value, sub]) => (
          <div key={label}>
            <div style={{ fontSize: 12.5, color: "var(--muted)" }}>{label}</div>
            <div className="num" style={{ fontSize: 24, fontWeight: 500, marginTop: 8 }}>{value}</div>
            <div className="num" style={{ fontSize: 12, marginTop: 4 }}>{sub}</div>
          </div>
        ))}
      </section>

      <div className="grid-2">
        <section className="card card-pad" aria-labelledby="rev">
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 12, alignItems: "baseline" }}>
            <div>
              <h2 id="rev">Net revenue by month</h2>
              <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>
                {best.netRevenue > 0 ? (
                  <>
                    Best: <span className="num" style={{ color: "var(--text)" }}>{monthShort(best.month)} {inrShort(best.netRevenue)}</span>
                    {low && low !== best && <> · lowest: <span className="num" style={{ color: "var(--text)" }}>{monthShort(low.month)} {inrShort(low.netRevenue)}</span></>}
                  </>
                ) : (
                  "No bookings in this year yet"
                )}
              </div>
            </div>
            <div className="row" style={{ fontSize: 12, color: "var(--text-2)", gap: 16 }}>
              <span className="row" style={{ gap: 6 }}><span style={{ width: 10, height: 10, borderRadius: 3, background: "var(--accent)" }} />Net revenue</span>
              <span className="row" style={{ gap: 6 }}><span style={{ width: 10, height: 10, borderRadius: 3, background: "var(--track)" }} />Airbnb fee + GST</span>
            </div>
          </div>
          <div style={{ display: "flex", gap: 10, marginTop: 22 }}>
            <div className="num" style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", height: 220, fontSize: 11, color: "var(--faint)", textAlign: "right", width: 40 }}>
              {[4, 3, 2, 1, 0].map((i) => <span key={i}>{inrShort((nice / 4) * i)}</span>)}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div
                role="img"
                aria-label="Monthly net revenue with Airbnb fee and GST stacked on top"
                style={{ display: "flex", alignItems: "flex-end", gap: 10, height: 220, borderBottom: "1px solid var(--grid-strong)", background: "repeating-linear-gradient(to bottom, transparent 0, transparent 54px, var(--grid) 54px, var(--grid) 55px)", position: "relative" }}
              >
                {months.map((m, i) => (
                  <div key={m.month} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "flex-end", alignItems: "center", height: "100%", position: "relative" }}>
                    {hover === i && (
                      <div className="num" style={{ position: "absolute", bottom: `${((m.netRevenue + m.deductions) / nice) * 100 + 4}%`, background: "var(--raised)", border: "1px solid var(--border-strong)", borderRadius: 8, padding: "6px 8px", fontSize: 11.5, whiteSpace: "nowrap", zIndex: 2 }}>
                        {inr(m.netRevenue)} net · {pct(m.occupancy)}
                      </div>
                    )}
                    <div style={{ width: "56%", height: `${(m.deductions / nice) * 100}%`, background: "var(--track)", borderRadius: "6px 6px 0 0" }} />
                    <div style={{ width: "56%", height: `${(m.netRevenue / nice) * 100}%`, background: hover === i ? "var(--accent-strong)" : "var(--accent)", borderRadius: m.deductions ? 0 : "6px 6px 0 0", boxShadow: "2px 0 6px rgba(230,30,77,0.18)" }} />
                  </div>
                ))}
              </div>
              <div style={{ display: "flex", gap: 10, marginTop: 8 }}>
                {months.map((m) => (
                  <div key={m.month} className="num" style={{ flex: 1, textAlign: "center", fontSize: 11, color: "var(--muted-2)" }}>{monthShort(m.month)[0]}</div>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section className="card card-pad" aria-labelledby="occ" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <h2 id="occ">Nights by listing</h2>
          <div className="muted" style={{ fontSize: 12.5, marginTop: -8 }}>Share of the place's {t.availableNights} available nights · {pct(t.occupancy)} booked in total</div>
          {data.byListing.map((l: Json) => (
            <div key={l.id} style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <Ring value={l.occupancy} color={l.color} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{l.short_name || l.name}</div>
                <div className="muted num" style={{ fontSize: 12, marginTop: 2 }}>{l.bookedNights} nights</div>
              </div>
              <div className="num" style={{ fontSize: 17 }}>{pct(l.occupancy)}</div>
            </div>
          ))}
          <div style={{ marginTop: "auto", borderTop: "1px solid var(--divider)", paddingTop: 14, display: "flex", justifyContent: "space-between", fontSize: 12.5 }}>
            <span className="muted">On the books · next 30 days</span>
            <span className="num">{inrShort(data.onTheBooks.netRevenue)} · {pct(data.onTheBooks.occupancy)}</span>
          </div>
        </section>
      </div>

      <section className="card" aria-labelledby="bl">
        <div className="card-head"><h2 id="bl">By listing · {span(data.period)}</h2></div>
        <div className="table-wrap">
          <table className="t">
            <thead>
              <tr>
                <th>Listing</th><th className="r">Net revenue</th><th className="r">Airbnb fee + GST</th><th className="r">Nights</th>
                <th className="r">Share of nights</th><th className="r">Avg price</th><th className="r">Avg payout</th><th className="r">Stays</th><th className="r">Avg nights</th>
              </tr>
            </thead>
            <tbody>
              {data.byListing.map((l: Json) => (
                <tr key={l.id} onClick={() => setListing(String(l.id))}>
                  <td><span className="row" style={{ gap: 10, flexWrap: "nowrap" }}><span className="dot" style={{ color: l.color }} />{l.short_name || l.name}</span></td>
                  <td className="r num">{inr(l.netRevenue)}</td>
                  <td className="r num muted">{inr(l.deductions)}</td>
                  <td className="r num">{l.bookedNights}</td>
                  <td className="r num">{pct(l.occupancy)}</td>
                  <td className="r num">{inr(l.avgNightlyPrice)}</td>
                  <td className="r num">{inr(l.avgPayoutPerStay)}</td>
                  <td className="r num">{l.stays}</td>
                  <td className="r num">{l.avgLengthOfStay}</td>
                </tr>
              ))}
            </tbody>
            {!listing && (
              <tfoot>
                <tr>
                  <td>Whole place</td>
                  <td className="r num">{inr(t.netRevenue)}</td>
                  <td className="r num muted">{inr(t.deductions)}</td>
                  <td className="r num">{t.bookedNights} of {t.availableNights}</td>
                  <td className="r num">{pct(t.occupancy)} occupied</td>
                  <td className="r num">{inr(t.avgNightlyPrice)}</td>
                  <td className="r num">{inr(t.avgPayoutPerStay)}</td>
                  <td className="r num">{t.stays}</td>
                  <td className="r num">{t.avgLengthOfStay}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>
      <div className="footnote">
        Net revenue = what guests paid − Airbnb fee − GST, split across the nights of each stay · All 3 listings are one place, so occupancy = nights booked on any listing ÷ (nights − nights the whole place was blocked), counted from your first booking; a listing's share = its nights ÷ those available nights ·
        Avg price = room price after discounts ÷ booked nights · Avg payout = net revenue ÷ stays checking in that period · RevPAR = net revenue ÷ available nights · Cancelled bookings are left out.
      </div>
    </>
  );
}
