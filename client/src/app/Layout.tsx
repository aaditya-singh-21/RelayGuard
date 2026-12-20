import { Link, Outlet, useLocation } from "react-router-dom";
import {
  Menu,
  X,
  LayoutDashboard,
  Layers,
  BookOpen,
  FlaskConical,
  TriangleAlert,
} from "lucide-react";
import { Brand } from "@/components/shared";
import { useEffect, useState, type ReactNode } from "react";
const links = [
  ["/", "Overview", LayoutDashboard],
  ["/events", "Events", Layers],
  ["/events?status=FAILED", "Failed events", TriangleAlert],
  ["/ledger", "Credit ledger", BookOpen],
  ["/sandbox", "Payment sandbox", FlaskConical],
] as const;
export function Layout({ account }: { account: ReactNode }) {
  const location = useLocation();
  const [open, toggle] = useState(false);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);
  const failed =
    new URLSearchParams(location.search).get("status") === "FAILED";
  return (
    <div className="shell">
      <aside className={open ? "expanded" : ""}>
        <div className="spread">
          <Brand />
          <button
            className="menu btn"
            aria-expanded={open}
            onClick={() => toggle(!open)}
          >
            {open ? <X /> : <Menu />} Menu
          </button>
        </div>
        <nav>
          {links.map(([to, text, Icon]) => (
            <Link
              key={to}
              to={to}
              onClick={() => toggle(false)}
              aria-current={
                (
                  to.startsWith("/events")
                    ? location.pathname.startsWith("/events") &&
                      failed === to.includes("?")
                    : location.pathname === to
                )
                  ? "page"
                  : undefined
              }
            >
              <Icon size={17} />
              {text}
            </Link>
          ))}
        </nav>
        {account}
      </aside>
      <main>
        <Outlet />
      </main>
    </div>
  );
}
