import { CENTRAL_ONLY_ROLES, QUALITY_CHECK_VIEWERS, canAccessProduction, canReadProductionLogs, canSeeFactory, type Role } from "../data/roles";
import type { UserView } from "../types/user";

/** Everyone with an Approvals queue: procurement's reviewers, and the Production Incharge (state/PendingApprovals.tsx). */
export const APPROVERS: Role[] = ["admin", "warehouse_incharge", "production_incharge"];

export interface NavLeaf {
  label: string;
  /** Literal path — used for leaves that don't depend on which site is active. Exactly one of
   * `to`/`sitePath` should be set. */
  to?: string;
  /** A path segment resolved against whichever site is currently active (e.g. `"receipts"` becomes
   * `/<warehouse slug>/receipts`) — see `AppNav.tsx` and `state/SiteContext.tsx`'s `useActiveSite()`.
   * Lets one nav leaf serve every warehouse of the master. Left out while there is no warehouse yet. */
  sitePath?: string;
  /** Material Symbols Outlined icon name (e.g. "dashboard"). */
  icon: string;
  /** Match this route exactly, not by prefix — only the root "/" needs this. */
  end?: boolean;
  /** Short pill shown after the label, e.g. "Soon" for a page that's an intentional placeholder
   * (the Production section once used one) — so clicking into it isn't mistaken for a broken link. */
  badge?: string;
  /** A live number shown after the label (AppNav reads it); hidden while 0 or not yet loaded. */
  count?: "pendingApprovals";
  /** Who sees this item. Omitted = every signed-in role. The API is the real gate (see
   * backend/src/auth/policy.ts); this only keeps people from seeing links that would 403. */
  roles?: Role[];
  /** For a rule that needs more than the role (e.g. which warehouse the user is at). Checked as well as `roles`. */
  allow?: (me: UserView) => boolean;
}

export interface NavSection {
  label: string;
  items: NavLeaf[];
}

export const NAV: NavSection[] = [
  {
    label: "Overview",
    items: [{ label: "Dashboard", to: "/", icon: "dashboard", end: true, roles: ["admin", "warehouse_incharge"] }],
  },
  {
    // One section for both sites — which warehouse a `sitePath` leaf actually points at is
    // resolved per-render against the currently active site (see AppNav.tsx), switched from a
    // control on the page itself (components/SiteSwitcher.tsx). Dispatch to Central, Receiving from
    // Unit and Issue to Production used to be separate pages here; their data is now viewable from
    // Reception instead (a status column plus upload panels for each of those workbooks — see
    // ReceiptsListPage.tsx) so they no longer need their own sidebar entries. Delivery plans and
    // Transfers (Oct 2026) are the two new ones: planning before a truck arrives, and moving Lots on.
    //
    // Lots & Bins and Drying (/:site/stock, /drying) are deliberately not linked any more (Oct 2026): a
    // Lot's bin and drying are on its Reception detail page. The routes and pages still exist — to bring
    // one back, add its leaf here again. Transfers is linked again: see its entry below.
    label: "Warehouse",
    items: [
      { label: "Delivery plans", sitePath: "delivery-plans", icon: "event_upcoming", roles: ["admin", "warehouse_incharge"] },
      // Procurement's trucks: not the factory's roles, whom the API keeps off them (they carry prices).
      // The QFS Officer's work, every section's quality checks in one list (26 Nov 2026): first, since it is where they start.
      // The Warehouse Incharge sees it too, read-only (contract QUALITY_CHECK_VIEWERS).
      { label: "Quality checks", sitePath: "quality-checks", icon: "science", roles: [...QUALITY_CHECK_VIEWERS] },
      { label: "Reception", sitePath: "receipts", icon: "receipt_long", allow: (me) => !CENTRAL_ONLY_ROLES.includes(me.role) },
      // What happens inside the warehouse once Reception has put RCN in a Bin (22 Nov 2026): per Bin, since its Lots can't be
      // told apart — drying, the labour activities, then transfer / production. Between Reception and Transfers, the order it happens in.
      { label: "Warehouse activities", sitePath: "warehouse-activities", icon: "warehouse", roles: ["admin", "warehouse_incharge"] },
      // Back in the menu (Oct 2026): the DESTINATION warehouse records what arrived on a BKT, and its
      // Lots' own pages are at the other site, so there is nowhere else for it to do that.
      { label: "Transfers", sitePath: "transfers", icon: "local_shipping", roles: ["admin", "warehouse_incharge"] },
      // Who changed what on which truck (Nov 2026 field rules). The server keeps the narrow roles off it.
      { label: "Logs", sitePath: "logs", icon: "history", roles: ["admin", "warehouse_incharge"] },
    ],
  },
  {
    // Matches every page in this section's own kicker ("Jute Bag Management") — the old label
    // ("Bag Management") didn't say jute, and this section sits right below the RCN/cashew
    // stock pages, which is exactly where that ambiguity bit. Stays top-level (not site-scoped)
    // because ledger 4 genuinely spans both sites for a single row — see
    // WarehouseTransfersPage's own in-page SiteSwitcher instead.
    //
    // A single leaf now, not five: Warehouse Stock / Supplier Movement / Production Issue-Return
    // / Warehouse Transfers / Warehouse Activity Ledger used to be five separate sidebar entries
    // and pages, which read as unrelated sections even though they're all views over the same
    // four jute ledgers + one activity log. They're one page now (JuteBagManagementLayout, with a
    // tab bar) at the same leaf URLs, so one nav entry (`to: "/jute"`, not `end`) lights up for
    // all five — see AppNav.tsx's isItemActive prefix match.
    label: "Jute Bag Management",
    items: [{ label: "Jute Bag Management", to: "/jute", icon: "inventory_2", roles: ["admin", "warehouse_incharge"] }],
  },
  {
    // One leaf: a production run is warehouse bins sent to production together; every stage after it (Intake & Calibration,
    // Cooking, ...) is entered on the run's own page, one stage at a time. (The client's documents
    // call it a "batch"; the screens don't, to keep one plain name.) The older workbook-import pages (BTM/Bin/Lot under
    // pages/production/) still exist and still route; they are not linked here.
    label: "Production",
    items: [
      // The QFS Officer opens a run to do its loads' moisture checks (Phase 1, step 2). Factory (Central) users only:
      // a Unit warehouse's Incharge or QFS Officer has no production to see.
      { label: "Production runs", to: "/production/runs", icon: "precision_manufacturing", allow: (me) => canAccessProduction(me.role, me.warehouseType) },
      // The client's "3. RCN Stock Report" (4 Dec 2026): RCN in each production bin, worked out, nothing typed. The factory's team only.
      { label: "Production bin stock", to: "/production/bin-stock", icon: "inventory", allow: (me) => canAccessProduction(me.role, me.warehouseType) && canSeeFactory(me.role) },
      // Dust & voids, cooking waste water, black rejection (8 Dec 2026): side activities, not steps of a run. The factory's team only.
      { label: "Auxiliary activities", to: "/production/auxiliary", icon: "recycling", allow: (me) => canAccessProduction(me.role, me.warehouseType) && canSeeFactory(me.role) },
      // Who changed what in production (1 Dec 2026), as the warehouse's Logs: the Admin and the Production Incharge only.
      { label: "Logs", to: "/production/logs", icon: "history", allow: (me) => canAccessProduction(me.role, me.warehouseType) && canReadProductionLogs(me.role) },
    ],
  },
  {
    label: "Masters",
    items: [
      { label: "Suppliers", to: "/masters/suppliers", icon: "groups", roles: ["admin", "warehouse_incharge"] },
      { label: "Warehouses", to: "/masters/warehouses", icon: "domain", roles: ["admin", "warehouse_incharge"] },
      { label: "Bins", to: "/masters/bins", icon: "inventory", roles: ["admin", "warehouse_incharge"] },
      { label: "Origins", to: "/masters/origins", icon: "location_on", roles: ["admin", "warehouse_incharge"] },
    ],
  },
  {
    // Where the approval flow lives. Warehouse Incharge approves BM/QFS submissions and assigns
    // suppliers; a Branch Manager sees their own suppliers and can request new ones.
    label: "Approvals",
    items: [
      // Each step goes up to the role above it: the Production Incharge gets the factory's checks.
      { label: "Approvals", to: "/approvals", icon: "approval", count: "pendingApprovals", roles: APPROVERS },
      { label: "Supplier assignment", to: "/supplier-assignment", icon: "assignment_ind", roles: ["admin", "warehouse_incharge"] },
      { label: "My suppliers", to: "/my-suppliers", icon: "groups", roles: ["branch_manager"] },
      { label: "My submissions", to: "/my-submissions", icon: "outbox", roles: ["branch_manager", "qfs_officer"] },
    ],
  },
  {
    label: "Administration",
    items: [{ label: "Users", to: "/admin/users", icon: "manage_accounts", roles: ["admin"] }],
  },
];
