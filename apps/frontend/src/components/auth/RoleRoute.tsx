import { Navigate, Outlet } from "react-router-dom";
import { useAuth, type AuthUser } from "../../store/auth.context";

/** Sends other roles to their home page. The API enforces the same rule. */
export default function RoleRoute({ roles }: { roles: AuthUser["role"][] }) {
  const { currentUser } = useAuth();
  if (!currentUser || !roles.includes(currentUser.role)) return <Navigate to="/dashboard" replace />;
  return <Outlet />;
}
