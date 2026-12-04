import { Navigate, Route, Routes, useParams } from 'react-router-dom';
import { session } from './api.js';
import { ChromeProvider } from './chrome.jsx';
import Layout from './components/Layout.jsx';
import Login from './pages/Login.jsx';
import ChangePassword from './pages/ChangePassword.jsx';
import FormDetail from './pages/FormDetail.jsx';
import TemplateDetail from './pages/TemplateDetail.jsx';
import Directory from './pages/Directory.jsx';
import Admin from './pages/Admin.jsx';
import UnitView, { UnitEdit } from './pages/nv/Unit.jsx';
import { DefectView, DefectEdit, NewDefect, CaseView, CaseEdit } from './pages/nv/Defect.jsx';
import { DefectReport, CaseReport } from './pages/nv/Report.jsx';
import { MyAccount, SwitchAccount, ManageUsers } from './pages/Account.jsx';
import { HomeProjects, HomeMyActions, HomeDashboard, RecycleBin, Support } from './pages/nv/Home.jsx';
import {
  Overview, ProjMyActions, UnitList, Mismatch, DefectsDashboard, DefectByUnits, Cases, Defects, Assignees,
  FormsDashboard, FormsByUnits, FormsStatus, FormTypes, Files,
} from './pages/nv/Project.jsx';

function Private({ children }) {
  return session.token ? children : <Navigate to="/login" replace />;
}
function ProjectRecycle() { const { pid } = useParams(); return <RecycleBin project={pid} />; }

export default function App() {
  return (
    <ChromeProvider>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/report/defect/:id" element={<Private><DefectReport /></Private>} />
        <Route path="/report/case/:id" element={<Private><CaseReport /></Private>} />
        <Route path="/change-password" element={<Private><ChangePassword /></Private>} />
        <Route element={<Private><Layout /></Private>}>
          {/* home */}
          <Route index element={<HomeProjects />} />
          <Route path="my-actions" element={<HomeMyActions />} />
          <Route path="dashboard" element={<HomeDashboard />} />
          <Route path="recycle-bin" element={<RecycleBin />} />
          <Route path="support" element={<Support />} />
          {/* project: QUALITY */}
          <Route path="p/:pid" element={<Overview />} />
          <Route path="p/:pid/my-actions" element={<ProjMyActions />} />
          <Route path="p/:pid/units" element={<UnitList />} />
          <Route path="p/:pid/common-areas" element={<UnitList common />} />
          <Route path="p/:pid/mismatch" element={<Mismatch />} />
          {/* project: DEFECTS */}
          <Route path="p/:pid/defects/dashboard" element={<DefectsDashboard />} />
          <Route path="p/:pid/defects/units" element={<DefectByUnits />} />
          <Route path="p/:pid/cases" element={<Cases />} />
          <Route path="p/:pid/defects" element={<Defects />} />
          <Route path="p/:pid/assignees" element={<Assignees />} />
          {/* project: FORMS */}
          <Route path="p/:pid/forms/dashboard" element={<FormsDashboard />} />
          <Route path="p/:pid/forms/units" element={<FormsByUnits />} />
          <Route path="p/:pid/forms" element={<FormsStatus />} />
          <Route path="p/:pid/forms/types" element={<FormTypes />} />
          <Route path="p/:pid/files" element={<Files />} />
          <Route path="p/:pid/recycle-bin" element={<ProjectRecycle />} />
          {/* details */}
          <Route path="units/:id" element={<UnitView />} />
          <Route path="units/:id/edit" element={<UnitEdit />} />
          <Route path="units/:id/new-defect" element={<NewDefect />} />
          <Route path="defects/:id" element={<DefectView />} />
          <Route path="defects/:id/edit" element={<DefectEdit />} />
          <Route path="cases/:id" element={<CaseView />} />
          <Route path="cases/:id/edit" element={<CaseEdit />} />
          <Route path="forms/:id" element={<FormDetail />} />
          <Route path="templates/:id" element={<TemplateDetail />} />
          <Route path="directory" element={<Directory />} />
          <Route path="admin" element={<Admin />} />
          <Route path="account" element={<MyAccount />} />
          <Route path="account/switch" element={<SwitchAccount />} />
          <Route path="account/users" element={<ManageUsers />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </ChromeProvider>
  );
}
