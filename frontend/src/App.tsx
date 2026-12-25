import { Suspense, useEffect, useState } from "react";
import { BrowserRouter, Routes, Route, Navigate, useLocation, useParams } from "react-router-dom";
import { AuthProvider, useAuth, homePathFor } from "./state/AuthContext";
import { formatDateTime } from "@anagroci/contract/domain/dateFormat";
import { Button } from "./components/ui/Button";
import { RequireRole } from "./components/RequireRole";
import { LoginPage } from "./pages/LoginPage";
import { UsersPage } from "./pages/admin/UsersPage";
import { ApprovalsPage } from "./pages/warehouse/ApprovalsPage";
import { BatchEntryPage } from "./pages/warehouse/BatchEntryPage";
import { LogsPage } from "./pages/warehouse/LogsPage";
import { SupplierAssignmentPage } from "./pages/masters/SupplierAssignmentPage";
import { MySuppliersPage } from "./pages/MySuppliersPage";
import { MySubmissionsPage } from "./pages/MySubmissionsPage";
import { canReadDashboard, canReadWarehouseFeeds, QUALITY_CHECK_VIEWERS, canOpenProductionPages, canReadProductionLogs, canSeeFactory, type Role } from "./data/roles";
import { Layout } from "./components/Layout";
import { TrackingProvider, useTracking } from "./state/TrackingContext";
import { PendingApprovalsProvider } from "./state/PendingApprovals";
import { APP_ROOT } from "./config/appMode";
import { LiveUpdatesProvider } from "./state/LiveUpdates";
import { APPROVERS } from "./config/nav";
import { SiteLayout } from "./state/SiteContext";
import { OneWarehouseOnly } from "./components/OneWarehouseOnly";
import { ProductionFactoryLayout } from "./state/productionFactory";

import { DashboardPage } from "./pages/DashboardPage";
import { ProductionRunsPage } from "./pages/production/ProductionRunsPage";
import { NewProductionRunPage } from "./pages/production/NewProductionRunPage";
import { ProductionRunPage } from "./pages/production/ProductionRunPage";
import { RcnReceiptPage } from "./pages/production/RcnReceiptPage";
import { ProductionLogsPage } from "./pages/production/ProductionLogsPage";
import { BtmListPage } from "./pages/production/BtmListPage";
import { BtmDetailPage } from "./pages/production/BtmDetailPage";
import { ProductionBinsListPage } from "./pages/production/ProductionBinsListPage";
import { BinStockPage } from "./pages/production/BinStockPage";
import { ByProductsPage } from "./pages/production/ByProductsPage";
import { ProductionBinDetailPage } from "./pages/production/ProductionBinDetailPage";
import { TraceabilityPage } from "./pages/production/TraceabilityPage";
import { LotTracePage } from "./pages/production/LotTracePage";
import { LotsListPage } from "./pages/production/LotsListPage";
import { LotDetailPage } from "./pages/production/LotDetailPage";
import { StandaloneTablePage } from "./pages/production/StandaloneTablePage";

import { ReceiptsListPage } from "./pages/warehouse/ReceiptsListPage";
import { ReceiptDetailPage } from "./pages/warehouse/ReceiptDetailPage";
import { StockPage } from "./pages/warehouse/StockPage";
import { DryingJobsPage } from "./pages/warehouse/DryingJobsPage";
import { DispatchesPage } from "./pages/warehouse/DispatchesPage";
import { DeliveryPlansPage } from "./pages/warehouse/DeliveryPlansPage";
import { DeliveryPlanDetailPage } from "./pages/warehouse/DeliveryPlanDetailPage";
import { WarehouseActivitiesPage } from "./pages/warehouse/WarehouseActivitiesPage";
import { WarehouseActivityDetailPage } from "./pages/warehouse/WarehouseActivityDetailPage";
import { TransfersPage } from "./pages/warehouse/TransfersPage";
import { QualityOnlyGuard } from "./components/QualityOnlyGuard";
import { TransferSummaryPage } from "./pages/warehouse/TransferSummaryPage";
import { TransferDetailPage } from "./pages/warehouse/TransferDetailPage";
import { FromUnitReceptionPage } from "./pages/warehouse/FromUnitReceptionPage";
import { IssuedToProductionPage } from "./pages/warehouse/IssuedToProductionPage";
import { IntakeWizardPage } from "./pages/warehouse/intake/IntakeWizardPage";
import { LegacyListRedirect, LegacyReceiptDetailRedirect, LegacyIntakeRedirect } from "./pages/LegacyRedirects";

import { JuteBagManagementLayout } from "./pages/jute/JuteBagManagementLayout";
import { WarehouseStockPage } from "./pages/jute/WarehouseStockPage";
import { SupplierMovementPage } from "./pages/jute/SupplierMovementPage";
import { VendorReceivingPage } from "./pages/jute/VendorReceivingPage";
import { EmptyBagReceivingPage } from "./pages/jute/EmptyBagReceivingPage";
import { ProductionIssuePage } from "./pages/jute/ProductionIssuePage";
import { WarehouseTransfersPage } from "./pages/jute/WarehouseTransfersPage";
import { WarehouseActivityLedgerPage } from "./pages/jute/WarehouseActivityLedgerPage";

import { SuppliersPage } from "./pages/masters/SuppliersPage";
import { SupplierDetailPage } from "./pages/masters/SupplierDetailPage";
import { WarehousesPage } from "./pages/masters/WarehousesPage";
import { BinsPage } from "./pages/masters/BinsPage";
import { BinDetailPage } from "./pages/masters/BinDetailPage";
import { OriginsPage } from "./pages/masters/OriginsPage";
import { QualityChecksPage } from "./pages/warehouse/QualityChecksPage";

/** Everything only the people who enter the warehouse's records reach; the API refuses it for the rest too. */
const REVIEWERS: Role[] = ["admin", "warehouse_incharge"];

/** /production/batches/:code from before production runs were renamed. */
function OldBatchLink() {
  const { code = "" } = useParams();
  return <Navigate to={`/production/runs/${encodeURIComponent(code)}`} replace />;
}

/** Dashboard for the roles that read it (contract canReadDashboard); everyone else lands on their own page. */
function HomeRoute() {
  const { me } = useAuth();
  if (!me) return null;
  return canReadDashboard(me.role) ? <DashboardPage /> : <Navigate to={homePathFor(me)} replace />;
}

/** Hands what others change to the trucks on screen. */
function Live({ children }: { children: React.ReactNode }) {
  const { reloadTrucks } = useTracking();
  return <LiveUpdatesProvider onTrucks={reloadTrucks}>{children}</LiveUpdatesProvider>;
}

/** Says the page still shows the last visit's data: once the wait is long enough to notice, or at once when the server can't be reached. */
function StaleNotice({ savedAt }: { savedAt: string }) {
  const { loading, error, refresh } = useTracking();
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), 700); return () => clearTimeout(t); }, []);
  const failed = !loading && error;
  if (!slow && !failed) return null;
  return (
    <div role="status" className="fixed inset-x-4 bottom-4 z-40 mx-auto flex w-fit items-center lg:left-76 gap-3 rounded-xl border border-ambernut-200 bg-ambernut-50 px-4 py-2.5 text-[13px] text-ambernut-900 shadow-xl">
      <span aria-hidden="true" className={`material-symbols-outlined text-[18px] ${failed ? "" : "animate-spin"}`}>{failed ? "cloud_off" : "progress_activity"}</span>
      <span>{failed ? `${error} This is what you saw on ${formatDateTime(savedAt)}; it can't be changed until the server answers.` : `Updating… This is from ${formatDateTime(savedAt)}.`}</span>
      {failed && <span className="shrink-0"><Button variant="secondary" onClick={() => void refresh()}>Try again</Button></span>}
    </div>
  );
}

function PageLoading() {
  return (
    <div className="p-10 space-y-4 animate-pulse" role="status" aria-label="Loading">
      <div className="h-8 w-64 bg-warmstone-200 rounded-lg" />
      <div className="h-4 w-96 max-w-full bg-warmstone-100 rounded-lg" />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pt-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-24 bg-warmstone-100 rounded-2xl" />
        ))}
      </div>
    </div>
  );
}

/** Holds a page only for what it needs, so none flashes an empty dataset: every address needs the masters (the warehouse
 * sections are built from them), and a page that reads the trucks or the jute ledgers waits for those by itself — it
 * suspends (state/TrackingContext.tsx) and the Suspense here shows the loading page. The rest open at once.
 * /production/* waits for nothing here: those pages fetch their own data (useBtmIntakes, useProductionBins, ...), so a
 * slow or erroring procurement load has no reason to block them. */
function LoadGate({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation();
  const { error, mastersReady, firstLoadFailed, stale, freshStart } = useTracking();
  const page = <Suspense fallback={<PageLoading />}>{children}</Suspense>;
  if (pathname.startsWith("/production")) return page;
  if (firstLoadFailed) {
    return (
      <div className="p-10 max-w-md">
        <div className="w-11 h-11 rounded-2xl bg-danger-100 text-danger-700 flex items-center justify-center mb-4">
          <span className="material-symbols-outlined">cloud_off</span>
        </div>
        <h2 className="text-[17px] font-bold text-warmstone-900 mb-1.5">Can't reach the server</h2>
        <p className="text-sm text-warmstone-500 leading-relaxed">{error}</p>
      </div>
    );
  }
  if (!mastersReady) return <PageLoading />;
  // The last visit's data can be read but not worked on until the server's is in (`inert`): nobody saves over a newer value
  // they were never shown.
  return (
    <>
      <div key={freshStart} className="contents" inert={stale !== null}>{page}</div>
      {stale && <StaleNotice savedAt={stale} />}
    </>
  );
}

function AppRoutes() {
  return (
        <QualityOnlyGuard>
          <Routes>
            <Route path="/" element={<HomeRoute />} />

            {/* One /:site/* tree for every warehouse of the master (see state/SiteContext.tsx) -
                "/bouake/receipts" and "/yakro-factory/receipts" render the exact same components,
                scoped by useSite(), not duplicated route trees. SiteLayout 404s on an unrecognized :site rather
                than silently rendering garbage. */}
            <Route path="/:site" element={<SiteLayout />}>
              <Route path="receipts" element={<ReceiptsListPage />} />
              {/* NOT forked per site - one receipt record, one page; a receipt detail page can
                  legitimately show cross-site linked records by design (see ReceiptDetailPage's own
                  header comment and receiptLinks.ts, whose /links route deliberately never accepts
                  ?warehouse=). Only the breadcrumb reads useSite(). */}
              <Route path="receipts/:id" element={<OneWarehouseOnly><ReceiptDetailPage /></OneWarehouseOnly>} />
              {/* The QFS Officer's list of every quality check at their warehouse, by section (26 Nov 2026); the Incharge reads it too. */}
              <Route element={<RequireRole roles={[...QUALITY_CHECK_VIEWERS]} />}>
                <Route path="quality-checks" element={<QualityChecksPage />} />
              </Route>
              {/* Read by the Branch Manager and Price Approval too (24 Dec 2026); each page offers only what its reader may do. */}
              <Route element={<RequireRole allow={(me) => canReadWarehouseFeeds(me.role)} />}>
                {/* Reception at a Central warehouse: trucks from the Unit warehouse (24 Nov 2026). Static, so it wins over receipts/:id. */}
                <Route path="receipts/from-unit" element={<FromUnitReceptionPage />} />
                <Route path="delivery-plans" element={<DeliveryPlansPage />} />
                <Route path="delivery-plans/:id" element={<OneWarehouseOnly><DeliveryPlanDetailPage /></OneWarehouseOnly>} />
              </Route>
              <Route element={<RequireRole roles={REVIEWERS} />}>
                {/* Static, so it wins over the open `receipts/:id` above - "batch" is never an id. */}
                <Route path="receipts/batch" element={<OneWarehouseOnly><BatchEntryPage /></OneWarehouseOnly>} />
                <Route path="receipts/new/:id/:stageId" element={<OneWarehouseOnly><IntakeWizardPage /></OneWarehouseOnly>} />
                <Route path="stock" element={<OneWarehouseOnly><StockPage /></OneWarehouseOnly>} />
                <Route path="drying" element={<OneWarehouseOnly><DryingJobsPage /></OneWarehouseOnly>} />
                <Route path="warehouse-activities" element={<WarehouseActivitiesPage />} />
                <Route path="warehouse-activities/:binCode" element={<OneWarehouseOnly><WarehouseActivityDetailPage /></OneWarehouseOnly>} />
                <Route path="warehouse-activities/:binCode/activities" element={<OneWarehouseOnly><WarehouseActivityDetailPage tab="activities" /></OneWarehouseOnly>} />
                <Route path="transfers" element={<TransfersPage />} />
                <Route path="transfers/summary" element={<TransferSummaryPage />} />
                <Route path="transfers/:id" element={<OneWarehouseOnly><TransferDetailPage /></OneWarehouseOnly>} />
                <Route path="logs" element={<LogsPage />} />
              {/* Not in nav.ts (see its own comment) - reached from Reception's Downstream chips
                  and a receipt's "Linked records" card, same as the legacy /procurement/* URLs
                  below are reachable without a sidebar entry. */}
                <Route path="dispatches" element={<OneWarehouseOnly><DispatchesPage /></OneWarehouseOnly>} />
              </Route>
            </Route>

            {/* Where the dashboard's figures link to (see DashboardPage), so for everyone who reads it. */}
            <Route element={<RequireRole allow={(me) => canReadDashboard(me.role)} />}>
              <Route path="/procurement/receipts" element={<LegacyListRedirect leaf="receipts" />} />
              <Route path="/procurement/receipts/:id" element={<LegacyReceiptDetailRedirect />} />
            </Route>

            <Route element={<RequireRole roles={REVIEWERS} />}>
              {/* No site dimension on this table at all (see IssuedToProductionPage's own header
                  comment) - deliberately outside the /:site/* tree, unlike dispatches above. */}
              <Route path="/issued-to-production" element={<IssuedToProductionPage />} />

              {/* Legacy /procurement/* URLs - see pages/LegacyRedirects.tsx for exactly how each one
                  resolves a site to redirect into. No "Receiving"/"Warehouse Receiving" legacy route
                  existed pre-split (that page didn't exist yet), so there's nothing to redirect for
                  it. */}
              <Route path="/procurement/receipts/new/:id/:stageId" element={<LegacyIntakeRedirect />} />
              <Route path="/procurement/stock" element={<LegacyListRedirect leaf="stock" />} />
              <Route path="/procurement/drying" element={<LegacyListRedirect leaf="drying" />} />

              {/* One "Jute Bag Management" section (was five separate sidebar entries/pages) - shared
                  header + tab bar in JuteBagManagementLayout, each former page rendered via
                  <Outlet/>. Leaf paths are unchanged, so existing deep links elsewhere in the app
                  (ReceiptDetailPage, DashboardPage, WarehouseTransfersPage's own ?warehouse=) still
                  resolve exactly as before. */}
              <Route path="/jute" element={<JuteBagManagementLayout />}>
                <Route index element={<Navigate to="warehouse-stock" replace />} />
                <Route path="warehouse-stock" element={<WarehouseStockPage />} />
                <Route path="vendor-receiving" element={<VendorReceivingPage />} />
                <Route path="suppliers" element={<SupplierMovementPage />} />
                <Route path="production" element={<ProductionIssuePage />} />
                <Route path="transfers" element={<WarehouseTransfersPage />} />
                <Route path="empty-bag-receiving" element={<EmptyBagReceivingPage />} />
                <Route path="warehouse-activity-ledger" element={<WarehouseActivityLedgerPage />} />
              </Route>

              <Route path="/masters/suppliers" element={<SuppliersPage />} />
              <Route path="/masters/suppliers/:code" element={<SupplierDetailPage />} />
              <Route path="/masters/warehouses" element={<WarehousesPage />} />
              <Route path="/masters/bins" element={<BinsPage />} />
              <Route path="/masters/bins/:binNo" element={<BinDetailPage />} />
              <Route path="/masters/origins" element={<OriginsPage />} />
              <Route path="/supplier-assignment" element={<SupplierAssignmentPage />} />
            </Route>

            {/* Whoever decides something has a queue: procurement's reviewers, and the Production Incharge for the loads
                the warehouse hands over and the factory's checks (state/PendingApprovals.tsx). */}
            <Route element={<RequireRole roles={APPROVERS} />}>
              <Route path="/approvals" element={<ApprovalsPage />} />
            </Route>

            {/* Production is the factory's (Central warehouse's) work: a Unit warehouse user sees none of it, whatever their
                role (contract's canAccessProduction; the API refuses them in auth/productionAccess.ts). */}
            <Route element={<RequireRole allow={(me) => canOpenProductionPages(me.role, me.warehouseType)} />}>
              <Route element={<RequireRole roles={REVIEWERS} />}>
                <Route path="/production/btm" element={<BtmListPage />} />
                <Route path="/production/btm/:btmNo" element={<BtmDetailPage />} />
                <Route path="/production/bins" element={<ProductionBinsListPage />} />
                <Route path="/production/bins/:binNo" element={<ProductionBinDetailPage />} />
                <Route path="/production/lots" element={<LotsListPage />} />
                <Route path="/production/lots/:lotNo" element={<LotDetailPage />} />
                <Route path="/production/tables/:tableId" element={<StandaloneTablePage />} />
                <Route element={<ProductionFactoryLayout />}>
                  <Route path="/production/runs/new" element={<NewProductionRunPage />} />
                </Route>
              </Route>
              {/* The workbook-import pages above are not linked from the sidebar; Batches is. */}
              <Route path="/production" element={<Navigate to="/production/runs" replace />} />
              {/* Production runs were called batches; old links still land on the same page. */}
              <Route path="/production/batches" element={<Navigate to="/production/runs" replace />} />
              <Route path="/production/batches/:code" element={<OldBatchLink />} />
              {/* The QFS Officer takes each load's moisture check and the silo checks on the batch page (auth/policy.ts).
                  Batch & Intake is for one factory: an admin's choice of it is held here. */}
              <Route element={<ProductionFactoryLayout />}>
                <Route path="/production/runs" element={<ProductionRunsPage />} />
                <Route path="/production/runs/:code" element={<ProductionRunPage />} />
                {/* A load (RCN receipt) has its own page, as a truck does in Reception: the run's Intake table links to it. */}
                <Route path="/production/runs/:code/loads/:id" element={<RcnReceiptPage />} />
                {/* The production bin stock report: the factory's team, as the run's production bins (contract canSeeFactory). */}
                <Route element={<RequireRole allow={(me) => canSeeFactory(me.role)} />}>
                  <Route path="/production/traceability" element={<TraceabilityPage />} />
                  <Route path="/production/traceability/:code" element={<LotTracePage />} />
                  <Route path="/production/bin-stock" element={<BinStockPage />} />
                  <Route path="/production/auxiliary" element={<ByProductsPage />} />
                  <Route path="/production/by-products" element={<Navigate to="/production/auxiliary" replace />} />
                </Route>
                {/* Production's log is the Admin's and the Production Incharge's (contract canReadProductionLogs; the API refuses the rest). */}
                <Route element={<RequireRole allow={(me) => canReadProductionLogs(me.role)} />}>
                  <Route path="/production/logs" element={<ProductionLogsPage />} />
                </Route>
              </Route>
            </Route>

            <Route element={<RequireRole roles={["branch_manager"]} />}>
              <Route path="/my-suppliers" element={<MySuppliersPage />} />
            </Route>
            <Route element={<RequireRole roles={["qfs_officer"]} />}>
              <Route path="/my-submissions" element={<MySubmissionsPage />} />
            </Route>
            <Route element={<RequireRole roles={["admin"]} />}>
              <Route path="/admin/users" element={<UsersPage />} />
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </QualityOnlyGuard>
  );
}

/** Signed-out → login form; signed-in → the app. TrackingProvider is keyed by user id so signing
 * out and back in as someone else can never show the previous user's loaded data. */
function AuthGate() {
  const { status, me } = useAuth();
  if (status === "loading") return <div className="min-h-screen bg-warmstone-50" aria-busy="true" />;
  if (status === "anonymous" || !me) return <LoginPage />;
  return (
    <TrackingProvider key={me.id}>
      <Live>
        <PendingApprovalsProvider>
          <Layout>
            <LoadGate>
              <AppRoutes />
            </LoadGate>
          </Layout>
        </PendingApprovalsProvider>
      </Live>
    </TrackingProvider>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter basename={APP_ROOT || undefined}>
        <AuthGate />
      </BrowserRouter>
    </AuthProvider>
  );
}
