/** Role-based navigation rules. Roles come from the database (user_roles); the server enforces them, the app only routes. */
export type AppRole = 'citizen' | 'dispatcher' | 'driver' | 'hospital_staff' | 'admin';

export const hasRole = (roles: readonly string[], role: AppRole): boolean => roles.includes(role);

/** Workspaces a person can open, in priority order. Citizens always have Home. */
export const WORKSPACES: readonly { role: AppRole; label: string; route: string }[] = [
  { role: 'admin', label: 'Admin approvals', route: '/admin' },
  { role: 'dispatcher', label: 'Dispatcher console', route: '/dispatch' },
  { role: 'driver', label: 'Driver dashboard', route: '/driver' },
  { role: 'hospital_staff', label: 'Hospital dashboard', route: '/hospital' },
];

export const workspacesFor = (roles: readonly string[]) => WORKSPACES.filter((w) => roles.includes(w.role));

/** Where to land after sign-in. People with only the citizen role go to Home. */
export function homeRouteForRoles(roles: readonly string[]): string {
  return workspacesFor(roles)[0]?.route ?? '/home';
}

/** First path segment of a route -> role needed to open it (undefined = any signed-in person). */
export const ROLE_FOR_SEGMENT: Record<string, AppRole> = {
  admin: 'admin',
  dispatch: 'dispatcher',
  driver: 'driver',
  hospital: 'hospital_staff',
};

/** Admins may open the dispatcher console too (the database allows both). */
export function canOpenSegment(roles: readonly string[], segment: string): boolean {
  const need = ROLE_FOR_SEGMENT[segment];
  if (!need) return true;
  if (roles.includes(need)) return true;
  return segment === 'dispatch' && roles.includes('admin');
}
