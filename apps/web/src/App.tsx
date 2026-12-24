import { Navigate, Route, Routes } from "react-router-dom";
import { AppLayout } from "./layouts/AppLayout";
import { useSession } from "./hooks/useSession";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import { Vendors, VendorDetail } from "./pages/Vendors";
import { Models, ModelDetail } from "./pages/Models";
import { Deployments, DeploymentDetail } from "./pages/Deployments";
import QuickVerify from "./pages/QuickVerify";
import Verification from "./pages/Verification";
import { VerificationHistory, RunDetail } from "./pages/Runs";
import EvidenceExplorer from "./pages/Evidence";
import { Reports, ReportView } from "./pages/Reports";
import Alerts from "./pages/Alerts";
import Settings from "./pages/Settings";
import { PublicModelDetail, PublicModels, PublicVendorDetail, PublicVendors, PublishedList, PublishedView, ViewerLayout } from "./pages/Published";

export default function App() {
  const { data: user, isLoading } = useSession();
  if (isLoading) return <div className="grid h-full place-items-center text-sm text-ink-3">Loading…</div>;
  if (!user) return <Login />;
  if (user.role !== "admin") return (
    <Routes>
      <Route element={<ViewerLayout user={user} />}>
        <Route index element={<PublishedList />} /><Route path="r/:runId" element={<PublishedView />} />
        <Route path="vendors" element={<PublicVendors />} /><Route path="vendors/:id" element={<PublicVendorDetail />} />
        <Route path="models" element={<PublicModels />} /><Route path="models/:id" element={<PublicModelDetail />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
  return (
    <Routes>
      <Route element={<AppLayout user={user} />}>
        <Route index element={<Dashboard />} />
        <Route path="quick" element={<QuickVerify />} />
        <Route path="vendors" element={<Vendors />} /><Route path="vendors/:id" element={<VendorDetail />} />
        <Route path="models" element={<Models />} /><Route path="models/:id" element={<ModelDetail />} />
        <Route path="deployments" element={<Deployments />} /><Route path="deployments/:id" element={<DeploymentDetail />} />
        <Route path="verification" element={<Verification />} />
        <Route path="history" element={<VerificationHistory />} /><Route path="runs/:id" element={<RunDetail />} />
        <Route path="evidence" element={<EvidenceExplorer />} />
        <Route path="reports" element={<Reports />} /><Route path="reports/:runId" element={<ReportView />} />
        <Route path="published" element={<PublishedList base="/published" />} /><Route path="published/r/:runId" element={<PublishedView base="/published" />} />
        <Route path="published/vendors" element={<PublicVendors base="/published" />} /><Route path="published/vendors/:id" element={<PublicVendorDetail base="/published" />} />
        <Route path="published/models" element={<PublicModels base="/published" />} /><Route path="published/models/:id" element={<PublicModelDetail base="/published" />} />
        <Route path="alerts" element={<Alerts />} />
        <Route path="settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
