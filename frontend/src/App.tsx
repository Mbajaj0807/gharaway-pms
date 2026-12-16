import { useEffect, useRef, useState, type ReactNode } from "react";
import { useApi } from "./api";
import BlockListings from "./BlockListings";
import Analytics from "./pages/Analytics";
import Booking from "./pages/Booking";
import Calendar from "./pages/Calendar";
import Dashboard from "./pages/Dashboard";
import Reservations from "./pages/Reservations";
import Settings from "./pages/Settings";
import WebhookLog from "./pages/WebhookLog";
import { Icon } from "./ui";

/** Hash routes: #/, #/reservations, #/reservations/:id, #/calendar, #/analytics, #/settings, #/webhooks */
function useRoute(): string {
  const get = () => window.location.hash.replace(/^#/, "") || "/";
  const [route, setRoute] = useState(get);
  useEffect(() => {
    const on = () => {
      setRoute(get());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}

type Theme = "light" | "dark";

/** Light/dark, remembered in this browser; index.html applies it before first paint. */
function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => (document.documentElement.dataset.theme === "dark" ? "dark" : "light"));
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("theme", theme);
    } catch {
      // private mode: just don't remember
    }
  }, [theme]);
  return [theme, () => setTheme((t) => (t === "dark" ? "light" : "dark"))];
}

/** The phone menu: closes on Escape, a tap outside it, or any link in it. */
function useMenu() {
  const [open, setOpen] = useState(false);
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const down = (e: PointerEvent) => !bar.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", down);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("pointerdown", down);
    };
  }, [open]);
  return { open, setOpen, bar };
}

export default function App() {
  const route = useRoute();
  const [theme, toggleTheme] = useTheme();
  const menu = useMenu();
  const [path, query = ""] = route.split("?");
  const parts = path.split("/").filter(Boolean);
  const { data: listings } = useApi<Array<{ id: string; short_name: string; name: string; color: string }>>("/listings");
  const { data: status } = useApi("/status");

  let page;
  if (parts[0] === "reservations" && parts[1]) page = <Booking id={parts[1]} />;
  else if (parts[0] === "reservations") page = <Reservations key={query} query={new URLSearchParams(query)} />;
  else if (parts[0] === "calendar") page = <Calendar />;
  else if (parts[0] === "analytics") page = <Analytics />;
  else if (parts[0] === "settings") page = <Settings />;
  else if (parts[0] === "webhooks") page = <WebhookLog />;
  else page = <Dashboard />;

  const nav = (href: string, label: string, icon: ReactNode, active: boolean, count?: number) => (
    <a className={`nav${active ? " active" : ""}`} href={href} aria-current={active ? "page" : undefined}>
      {icon}
      {label}
      {count !== undefined && <span className="count num">{count}</span>}
    </a>
  );

  const live = status?.repull?.lastWebhook;
  return (
    <div className="app">
      <nav className="sidebar" aria-label="Main" ref={menu.bar}>
        <div className="brand">
          <button className="menu-btn" onClick={() => menu.setOpen(!menu.open)} aria-expanded={menu.open} aria-controls="main-menu" aria-label={menu.open ? "Close menu" : "Open menu"}>
            {menu.open ? Icon.close : Icon.menu}
          </button>
          <span className="brand-icon">{Icon.home}</span>
          Gharaway PMS
          <button
            className="theme-btn"
            onClick={toggleTheme}
            aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            title={theme === "dark" ? "Light theme" : "Dark theme"}
          >
            {theme === "dark" ? Icon.sun : Icon.moon}
          </button>
        </div>
        <BlockListings />
        <div id="main-menu" className={`menu${menu.open ? " open" : ""}`} onClick={(e) => (e.target as Element).closest("a") && menu.setOpen(false)}>
          {nav("#/", "Dashboard", Icon.grid, !parts[0])}
          {nav("#/reservations", "Reservations", Icon.cal, parts[0] === "reservations")}
          {nav("#/calendar", "Calendar & pricing", Icon.tag, parts[0] === "calendar")}
          {nav("#/analytics", "Analytics", Icon.chart, parts[0] === "analytics")}
          {nav("#/settings", "Settings", Icon.sliders, parts[0] === "settings")}

          <div className="side-label">Listings</div>
          {(listings ?? []).map((l) => (
            <a key={l.id} className="nav listing-link" href={`#/reservations?listing=${l.id}`} title={l.name}>
              <span className="dot" style={{ color: l.color }} />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{l.short_name || l.name}</span>
            </a>
          ))}

          <a className="side-foot" href="#/webhooks" title="Open the webhook log">
            <span className="dot" style={{ color: live ? "var(--ok)" : "var(--warn)" }} />
            {live ? "Repull · webhooks live" : "Repull · no webhooks yet"}
          </a>
        </div>
      </nav>
      <main className="main">{page}</main>
    </div>
  );
}
