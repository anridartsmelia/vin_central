/** The auth module: session, sign-in page, 401 and 403 states, role gate, the access policy. */
export { AuthProvider, useAuth, HOME_AFTER_SIGN_OUT } from './AuthProvider';
export type { AuthCtx, OutReason, Phase } from './AuthProvider';
export { AuthGate, Forbidden, RequireRole } from './states';
export { default as LoginPage } from './LoginPage';
export { ROLE_LABEL, ROLE_OR_HIGHER_LABEL, ROLE_ORDER, atLeast, isRole, lowestRole } from './roles';
export type { AuthUser, Role } from './roles';
export { mayCall, minRoleFor, rolesFor, routeById, allRoutes } from './access';
