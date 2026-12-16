import { useState } from "react";
import { useApi, type Json } from "../api";
import { dateRange, inr } from "../format";
import { ListingName, Loading, MessageDots, StatusChip } from "../ui";

const TABS = [
  ["upcoming", "Upcoming"],
  ["staying", "Staying now"],
  ["past", "Past"],
  ["cancelled", "Cancelled"],
  ["all", "All"],
] as const;

const todayLocal = () => new Date().toLocaleDateString("en-CA");

export default function Reservations({ query }: { query: URLSearchParams }) {
  const [tab, setTab] = useState<string>(query.get("tab") ?? "upcoming");
  const [listing, setListing] = useState<string>(query.get("listing") ?? "");
  const [q, setQ] = useState("");
  const params = new URLSearchParams({ tab, ...(listing ? { listing } : {}), ...(q ? { q } : {}) });
  const { data, error } = useApi(`/reservations?${params}`);
  const { data: listings } = useApi<Json[]>("/listings");

  return (
    <>
      <header className="page-head">
        <div>
          <div className="sub">Kept up to date by Repull webhooks · daily check at 03:00</div>
          <h1>Reservations</h1>
        </div>
        <div className="row">
          <input className="input" placeholder="Search guest or code" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" style={{ width: 220 }} />
          <select className="select" value={listing} onChange={(e) => setListing(e.target.value)} aria-label="Listing">
            <option value="">All listings</option>
            {(listings ?? []).map((l) => (
              <option key={l.id} value={l.id}>
                {l.short_name || l.name}
              </option>
            ))}
          </select>
        </div>
      </header>

      <div className="tabs" role="tablist">
        {TABS.map(([key, label]) => (
          <button key={key} role="tab" aria-selected={tab === key} className={`tab${tab === key ? " active" : ""}`} onClick={() => setTab(key)}>
            {label} <span className="num">{data?.counts?.[key] ?? ""}</span>
          </button>
        ))}
      </div>

      {!data ? (
        <Loading error={error} />
      ) : (
        <section className="card">
          <div className="table-wrap">
            <table className="t">
              <thead>
                <tr>
                  <th>Guest</th>
                  <th>Listing</th>
                  <th>Dates</th>
                  <th className="r">Nights</th>
                  <th className="r">Guests</th>
                  <th className="r">Net revenue</th>
                  <th>WhatsApp</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {data.data.length === 0 && (
                  <tr>
                    <td colSpan={8} className="empty">No bookings here.</td>
                  </tr>
                )}
                {data.data.map((r: Json) => (
                  <tr key={r.id} onClick={() => (window.location.hash = `#/reservations/${r.id}`)}>
                    <td>
                      <a href={`#/reservations/${r.id}`} style={{ color: "var(--text)", fontWeight: 500 }} onClick={(e) => e.stopPropagation()}>
                        {r.guest_name ?? "Guest"}
                      </a>
                      <div className="num faint" style={{ fontSize: 11.5, marginTop: 2 }}>{r.confirmation_code}</div>
                    </td>
                    <td className="muted">
                      <ListingName listing={r.listing} />
                    </td>
                    <td className="num">{dateRange(r.check_in, r.check_out)}</td>
                    <td className="r num">{r.nights}</td>
                    <td className="r num">{r.guests ?? "—"}</td>
                    <td className="r num">{r.status === "cancelled" && !r.net_revenue ? "—" : inr(r.net_revenue)}</td>
                    <td>
                      <MessageDots messages={r.messages} />
                      {!r.phone && r.status === "confirmed" && r.check_out > todayLocal() && <span className="faint" style={{ fontSize: 12, marginLeft: 8 }}>no number</span>}
                    </td>
                    <td>
                      <StatusChip status={r.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <div className="footnote">WhatsApp dots: booking confirmation · check-in door codes · Wi-Fi · checkout reminder. Green sent, amber waiting, red failed, grey not yet.</div>
    </>
  );
}
