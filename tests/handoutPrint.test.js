/** @jest-environment node */
const fs = require('fs');
const path = require('path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

describe('Player handout prints as A4', () => {
  const js = read('app.js');
  const css = read('style.css');
  const printBlock = css.slice(css.indexOf('Player handout: A4 sheet'), css.indexOf('BOX SCORE PDF EXPORT'));

  test('print job injects an A4 portrait @page rule and cleans it up afterwards', () => {
    expect(js).toContain('@page { size: A4 portrait; margin: 0; }');
    expect(js).toMatch(/getElementById\('handoutPageStyle'\)\?\.remove\(\)/);
    expect(js).toMatch(/afterprint[\s\S]*cleanupHandoutPrint\(\)/);
  });

  test('prints a dedicated copy and hides the rest of the page with display:none', () => {
    expect(js).toContain("printRoot.id = 'handoutPrintRoot'");
    expect(printBlock).toMatch(/body\.print-player-handout > \*:not\(#handoutPrintRoot\)\s*\{\s*display: none !important/);
  });

  test('sheet is 210mm wide, one 296mm page tall, and keeps the desktop grids on paper', () => {
    expect(printBlock).toContain('width: 210mm');
    expect(printBlock).toContain('min-height: 296mm');
    expect(printBlock).toMatch(/player-handout-summary-grid\s*\{\s*grid-template-columns: repeat\(4/);
    expect(printBlock).toMatch(/player-handout-two-column\s*\{\s*grid-template-columns: repeat\(2/);
    expect(printBlock).toMatch(/ai-handout-visual-grid\s*\{\s*grid-template-columns: repeat\(4/);
  });

  test('on-screen preview has A4 proportions', () => {
    expect(printBlock).toContain('max-width: 210mm');
    expect(printBlock).toContain('aspect-ratio: 210 / 297');
  });
});
