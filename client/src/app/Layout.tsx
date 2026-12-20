import { NavLink, Outlet, useLocation } from "react-router-dom";
import {
  LayoutDashboard,
  Layers,
  BookOpen,
  FlaskConical,
  TriangleAlert,
} from "lucide-react";
import { Brand } from "@/components/shared";
import type { ReactNode } from "react";
const links = [
  ["/", "Overview", LayoutDashboard],
  ["/events", "Events", Layers],
  ["/events?status=FAILED", "Failed events", TriangleAlert],
  ["/ledger", "Credit ledger", BookOpen],
  ["/sandbox", "Payment sandbox", FlaskConical],
] as const;
export function Layout({ account }: { account: ReactNode }) {
  const location = useLocation();
  const failed =
    new URLSearchParams(location.search).get("status") === "FAILED";
  return (
    <div className="shell">
      <aside>
        <Brand />
        <nav>
          {links.map(([to, text, Icon]) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                isActive &&
                (!to.startsWith("/events") || failed === to.includes("?"))
                  ? "active"
                  : ""
              }
            >
              <Icon size={17} />
              {text}
            </NavLink>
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
