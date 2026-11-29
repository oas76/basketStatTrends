// ========================================
// ENTITLEMENTS (pure, storage-free)
// ========================================
// Single source of truth for "who can do what on which team".
//
// Model:
//   - Platform role (user.role): 'user' | 'admin'. Only a platform admin has
//     cross-team power (manage teams/users, access every team). A legacy
//     platform role of 'recorder' is still tolerated and behaves like 'user'
//     for access purposes (it only influences the post-login landing page).
//   - Team roles (user.teams[].roles): 'admin' | 'member' | 'recorder'. These are
//     relative to each team and are what actually grants access to a team.
//
// Everything here is a pure function so it can be unit tested without storage.

const TEAM_ROLES = ['admin', 'member', 'recorder'];
const RECORDER_LANDING = '/recorder.html';
const DEFAULT_LANDING = '/';

/** Roles for a single membership entry, tolerant of the legacy { role } shape. */
function membershipRolesOf(m) {
  if (!m) return [];
  if (Array.isArray(m.roles)) return m.roles.filter(Boolean);
  if (m.role) return [m.role];
  return [];
}

/** A user's roles[] within a specific team ([] if not a member). */
function teamRolesOf(user, teamId) {
  if (!user || !Array.isArray(user.teams)) return [];
  const m = user.teams.find(t => t && t.teamId === teamId);
  return membershipRolesOf(m);
}

/** Highest-privilege single role, for back-compat `role` fields. */
function primaryRole(roles) {
  if (roles.includes('admin')) return 'admin';
  return roles[0] || 'member';
}

/** True if the user holds the team 'admin' role on at least one team. */
function isTeamAdminAnywhere(user) {
  return !!user && Array.isArray(user.teams) &&
    user.teams.some(m => m && m.teamId && membershipRolesOf(m).includes('admin'));
}

/**
 * Teams a caller can access, shaped for the client: { id, name, roles, role }.
 * Platform admins see every team. Everyone else only sees teams they hold a
 * membership for AND that still exist in `allTeams` (orphans are dropped).
 */
function teamsForUser(user, platformRole, allTeams) {
  const all = Array.isArray(allTeams) ? allTeams : [];
  if (platformRole === 'admin') {
    return all.map(t => ({ ...t, roles: ['admin'], role: 'admin' }));
  }
  if (!user) return [];
  const map = new Map(
    (user.teams || [])
      .filter(m => m && m.teamId)
      .map(m => [m.teamId, membershipRolesOf(m)])
  );
  return all
    .filter(t => map.has(t.id))
    .map(t => {
      const roles = map.get(t.id);
      return { ...t, roles, role: primaryRole(roles) };
    });
}

/**
 * Memberships whose team no longer exists (stale ids). They grant nothing, but
 * surfacing them explains "I was added to a team but can't see it".
 */
function orphanMemberships(user, allTeams) {
  const ids = new Set((Array.isArray(allTeams) ? allTeams : []).map(t => t.id));
  return (user && Array.isArray(user.teams) ? user.teams : [])
    .filter(m => m && m.teamId && !ids.has(m.teamId))
    .map(m => ({ teamId: m.teamId, roles: membershipRolesOf(m) }));
}

/**
 * Authorize an authenticated caller against a team-scoped resource.
 * Deny-by-default. `write` requires the team 'admin' role.
 * Returns { ok, code?, error?, platformAdmin, teamRoles }.
 */
function authorizeTeam(user, platformRole, teamId, { write = false } = {}) {
  if (platformRole === 'admin') {
    return { ok: true, platformAdmin: true, teamRoles: ['admin'] };
  }
  const roles = teamRolesOf(user, teamId);
  if (!roles.length) {
    return { ok: false, code: 403, error: 'You do not have access to this team', platformAdmin: false, teamRoles: [] };
  }
  if (write && !roles.includes('admin')) {
    return { ok: false, code: 403, error: 'Team admin access required', platformAdmin: false, teamRoles: roles };
  }
  return { ok: true, platformAdmin: false, teamRoles: roles };
}

/**
 * Where to send a user right after login. Recorder-only users (a legacy platform
 * 'recorder', or whose roles on every accessible team are just 'recorder') go to
 * the mobile recorder. Everyone else goes to the stats dashboard.
 * `teams` is the output of teamsForUser().
 */
function landingFor(platformRole, teams) {
  if (platformRole === 'admin') return DEFAULT_LANDING;
  if (platformRole === 'recorder') return RECORDER_LANDING;
  const list = Array.isArray(teams) ? teams : [];
  if (!list.length) return DEFAULT_LANDING;
  const recorderOnly = list.every(t => {
    const roles = t.roles || [];
    return roles.length > 0 && roles.every(r => r === 'recorder');
  });
  return recorderOnly ? RECORDER_LANDING : DEFAULT_LANDING;
}

// Team settings pages: platform admins OR a team admin of at least one team.
// (Per-team authorization of the data they touch is enforced by the
// /api/teams/:teamId/* routes via authorizeTeam.)
const TEAM_ADMIN_PAGES = ['/admin.html', '/admin'];

// Platform-admin-only paths (require the platform admin role).
const PLATFORM_ADMIN_PAGES = [
  '/platform-admin.html',
  '/platform-admin',
  '/bulk-import.html',
  '/bulk-import',
  '/reference-admin.html',
  '/reference-admin',
  '/api/users'
];

const matchesPath = (list, p) => list.some(x => p === x || p.startsWith(x + '/'));

/**
 * Decide whether a caller may load a (non-public) path.
 *   'allow'  - proceed
 *   'login'  - not authenticated
 *   'denied' - authenticated but lacking the required admin level
 * Team settings need platform admin or team admin on >= 1 team; platform pages
 * need the platform admin role; anything else just needs authentication.
 */
function pageAccess(path, platformRole, user, authenticated) {
  if (!authenticated) return 'login';
  if (matchesPath(PLATFORM_ADMIN_PAGES, path)) {
    return platformRole === 'admin' ? 'allow' : 'denied';
  }
  if (matchesPath(TEAM_ADMIN_PAGES, path)) {
    return platformRole === 'admin' || isTeamAdminAnywhere(user) ? 'allow' : 'denied';
  }
  return 'allow';
}

module.exports = {
  TEAM_ADMIN_PAGES,
  PLATFORM_ADMIN_PAGES,
  pageAccess,
  TEAM_ROLES,
  RECORDER_LANDING,
  DEFAULT_LANDING,
  membershipRolesOf,
  teamRolesOf,
  primaryRole,
  isTeamAdminAnywhere,
  teamsForUser,
  orphanMemberships,
  authorizeTeam,
  landingFor
};
