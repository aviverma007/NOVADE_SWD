import { Navigate, Route, Routes } from 'react-router-dom';
import { session } from './api.js';
import Layout from './components/Layout.jsx';
import Login from './pages/Login.jsx';
import Projects from './pages/Projects.jsx';
import ProjectOverview from './pages/ProjectOverview.jsx';
import Units from './pages/Units.jsx';
import UnitDetail from './pages/UnitDetail.jsx';
import Forms from './pages/Forms.jsx';
import FormDetail from './pages/FormDetail.jsx';
import Defects from './pages/Defects.jsx';
import Templates from './pages/Templates.jsx';
import TemplateDetail from './pages/TemplateDetail.jsx';
import Alerts from './pages/Alerts.jsx';
import Directory from './pages/Directory.jsx';
import Admin from './pages/Admin.jsx';
import ChangePassword from './pages/ChangePassword.jsx';
import MyActions from './pages/MyActions.jsx';

function Private({ children }) {
  return session.token ? children : <Navigate to="/login" replace />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/change-password" element={<Private><ChangePassword /></Private>} />
      <Route element={<Private><Layout /></Private>}>
        <Route index element={<Projects />} />
        <Route path="my-actions" element={<MyActions />} />
        <Route path="p/:pid" element={<ProjectOverview />} />
        <Route path="p/:pid/units" element={<Units />} />
        <Route path="p/:pid/forms" element={<Forms />} />
        <Route path="p/:pid/defects" element={<Defects />} />
        <Route path="p/:pid/templates" element={<Templates />} />
        <Route path="p/:pid/alerts" element={<Alerts />} />
        <Route path="units/:id" element={<UnitDetail />} />
        <Route path="forms/:id" element={<FormDetail />} />
        <Route path="templates/:id" element={<TemplateDetail />} />
        <Route path="directory" element={<Directory />} />
        <Route path="admin" element={<Admin />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
