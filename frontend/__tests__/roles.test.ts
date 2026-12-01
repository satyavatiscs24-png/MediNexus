import { canOpenSegment, hasRole, homeRouteForRoles, workspacesFor } from '../utils/roles';

describe('role routing', () => {
  it('sends citizens home and workspace roles to their workspace', () => {
    expect(homeRouteForRoles(['citizen'])).toBe('/home');
    expect(homeRouteForRoles([])).toBe('/home');
    expect(homeRouteForRoles(['citizen', 'driver'])).toBe('/driver');
    expect(homeRouteForRoles(['citizen', 'hospital_staff'])).toBe('/hospital');
    expect(homeRouteForRoles(['citizen', 'dispatcher'])).toBe('/dispatch');
    expect(homeRouteForRoles(['citizen', 'admin', 'driver'])).toBe('/admin');
  });
  it('lists the workspaces a person has', () => {
    expect(workspacesFor(['citizen', 'driver', 'admin']).map((w) => w.route)).toEqual(['/admin', '/driver']);
    expect(workspacesFor(['citizen'])).toEqual([]);
  });
  it('guards each workspace by role', () => {
    expect(canOpenSegment(['citizen'], 'driver')).toBe(false);
    expect(canOpenSegment(['citizen'], 'hospital')).toBe(false);
    expect(canOpenSegment(['citizen'], 'dispatch')).toBe(false);
    expect(canOpenSegment(['citizen'], 'admin')).toBe(false);
    expect(canOpenSegment(['driver'], 'driver')).toBe(true);
    expect(canOpenSegment(['hospital_staff'], 'driver')).toBe(false);
    expect(canOpenSegment(['admin'], 'dispatch')).toBe(true);
    expect(canOpenSegment(['admin'], 'driver')).toBe(false);
  });
  it('does not guard ordinary screens', () => {
    expect(canOpenSegment(['citizen'], 'home')).toBe(true);
    expect(canOpenSegment([], '(tabs)')).toBe(true);
    expect(canOpenSegment(['citizen'], 'apply')).toBe(true);
  });
  it('hasRole', () => {
    expect(hasRole(['citizen', 'driver'], 'driver')).toBe(true);
    expect(hasRole(['citizen'], 'admin')).toBe(false);
  });
});
