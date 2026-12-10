import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './context/AuthContext.jsx';
import { Layout } from './components/Layout.jsx';
import { ProtectedRoute, RequireRole } from './components/ProtectedRoute.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/admin/Dashboard.jsx';
import Contracts from './pages/admin/Contracts.jsx';
import ContractDetail from './pages/admin/ContractDetail.jsx';
import Clients from './pages/admin/Clients.jsx';
import Workers from './pages/admin/Workers.jsx';
import Reports from './pages/admin/Reports.jsx';
import Activity from './pages/admin/Activity.jsx';
import Calendar from './pages/Calendar.jsx';
import Today from './pages/worker/Today.jsx';
import MyWork from './pages/worker/MyWork.jsx';
import WorkDetail from './pages/worker/WorkDetail.jsx';

function HomeRedirect() {
  const { user } = useAuth();
  return <Navigate to={user?.role === 'admin' ? '/admin/dashboard' : '/today'} replace />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />

      <Route element={<ProtectedRoute />}>
        <Route element={<Layout />}>
          <Route index element={<HomeRedirect />} />
          <Route path="/calendar" element={<Calendar />} />

          <Route element={<RequireRole role="admin" redirectTo="/today" />}>
            <Route path="/admin/dashboard" element={<Dashboard />} />
            <Route path="/admin/contracts" element={<Contracts />} />
            <Route path="/admin/contracts/:id" element={<ContractDetail />} />
            <Route path="/admin/clients" element={<Clients />} />
            <Route path="/admin/workers" element={<Workers />} />
            <Route path="/admin/reports" element={<Reports />} />
            <Route path="/admin/activity" element={<Activity />} />
          </Route>

          <Route element={<RequireRole role="worker" redirectTo="/admin/dashboard" />}>
            <Route path="/today" element={<Today />} />
            <Route path="/my-work" element={<MyWork />} />
            <Route path="/my-work/:id" element={<WorkDetail />} />
          </Route>

          <Route path="*" element={<HomeRedirect />} />
        </Route>
      </Route>
    </Routes>
  );
}
