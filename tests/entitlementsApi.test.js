/** @jest-environment node */
// End-to-end entitlement tests against the real Express app (no mocks), using
// temp file stores. Scenario: Peter Gran is a *team* recorder on the "2011" team
// while his platform role is a plain "user".

const os = require('os');
const path = require('path');
const fs = require('fs');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'basketstat-ent-api-'));

// Configure isolation BEFORE requiring the server (it reads env at load time and
// dotenv will not override variables that are already set).
Object.assign(process.env, {
  STORAGE_DRIVER: 'file',
  USERS_STORE_FILE: path.join(TMP, 'users.json'),
  TEAMS_STORE_DIR: path.join(TMP, 'teams'),
  AUDIT_LOG_FILE: path.join(TMP, 'audit.json'),
  USERS_SECRET: 'test-ent-api-secret',
  SESSION_SECRET: 'test-ent-api-session',
  APP_PASSWORD: 'bootstrap-app-pw',
  ADMIN_PASSWORD: 'bootstrap-admin-pw',
  JSONBIN_API_KEY: '',
  JSONBIN_BIN_ID: '',
  DATABASE_URL: ''
});
delete process.env.VERCEL;

const app = require('../server');

let server;
let base;

/** Tiny cookie-aware HTTP client. */
function client() {
  let cookie = '';
  const call = async (method, url, body) => {
    const res = await fetch(base + url, {
      method,
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/json',
        ...(cookie ? { Cookie: cookie } : {})
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    setCookie.forEach((c) => {
      const pair = c.split(';')[0];
      if (pair.endsWith('=')) { cookie = ''; } else { cookie = pair; }
    });
    let json = null;
    try { json = await res.json(); } catch { /* no body */ }
    return { status: res.status, body: json, location: res.headers.get('location') };
  };
  return {
    get: (u) => call('GET', u),
    post: (u, b) => call('POST', u, b || {}),
    put: (u, b) => call('PUT', u, b || {}),
    patch: (u, b) => call('PATCH', u, b || {}),
    del: (u) => call('DELETE', u)
  };
}

beforeAll(async () => {
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(TMP, { recursive: true, force: true });
});

describe('team entitlement (Peter Gran = recorder on team 2011)', () => {
  const admin = client();
  let team2011;
  let team2012;
  let peterId;
  let peterPassword;
  const PETER_EMAIL = 'peter.gran@club.no';

  test('bootstrap admin can sign in and sees the platform-admin view', async () => {
    const login = await admin.post('/api/auth/login', { email: 'admin@club.no', password: 'bootstrap-admin-pw' });
    expect(login.status).toBe(200);
    expect(login.body).toMatchObject({ success: true, role: 'admin' });
    expect(login.body.landing).toBe('/');
  });

  test('admin sets up teams, creates Peter (role user) and makes him recorder on 2011', async () => {
    team2011 = (await admin.post('/api/teams', { name: '2011' })).body.team;
    team2012 = (await admin.post('/api/teams', { name: '2012' })).body.team;
    expect(team2011.id).toBeTruthy();

    const created = await admin.post('/api/users', { email: PETER_EMAIL, name: 'Peter Gran', role: 'user' });
    expect(created.status).toBe(201);
    expect(created.body.user.role).toBe('user');
    peterId = created.body.user.id;
    peterPassword = created.body.password;
    expect(peterPassword).toBeTruthy();

    const added = await admin.post(`/api/teams/${team2011.id}/members`, { userId: peterId, roles: ['recorder'] });
    expect(added.status).toBe(201);
    expect(added.body.member.teamRoles).toEqual(['recorder']);
  });

  describe('as Peter', () => {
    const peter = client();

    test('login succeeds and routes him to the recorder (team-level recorder, not platform role)', async () => {
      const login = await peter.post('/api/auth/login', { email: PETER_EMAIL, password: peterPassword });
      expect(login.status).toBe(200);
      expect(login.body.role).toBe('user');
      expect(login.body.landing).toBe('/recorder.html');
    });

    test('/api/auth/check lists team 2011 with the recorder role (and only that team)', async () => {
      const check = await peter.get('/api/auth/check');
      expect(check.status).toBe(200);
      expect(check.body).toMatchObject({ authenticated: true, role: 'user', email: PETER_EMAIL, landing: '/recorder.html' });
      expect(check.body.teams).toEqual([
        { id: team2011.id, name: '2011', roles: ['recorder'], role: 'recorder' }
      ]);
    });

    test('/api/teams agrees and does not flag him as platform admin', async () => {
      const res = await peter.get('/api/teams');
      expect(res.status).toBe(200);
      expect(res.body.isPlatformAdmin).toBe(false);
      expect(res.body.teams.map((t) => t.id)).toEqual([team2011.id]);
    });

    test('can read team data and create/list/delete recorder drafts on 2011', async () => {
      expect((await peter.get(`/api/teams/${team2011.id}/data`)).status).toBe(200);

      const created = await peter.post(`/api/teams/${team2011.id}/drafts`, { status: 'in_progress', meta: { opponent: 'Rivals' }, events: [] });
      expect(created.status).toBe(201);
      const draftId = created.body.draft.id;

      const list = await peter.get(`/api/teams/${team2011.id}/drafts`);
      expect(list.status).toBe(200);
      expect(list.body.drafts.map((d) => d.id)).toContain(draftId);

      expect((await peter.del(`/api/teams/${team2011.id}/drafts/${draftId}`)).status).toBe(200);
    });

    test('cannot do team-admin things on 2011 (members, data write)', async () => {
      expect((await peter.get(`/api/teams/${team2011.id}/members`)).status).toBe(403);
      expect((await peter.get(`/api/teams/${team2011.id}/assignable-users`)).status).toBe(403);
      expect((await peter.put(`/api/teams/${team2011.id}/data`, { players: {}, games: [] })).status).toBe(403);
      expect((await peter.post(`/api/teams/${team2011.id}/members`, { userId: peterId, roles: ['admin'] })).status).toBe(403);
    });

    test('has no access at all to team 2012', async () => {
      expect((await peter.get(`/api/teams/${team2012.id}/data`)).status).toBe(403);
      expect((await peter.get(`/api/teams/${team2012.id}/drafts`)).status).toBe(403);
      expect((await peter.post(`/api/teams/${team2012.id}/drafts`, { meta: {} })).status).toBe(403);
    });

    test('cannot use platform-admin APIs', async () => {
      expect((await peter.get('/api/users')).status).toBe(403);
      expect((await peter.post('/api/teams', { name: 'Sneaky' })).status).toBe(403);
      expect((await peter.patch(`/api/users/${peterId}`, { role: 'admin' })).status).toBe(403);
    });

    test('role change on the team is reflected on his next request', async () => {
      const promote = await admin.patch(`/api/teams/${team2011.id}/members/${peterId}`, { roles: ['member'] });
      expect(promote.status).toBe(200);
      let check = await peter.get('/api/auth/check');
      expect(check.body.teams[0].roles).toEqual(['member']);
      expect(check.body.landing).toBe('/');
      // member still can't write
      expect((await peter.put(`/api/teams/${team2011.id}/data`, { players: {}, games: [] })).status).toBe(403);

      // recorder + admin => can now manage members, lands on dashboard
      await admin.patch(`/api/teams/${team2011.id}/members/${peterId}`, { roles: ['recorder', 'admin'] });
      check = await peter.get('/api/auth/check');
      expect(check.body.teams[0].roles).toEqual(['recorder', 'admin']);
      expect(check.body.landing).toBe('/');
      expect((await peter.get(`/api/teams/${team2011.id}/members`)).status).toBe(200);

      // A team must keep an admin: Peter is the only one, so he cannot be demoted yet.
      const blocked = await admin.patch(`/api/teams/${team2011.id}/members/${peterId}`, { roles: ['recorder'] });
      expect(blocked.status).toBe(400);

      // With a second team admin in place, restore recorder-only for later tests.
      const lead = await admin.post('/api/users', { email: 'lead@club.no', name: 'Team Lead', role: 'user' });
      await admin.post(`/api/teams/${team2011.id}/members`, { userId: lead.body.user.id, roles: ['admin'] });
      const restored = await admin.patch(`/api/teams/${team2011.id}/members/${peterId}`, { roles: ['recorder'] });
      expect(restored.status).toBe(200);
    });

    test('admin view shows Peter with team 2011 + recorder (not orphaned)', async () => {
      const res = await admin.get('/api/users');
      const p = res.body.users.find((u) => u.id === peterId);
      expect(p.teams).toEqual([
        { teamId: team2011.id, roles: ['recorder'], teamName: '2011', orphan: false }
      ]);
    });

    test('when the membership is removed the team disappears for him', async () => {
      const remove = await admin.del(`/api/teams/${team2011.id}/members/${peterId}`);
      expect(remove.status).toBe(200);
      const check = await peter.get('/api/auth/check');
      expect(check.body.authenticated).toBe(true);
      expect(check.body.teams).toEqual([]);
      expect((await peter.get(`/api/teams/${team2011.id}/drafts`)).status).toBe(403);

      // re-add for later tests
      await admin.post(`/api/teams/${team2011.id}/members`, { userId: peterId, roles: ['recorder'] });
      const again = await peter.get('/api/auth/check');
      expect(again.body.teams.map((t) => t.id)).toEqual([team2011.id]);
    });

    test('orphaned membership (deleted team) is flagged for the admin and grants nothing', async () => {
      const ghost = (await admin.post('/api/teams', { name: 'Ghost' })).body.team;
      await admin.post(`/api/teams/${ghost.id}/members`, { userId: peterId, roles: ['recorder'] });
      // Simulate a stale id: delete the team in the index WITHOUT cleaning memberships.
      const teamStore = require('../lib/teamStore');
      await teamStore.deleteTeam(ghost.id);

      const check = await peter.get('/api/auth/check');
      expect(check.body.teams.map((t) => t.id)).toEqual([team2011.id]);

      const users = await admin.get('/api/users');
      const p = users.body.users.find((u) => u.id === peterId);
      const orphan = p.teams.find((m) => m.teamId === ghost.id);
      expect(orphan).toMatchObject({ orphan: true, teamName: null });
      expect(p.teams.find((m) => m.teamId === team2011.id).orphan).toBe(false);

      await require('../lib/userStore').removeTeamFromAll(ghost.id);
    });

    test('a disabled account loses access immediately', async () => {
      const off = await admin.patch(`/api/users/${peterId}`, { status: 'disabled' });
      expect(off.status).toBe(200);
      expect((await peter.get(`/api/teams/${team2011.id}/drafts`)).status).toBe(401);
      expect((await peter.get('/api/auth/check')).body.authenticated).toBe(false);
      const relog = await client().post('/api/auth/login', { email: PETER_EMAIL, password: peterPassword });
      expect(relog.status).toBe(401);

      await admin.patch(`/api/users/${peterId}`, { status: 'active' });
      const ok = await client().post('/api/auth/login', { email: PETER_EMAIL, password: peterPassword });
      expect(ok.status).toBe(200);
    });
  });

  describe('page access by role: team settings vs platform admin pages', () => {
    const SETTINGS = ['/admin.html', '/admin'];
    const PLATFORM_PAGES = ['/platform-admin.html', '/platform-admin', '/bulk-import.html', '/reference-admin.html'];
    const expectDenied = (res) => {
      expect(res.status).toBe(302);
      expect(res.location).toContain('/login.html');
      expect(res.location).toContain('error=admin_required');
    };

    /** Create a platform-role "user" with the given roles on 2011 and sign them in. */
    async function signedInWith(email, roles) {
      const created = await admin.post('/api/users', { email, name: email, role: 'user' });
      expect(created.status).toBe(201);
      const userId = created.body.user.id;
      if (roles) {
        const added = await admin.post(`/api/teams/${team2011.id}/members`, { userId, roles });
        expect(added.status).toBe(201);
      }
      const c = client();
      expect((await c.post('/api/auth/login', { email, password: created.body.password })).status).toBe(200);
      return { c, userId };
    }

    test('team admin (platform role user) can open the team settings page', async () => {
      const { c } = await signedInWith('team.admin@club.no', ['admin']);
      expect((await c.get('/admin.html')).status).toBe(200);
      // '/admin' has no route of its own (404), but it must pass the access gate
      // rather than be redirected like it is for non-admins.
      expect((await c.get('/admin')).status).not.toBe(302);
    });

    test('team admin cannot open platform admin pages or the user API', async () => {
      const { c } = await signedInWith('team.admin2@club.no', ['admin']);
      for (const p of PLATFORM_PAGES) {
        expectDenied(await c.get(p));
      }
      expect((await c.get('/api/users')).status).toBe(403);
    });

    test('platform admin can open both the settings and the platform admin pages', async () => {
      expect((await admin.get('/admin.html')).status).toBe(200);
      expect((await admin.get('/platform-admin.html')).status).toBe(200);
    });

    test('team member, recorder-only and a user with no team are denied the settings page', async () => {
      for (const [email, roles] of [['pa.member@club.no', ['member']], ['pa.recorder@club.no', ['recorder']], ['pa.none@club.no', null]]) {
        const { c } = await signedInWith(email, roles);
        for (const p of SETTINGS) {
          expectDenied(await c.get(p));
        }
        for (const p of PLATFORM_PAGES) {
          expectDenied(await c.get(p));
        }
      }
    });

    test('anonymous callers are redirected to login (without the admin_required flag)', async () => {
      const anon = client();
      for (const p of [...SETTINGS, ...PLATFORM_PAGES]) {
        const res = await anon.get(p);
        expect(res.status).toBe(302);
        expect(res.location).toContain('/login.html');
        expect(res.location).not.toContain('admin_required');
      }
      expect((await anon.get('/api/users')).status).toBe(401);
    });

    test('role changes apply on the next request, and removing the membership closes access', async () => {
      const { c, userId } = await signedInWith('pa.changing@club.no', ['recorder']);
      expectDenied(await c.get('/admin.html'));

      await admin.patch(`/api/teams/${team2011.id}/members/${userId}`, { roles: ['admin'] });
      expect((await c.get('/admin.html')).status).toBe(200);
      expectDenied(await c.get('/platform-admin.html'));

      await admin.patch(`/api/teams/${team2011.id}/members/${userId}`, { roles: ['recorder'] });
      expectDenied(await c.get('/admin.html'));

      await admin.patch(`/api/teams/${team2011.id}/members/${userId}`, { roles: ['admin'] });
      expect((await c.get('/admin.html')).status).toBe(200);
      expect((await admin.del(`/api/teams/${team2011.id}/members/${userId}`)).status).toBe(200);
      expectDenied(await c.get('/admin.html'));
    });
  });

  describe('unauthenticated and platform-role rules', () => {
    test('anonymous callers get 401 on team APIs', async () => {
      const anon = client();
      expect((await anon.get(`/api/teams/${team2011.id}/data`)).status).toBe(401);
      expect((await anon.get(`/api/teams/${team2011.id}/drafts`)).status).toBe(401);
      expect((await anon.get('/api/teams')).status).toBe(401);
      const check = await anon.get('/api/auth/check');
      expect(check.body).toMatchObject({ authenticated: false, teams: [] });
    });

    test('recorder is a per-team role: creating or patching a platform "recorder" is rejected', async () => {
      const create = await admin.post('/api/users', { email: 'rec.platform@club.no', role: 'recorder' });
      expect(create.status).toBe(400);
      expect(create.body.error).toMatch(/per-team role/i);

      const patch = await admin.patch(`/api/users/${peterId}`, { role: 'recorder' });
      expect(patch.status).toBe(400);
      const users = await admin.get('/api/users');
      expect(users.body.users.find((u) => u.id === peterId).role).toBe('user');
    });

    test('a platform admin created via the API sees every team', async () => {
      const created = await admin.post('/api/users', { email: 'boss@club.no', role: 'admin' });
      expect(created.status).toBe(201);
      const boss = client();
      const login = await boss.post('/api/auth/login', { email: 'boss@club.no', password: created.body.password });
      expect(login.body.role).toBe('admin');
      const check = await boss.get('/api/auth/check');
      expect(check.body.teams.map((t) => t.id)).toEqual(expect.arrayContaining([team2011.id, team2012.id]));
      expect(check.body.landing).toBe('/');
    });

    test('a user with no membership signs in but sees no teams and no team data', async () => {
      const created = await admin.post('/api/users', { email: 'nobody@club.no', role: 'user' });
      const u = client();
      expect((await u.post('/api/auth/login', { email: 'nobody@club.no', password: created.body.password })).status).toBe(200);
      const check = await u.get('/api/auth/check');
      expect(check.body.teams).toEqual([]);
      expect(check.body.landing).toBe('/');
      expect((await u.get(`/api/teams/${team2011.id}/data`)).status).toBe(403);
    });
  });
});
