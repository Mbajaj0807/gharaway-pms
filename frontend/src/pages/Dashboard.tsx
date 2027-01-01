import { useState } from "react";
import { api, useApi, useReloadOnCalendarChange, type Json } from "../api";
import { dateRange, inr, longDate, pct, periodLabel, time12, weekdayDay } from "../format";
import { Delta, Icon, ListingName, Loading, MessageDots, Sparkline, useToast } from "../ui";

export default function Dashboard() {
  const { data, error, reload } = useApi("/dashboard");
  useReloadOnCalendarChange(reload);
  const toast = useToast();
  const [syncing, setSyncing] = useState(false);

  if (!data) return <Loading error={error} />;
  const m = data.thisMonth;
  const lm = data.lastMonth;
  const trend: Json[] = data.trend;
  const vs = `vs ${periodLabel(data.previousPeriod)}`;
  const hour = new Date().getHours();
  const greet = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  const syncNow = async () => {
    setSyncing(true);
    try {
      const r = await api("/sync/daily", { method: "POST" });
      toast(`Synced · ${r.reservations} bookings checked · 1 Repull call`);
      await reload();
    } catch (err) {
      toast(`Sync failed: ${(err as Error).message}`);
    } finally {
      setSyncing(false);
    }
  };

  const retry = async (id: number, what = "messages") => {
    try {
      const r = await api(`/${what}/${id}/retry`, { method: "POST" });
      toast(r.status !== "sent" ? `Still failing: ${r.error}` : "Message sent");
      await reload();
    } catch (err) {
      toast((err as Error).message);
    }
  };

  const kpis = [
    { label: "Net revenue", value: inr(m.netRevenue), delta: <Delta now={m.netRevenue} before={lm.netRevenue} label={vs} />, spark: trend.map((t) => t.netRevenue), hint: "after Airbnb fees + taxes" },
    { label: "Occupancy", value: pct(m.occupancy), delta: <Delta now={m.occupancy} before={lm.occupancy} points label={vs} />, spark: trend.map((t) => t.occupancy) },
    { label: "Avg nightly price", value: inr(m.avgNightlyPrice), delta: <Delta now={m.avgNightlyPrice} before={lm.avgNightlyPrice} label={vs} />, spark: trend.map((t) => t.avgNightlyPrice) },
    { label: "Avg payout / booking", value: inr(m.avgPayoutPerStay), delta: <Delta now={m.avgPayoutPerStay} before={lm.avgPayoutPerStay} label={vs} />, spark: trend.map((t) => t.avgPayoutPerStay) },
    {
      label: "Booked nights",
      value: (
        <>
          {m.bookedNights}
          <span className="num faint" style={{ fontSize: 13 }}>of {m.availableNights}</span>
        </>
      ),
      delta: <Delta now={m.bookedNights} before={lm.bookedNights} label={vs} />,
      spark: trend.map((t) => t.bookedNights),
    },
  ];

  return (
    <>
      <header className="page-head">
        <div>
          <div className="sub">{longDate(data.today)} · {periodLabel(data.period)} compared with {periodLabel(data.previousPeriod)}</div>
          <h1>{greet}</h1>
        </div>
        <div className="row">
          <button className="btn" onClick={syncNow} disabled={syncing}>
            {Icon.refresh} {syncing ? "Syncing…" : "Sync now"}
          </button>
          <a className="btn primary" href="#/reservations">Reservations</a>
        </div>
      </header>

      <section className="kpis" aria-label="This month">
        {kpis.map((k) => (
          <div key={k.label} className="card kpi">
            <div className="label">{k.label}</div>
            <div className="value num">{k.value}</div>
            {k.delta}
            <Sparkline values={k.spark} />
          </div>
        ))}
      </section>

      <div className="grid-2">
        <section className="card" aria-labelledby="att">
          <div className="card-head">
            <h2 id="att">Needs attention</h2>
            <span className="hint num">{data.attention.length ? `${data.attention.length} open` : "all clear"}</span>
          </div>
          {data.attention.length === 0 && <div className="empty">Nothing needs you right now. Door codes, failed messages and missing numbers show up here.</div>}
          {data.attention.map((a: Json, i: number) => (
            <div className="list-row" key={i}>
              <span className={`tl-icon ${a.type === "failed" || a.type === "host_alert" ? "bad" : "warn"}`}>{a.type === "door_code" || a.type === "not_tapped" ? Icon.key : Icon.alert}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 500 }}>
                  {a.guest} <span className="muted" style={{ fontWeight: 400 }}>· {a.listing}</span>
                </div>
                <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>{a.text}</div>
              </div>
              {a.type === "door_code" && <a className="btn small primary" href={`#/reservations/${a.reservationId}`}>Send door codes</a>}
              {a.type === "not_tapped" && <a className="btn small" href={`#/reservations/${a.reservationId}`}>Open booking</a>}
              {a.type === "calendar" && <a className="btn small" href="#/calendar">Open calendar</a>}
              {a.type === "no_phone" && <a className="btn small" href={`#/reservations/${a.reservationId}`}>Add number</a>}
              {a.type === "host_alert" && <button className="btn small" onClick={() => retry(a.messageId, "host-alerts")}>Retry</button>}
              {a.type === "failed" && (
                <button className="btn small" onClick={() => retry(a.messageId)}>Retry</button>
              )}
            </div>
          ))}
        </section>

        <section className="card" aria-labelledby="moves">
          <div className="card-head">
            <h2 id="moves">Arrivals & departures</h2>
            <span className="hint">today and tomorrow</span>
          </div>
          {data.movements.length === 0 && <div className="empty">No arrivals or departures today or tomorrow.</div>}
          {data.movements.map((r: Json, i: number) => (
            <a className="list-row" key={i} href={`#/reservations/${r.id}`} style={{ color: "inherit" }}>
              <span className={`tl-icon ${r.kind === "arrival" ? "ok" : ""}`}>{r.kind === "arrival" ? Icon.arrowIn : Icon.arrowOut}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 500 }}>{r.guest_name}</div>
                <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                  {r.kind === "arrival" ? "Arrives" : "Leaves"} {r.day} {r.time ? `· ${time12(r.time)}` : ""} · <ListingName listing={r.listing} />
                </div>
              </div>
              <MessageDots messages={r.messages} />
            </a>
          ))}
        </section>
      </div>

      <section className="card" aria-labelledby="wk">
        <div className="card-head">
          <h2 id="wk">Next 7 nights</h2>
          <span className="hint">
            <span className="dot" style={{ color: "var(--warn)" }} /> door codes not sent yet
          </span>
        </div>
        <div className="week">
          <span />
          {data.days.map((d: string) => (
            <span key={d} className={`day num${d === data.today ? " today" : ""}`}>{weekdayDay(d)}</span>
          ))}
          {data.grid.map((row: Json, ri: number) => {
            const gr = ri + 2;
            const col = (d: string) => data.days.indexOf(d) + 2;
            return [
              <span key={`e${row.listing.id}`} className="week-track" style={{ gridColumn: "2 / 9", gridRow: gr }} aria-hidden="true" />,
              <span key={`n${row.listing.id}`} className="lname" style={{ gridColumn: 1, gridRow: gr }} title={row.listing.name}>
                <span className="dot" style={{ color: row.listing.color }} />
                {row.listing.short_name}
              </span>,
              ...row.stays.map((s: Json) => {
                const end = data.days.indexOf(s.to);
                return (
                  <a
                    key={s.id}
                    href={`#/reservations/${s.id}`}
                    className={`bar ${s.needsCode ? "code" : "stay"}`}
                    style={{ gridColumn: `${col(s.from)} / ${end === -1 ? 9 : end + 2}`, gridRow: gr }}
                    title={`${s.guest} · ${dateRange(s.from, s.to)}`}
                  >
                    {s.guest?.split(" ")[0]} · {s.nights}n
                  </a>
                );
              }),
              ...row.blocked.map((d: string) => (
                <span key={`b${row.listing.id}${d}`} className="bar blocked" style={{ gridColumn: `${col(d)} / ${col(d) + 1}`, gridRow: gr }}>
                  Blocked
                </span>
              )),
            ];
          })}
        </div>
      </section>
    </>
  );
}
