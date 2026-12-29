import { useEffect, useMemo, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { NAV, type NavLeaf } from "../config/nav";
import { seesOnlyQualityChecks } from "../data/roles";
import { useActiveSite } from "../state/SiteContext";
import { DEMO_ROOT, IS_DEMO, YEAR } from "../config/appMode";
import { useMe } from "../state/AuthContext";
import { usePendingApprovals } from "../state/PendingApprovals";
import { Pill } from "./ui/Pill";
import type { UserView } from "../types/user";

interface Props {
  /** Mobile/tablet only — below `lg` the nav is an off-canvas drawer, closed by default. At `lg`
   * and up it's always visible (see the `lg:translate-x-0` below) and these props are unused. */
  open: boolean;
  onClose: () => void;
}

/** A `sitePath` leaf ("Reception", ...) resolves against whichever site is currently active
 * (see state/SiteContext.tsx's useActiveSite) — one leaf, two possible hrefs, switched from a
 * control on the page itself rather than by picking a different sidebar section. */
function resolveHref(item: NavLeaf, activeSite: string | undefined): string {
  return item.to ?? `/${activeSite}/${item.sitePath}`;
}

/** Mirrors react-router's default (non-`end`) NavLink matching, so "which section is the current
 * route in" agrees with which nav item actually lights up. */
function isItemActive(pathname: string, item: NavLeaf, activeSite: string | undefined): boolean {
  const to = resolveHref(item, activeSite);
  if (item.end) return pathname === to;
  return pathname === to || pathname.startsWith(`${to}/`);
}

/** NAV with each section's items filtered to what this user may see; sections left empty drop out. A site-scoped
 * leaf needs a warehouse to point at: with none in the master yet, it is left out rather than linking nowhere. */
function navFor(me: UserView, hasSite: boolean) {
  const qualityOnly = seesOnlyQualityChecks(me.role);
  const visible = (i: NavLeaf) => (!qualityOnly || i.qualityOnly) && (!i.roles || i.roles.includes(me.role)) && (!i.allow || i.allow(me)) && (!i.sitePath || hasSite);
  return NAV
    .map((section) => ({ ...section, items: section.items.filter(visible).map((i) => (i.labelFor ? { ...i, label: i.labelFor(me) } : i)) }))
    .filter((section) => section.items.length > 0);
}

function sectionForPath(nav: ReturnType<typeof navFor>, pathname: string, activeSite: string | undefined): string | undefined {
  return nav.find((section) => section.items.some((item) => isItemActive(pathname, item, activeSite)))?.label;
}

/** Capped so a long queue doesn't widen the sidebar. */
const countLabel = (n: number) => (n > 99 ? "99+" : String(n));

export function AppNav({ open, onClose }: Props) {
  const location = useLocation();
  const activeSite = useActiveSite();
  const me = useMe();
  const activeSlug = activeSite?.slug;
  const nav = useMemo(() => navFor(me, Boolean(activeSlug)), [me, activeSlug]);
  const { count: pendingApprovals } = usePendingApprovals();
  const counts: Record<NonNullable<NavLeaf["count"]>, number> = { pendingApprovals: pendingApprovals ?? 0 };
  const countOf = (item: NavLeaf) => (item.count ? counts[item.count] : 0);

  // Starts on whichever section holds the current route; a section with only one item has
  // nothing to hide, so it's never collapsible in the first place (see the render below).
  const [openSections, setOpenSections] = useState<Set<string>>(() => {
    const active = sectionForPath(nav, location.pathname, activeSlug);
    return new Set(active ? [active] : []);
  });

  // Following a link into a different section reveals it, without collapsing a section the user
  // opened by hand — this only ever adds to the set, a manual header click is the only way to
  // remove from it.
  useEffect(() => {
    const active = sectionForPath(nav, location.pathname, activeSlug);
    if (!active) return;
    setOpenSections((prev) => (prev.has(active) ? prev : new Set(prev).add(active)));
  }, [nav, location.pathname, activeSlug]);

  function toggleSection(label: string) {
    setOpenSections((prev) => {
      const next = new Set(prev);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });
  }

  return (
    <>
      {/* Backdrop - mobile/tablet only, and only while the drawer is open. */}
      {open && (
        <div
          className="fixed inset-0 bg-warmstone-900/40 z-40 lg:hidden"
          onClick={onClose}
          aria-hidden="true"
        />
      )}
      <aside
        className={`fixed left-0 top-0 h-screen w-72 bg-white border-r border-warmstone-200 flex flex-col z-50 select-none shadow-[1px_0_12px_rgba(28,25,23,0.03)] transition-transform duration-200 ${
          open ? "translate-x-0" : "-translate-x-full"
        } lg:translate-x-0`}
      >
      {/* Brand header */}
      <div className="p-6 border-b border-warmstone-100">
        <div className="flex items-center justify-between gap-3.5">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-brand-600 to-brand-800 flex items-center justify-center shadow-md shadow-brand-700/20 ring-4 ring-brand-100">
              <span className="material-symbols-outlined text-white text-[22px]">eco</span>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-[16px] tracking-tight text-warmstone-900">ANAGROCI</span>
              </div>
              <div className="text-[12px] font-medium text-warmstone-500">RCN Tracking{YEAR ? ` ${YEAR}` : ""}</div>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close navigation"
            className="lg:hidden -mr-1.5 p-1.5 rounded-lg text-warmstone-400 hover:bg-warmstone-100 hover:text-warmstone-700"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-4 py-5 space-y-6">
        {nav.map((section) => {
          const items = section.items;
          if (!items.length) return null;
          const collapsible = items.length > 1;
          const isOpen = !collapsible || openSections.has(section.label);
          // A collapsed section still says something is waiting inside it.
          const hiddenCount = isOpen ? 0 : items.reduce((n, i) => n + countOf(i), 0);
          return (
          <div className="space-y-1" key={section.label}>
            {collapsible ? (
              <button
                type="button"
                onClick={() => toggleSection(section.label)}
                className="w-full flex items-center justify-between px-3 py-1 hover:text-warmstone-600 transition-colors group"
                aria-expanded={isOpen}
              >
                <span className="block text-left text-[11px] font-bold text-warmstone-400 uppercase tracking-wider group-hover:text-warmstone-600">
                  {section.label}
                </span>
                <span className="flex items-center gap-1.5">
                  {hiddenCount > 0 && <Pill tone="term" label={countLabel(hiddenCount)} />}
                  <span
                    className={`material-symbols-outlined text-[16px] text-warmstone-400 transition-transform ${isOpen ? "rotate-0" : "-rotate-90"}`}
                  >
                    expand_more
                  </span>
                </span>
              </button>
            ) : (
              <div className="px-3 text-[11px] font-bold text-warmstone-400 uppercase tracking-wider">
                {section.label}
              </div>
            )}
            {isOpen && items.map((item) => (
              <NavLink
                key={item.label}
                to={resolveHref(item, activeSlug)}
                end={item.end}
                onClick={onClose}
                className={({ isActive }) =>
                  `flex items-center gap-3 px-3.5 py-2.5 rounded-xl transition-colors font-medium text-[13.5px] ${
                    isActive
                      ? "bg-warmstone-800 text-white shadow-sm font-semibold"
                      : "text-warmstone-600 hover:bg-warmstone-50 hover:text-warmstone-900"
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <span
                      className={`material-symbols-outlined text-[20px] ${isActive ? "fill text-brand-200" : "text-warmstone-400"}`}
                    >
                      {item.icon}
                    </span>
                    <span className="flex-1">{item.label}</span>
                    {item.badge && (
                      <span
                        className={`text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-md ${
                          isActive ? "bg-white/15 text-white" : "bg-ambernut-100 text-ambernut-700"
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                    {countOf(item) > 0 && <Pill tone="term" label={countLabel(countOf(item))} />}
                  </>
                )}
              </NavLink>
            ))}
          </div>
          );
        })}
      </nav>
      {!IS_DEMO && (
        <div className="border-t border-warmstone-100 px-4 py-3">
          {/* A new tab: whoever is teaching keeps their real work open. */}
          <a href={`${DEMO_ROOT}/`} target="_blank" rel="noreferrer" className="flex items-center gap-3 rounded-xl px-3.5 py-2 text-[13px] font-medium text-warmstone-600 transition-colors hover:bg-warmstone-50 hover:text-warmstone-900">
            <span aria-hidden="true" className="material-symbols-outlined text-[20px] text-warmstone-400">school</span>
            Demo mode
          </a>
        </div>
      )}
      </aside>
    </>
  );
}
