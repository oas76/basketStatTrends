/** @jest-environment node */
const fs = require('fs');
const path = require('path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

describe('Recorder link in the stats navigation', () => {
  const pages = ['index.html', 'team.html', 'team-builder.html', 'games.html'];

  test.each(pages)('%s has a hidden-by-default Recorder pill inside the nav group', (page) => {
    const html = read(page);
    const navGroup = html.match(/<div class="nav-group">[\s\S]*?<\/div>/);
    expect(navGroup).toBeTruthy();
    const link = navGroup[0].match(/<a[^>]*class="[^"]*recorder-link[^"]*"[^>]*>/);
    expect(link).toBeTruthy();
    expect(link[0]).toContain('href="recorder.html"');
    expect(link[0]).toContain('nav-link');
    expect(link[0]).toContain('display:none');
  });

  test('config.js reveals .recorder-link only when the user has a team', () => {
    const js = read('config.js');
    expect(js).toMatch(/BasketTeams\.list \|\| \[\]\)\.length > 0/);
    expect(js).toContain(".recorder-link");
  });

  test('the recorder page is served and linked back to the stats app', () => {
    expect(fs.existsSync(path.join(__dirname, '..', 'recorder.html'))).toBe(true);
    expect(read('recorder.js')).toContain("window.location.href = '/'");
  });
});
