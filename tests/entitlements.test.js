/** @jest-environment node */
const ent = require('../lib/entitlements');

const TEAM_2011 = { id: 't-2011', name: '2011' };
const TEAM_2012 = { id: 't-2012', name: '2012' };
const ALL = [TEAM_2011, TEAM_2012];

const user = (teams, extra = {}) => ({ id: 'u1', email: 'peter@gran.no', role: 'user', status: 'active', teams, ...extra });

describe('Peter Gran: team recorder on 2011, platform role user', () => {
  const peter = user([{ teamId: TEAM_2011.id, roles: ['recorder'] }], { name: 'Peter Gran' });

  test('the 2011 team is listed for him with the recorder role, and nothing else', () => {
    const teams = ent.teamsForUser(peter, 'user', ALL);
    expect(teams).toHaveLength(1);
    expect(teams[0]).toMatchObject({ id: TEAM_2011.id, name: '2011', roles: ['recorder'], role: 'recorder' });
  });

  test('can read the team (drafts, data) but not write', () => {
    expect(ent.authorizeTeam(peter, 'user', TEAM_2011.id, { write: false })).toMatchObject({ ok: true, teamRoles: ['recorder'] });
    const w = ent.authorizeTeam(peter, 'user', TEAM_2011.id, { write: true });
    expect(w.ok).toBe(false);
    expect(w.code).toBe(403);
  });

  test('cannot access a team he is not on', () => {
    const r = ent.authorizeTeam(peter, 'user', TEAM_2012.id);
    expect(r).toMatchObject({ ok: false, code: 403 });
  });

  test('lands on the recorder after login', () => {
    const teams = ent.teamsForUser(peter, 'user', ALL);
    expect(ent.landingFor('user', teams)).toBe('/recorder.html');
  });
});

describe('teamsForUser', () => {
  test('platform admin sees every team as admin', () => {
    const teams = ent.teamsForUser(user([]), 'admin', ALL);
    expect(teams.map(t => t.id)).toEqual([TEAM_2011.id, TEAM_2012.id]);
    teams.forEach(t => expect(t.roles).toEqual(['admin']));
  });

  test('bootstrap admin (no user object) still sees all teams', () => {
    expect(ent.teamsForUser(null, 'admin', ALL)).toHaveLength(2);
  });

  test('a user with no membership sees no teams', () => {
    expect(ent.teamsForUser(user([]), 'user', ALL)).toEqual([]);
    expect(ent.teamsForUser(null, 'user', ALL)).toEqual([]);
  });

  test('legacy { role } memberships are normalized to roles[]', () => {
    const legacy = user([{ teamId: TEAM_2011.id, role: 'member' }]);
    const [t] = ent.teamsForUser(legacy, 'user', ALL);
    expect(t.roles).toEqual(['member']);
  });

  test('multiple roles: admin wins as the primary role', () => {
    const u = user([{ teamId: TEAM_2011.id, roles: ['recorder', 'admin'] }]);
    const [t] = ent.teamsForUser(u, 'user', ALL);
    expect(t.roles).toEqual(['recorder', 'admin']);
    expect(t.role).toBe('admin');
  });

  test('roles are relative to each team', () => {
    const u = user([
      { teamId: TEAM_2011.id, roles: ['recorder'] },
      { teamId: TEAM_2012.id, roles: ['admin'] }
    ]);
    const byId = Object.fromEntries(ent.teamsForUser(u, 'user', ALL).map(t => [t.id, t.roles]));
    expect(byId).toEqual({ [TEAM_2011.id]: ['recorder'], [TEAM_2012.id]: ['admin'] });
    expect(ent.authorizeTeam(u, 'user', TEAM_2012.id, { write: true }).ok).toBe(true);
    expect(ent.authorizeTeam(u, 'user', TEAM_2011.id, { write: true }).ok).toBe(false);
  });

  test('orphan membership (team deleted) is excluded and reported', () => {
    const u = user([
      { teamId: 'deleted-team', roles: ['recorder'] },
      { teamId: TEAM_2011.id, roles: ['member'] }
    ]);
    expect(ent.teamsForUser(u, 'user', ALL).map(t => t.id)).toEqual([TEAM_2011.id]);
    expect(ent.orphanMemberships(u, ALL)).toEqual([{ teamId: 'deleted-team', roles: ['recorder'] }]);
  });

  test('only orphan memberships => no teams (the "team does not show up" symptom)', () => {
    const u = user([{ teamId: 'old-2011-id', roles: ['recorder'] }]);
    expect(ent.teamsForUser(u, 'user', ALL)).toEqual([]);
    expect(ent.orphanMemberships(u, ALL)).toHaveLength(1);
  });
});

describe('authorizeTeam', () => {
  test('platform admin can read and write any team', () => {
    expect(ent.authorizeTeam(null, 'admin', 'whatever', { write: true })).toMatchObject({ ok: true, platformAdmin: true });
  });

  test('member can read but not write', () => {
    const u = user([{ teamId: TEAM_2011.id, roles: ['member'] }]);
    expect(ent.authorizeTeam(u, 'user', TEAM_2011.id).ok).toBe(true);
    expect(ent.authorizeTeam(u, 'user', TEAM_2011.id, { write: true })).toMatchObject({ ok: false, code: 403 });
  });

  test('team admin can write', () => {
    const u = user([{ teamId: TEAM_2011.id, roles: ['admin'] }]);
    expect(ent.authorizeTeam(u, 'user', TEAM_2011.id, { write: true }).ok).toBe(true);
  });

  test('no membership is denied by default', () => {
    expect(ent.authorizeTeam(user([]), 'user', TEAM_2011.id)).toMatchObject({ ok: false, code: 403 });
    expect(ent.authorizeTeam(null, 'user', TEAM_2011.id)).toMatchObject({ ok: false, code: 403 });
  });

  test('an empty roles[] grants nothing', () => {
    const u = user([{ teamId: TEAM_2011.id, roles: [] }]);
    expect(ent.authorizeTeam(u, 'user', TEAM_2011.id).ok).toBe(false);
  });
});

describe('landingFor', () => {
  const t = (...roleSets) => roleSets.map((roles, i) => ({ id: `t${i}`, name: `T${i}`, roles }));

  test('platform admin lands on the dashboard', () => {
    expect(ent.landingFor('admin', [])).toBe('/');
  });
  test('recorder-only on every team lands on the recorder', () => {
    expect(ent.landingFor('user', t(['recorder'], ['recorder']))).toBe('/recorder.html');
  });
  test('recorder on one team but admin/member on another lands on the dashboard', () => {
    expect(ent.landingFor('user', t(['recorder'], ['admin']))).toBe('/');
    expect(ent.landingFor('user', t(['recorder'], ['member']))).toBe('/');
    expect(ent.landingFor('user', t(['recorder', 'member']))).toBe('/');
  });
  test('no teams lands on the dashboard', () => {
    expect(ent.landingFor('user', [])).toBe('/');
  });
  test('legacy platform recorder still lands on the recorder', () => {
    expect(ent.landingFor('recorder', [])).toBe('/recorder.html');
  });
});
