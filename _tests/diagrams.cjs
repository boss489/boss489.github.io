// Run with Playwright available: node _tests/diagrams.cjs <Jekyll output> <preview URL>.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const site = process.argv[2] || '_site';
const base = process.argv[3] || 'http://127.0.0.1:4000';
const output = process.env.DIAGRAM_REPORT || '/tmp/diagram-report.json';
const widths = [360, 390, 430, 768, 1440, 1920];
function pages(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const file = path.join(dir, e.name);
    if (e.isDirectory()) return pages(file);
    if (!file.endsWith('.html')) return [];
    const html = fs.readFileSync(file, 'utf8');
    const count = (html.match(/class="language-mermaid"/g) || []).length;
    return count ? [{ url: '/' + path.relative(site, file).replace(/index\.html$/, ''), count }] : [];
  });
}
(async () => {
  const targets = pages(site), results = [], failures = [];
  assert(targets.length, 'No diagram pages found');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    await Promise.all(Array.from({ length: 3 }, async () => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      // Avoid rate limiting the external comment API during the full-page crawl.
      await context.route('https://utteranc.es/client.js', route => route.fulfill({ contentType: 'text/javascript', body: '' }));
      const page = await context.newPage();
      let errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', m => { if (m.type() === 'error' && m.text().includes('Diagram render failed')) errors.push(m.text()); });
      for (;;) {
        const target = targets.shift(); if (!target) break;
        errors = [];
        try {
          const response = await page.goto(base + target.url, { waitUntil: 'domcontentloaded' });
          assert.equal(response.status(), 200);
          await page.waitForFunction(n => document.querySelectorAll('figure[data-diagram="ready"],figure[data-diagram="error"]').length === n, target.count, { timeout: 30000 });
          assert.equal(await page.locator('figure[data-diagram="error"]').count(), 0, errors.join('\n'));
          const geometry = await page.locator('figure.diagram svg').evaluateAll(svgs => svgs.map((svg, index) => {
            const bounds = svg.getBoundingClientRect();
            const texts = [...svg.querySelectorAll('text')].filter(t => t.textContent.trim()).map(t => ({ text: t.textContent, r: t.getBoundingClientRect(), fill: getComputedStyle(t).fill }));
            const clipped = texts.filter(({ r }) => r.left < bounds.left - 2 || r.right > bounds.right + 2 || r.top < bounds.top - 2 || r.bottom > bounds.bottom + 2).map(t => t.text);
            const overlaps = [];
            texts.forEach((a, i) => texts.slice(i + 1).forEach(b => {
              const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
              const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
              if (w > 3 && h > 3) overlaps.push([a.text, b.text]);
            }));
            return { index, clipped, overlaps, width: svg.viewBox.baseVal.width, height: svg.viewBox.baseVal.height };
          }));
          assert(geometry.every(g => !g.clipped.length && !g.overlaps.length), 'Clipped or overlapping labels: ' + JSON.stringify(geometry));
          for (const width of widths) {
            await page.setViewportSize({ width, height: 1000 });
            for (const theme of ['light', 'dark']) {
              await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme);
              const layout = await page.evaluate(() => ({ width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth, diagrams: [...document.querySelectorAll('figure.diagram')].map(f => ({ width: f.clientWidth, source: f.querySelector('code')?.textContent.length, svg: f.querySelector('svg')?.getBoundingClientRect().width })) }));
              if (width === widths[0]) {
                const colors = await page.locator('figure.diagram').evaluateAll(figures => {
                  const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
                  function luminance(color) {
                    c.fillStyle = color; c.fillRect(0, 0, 1, 1);
                    const rgb = [...c.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; });
                    return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722;
                  }
                  return figures.flatMap(f => [...f.querySelectorAll('svg text')].filter(t => t.textContent.trim()).map(t => {
                    const style = getComputedStyle(t), fg = luminance(style.fill);
                    const backgrounds = ['--bg', '--tint', '--orange-bg'].map(v => luminance(getComputedStyle(f).getPropertyValue(v)));
                    const ratio = Math.min(...backgrounds.map(bg => (Math.max(fg, bg) + .05) / (Math.min(fg, bg) + .05)));
                    const size = parseFloat(style.fontSize) * t.ownerSVGElement.getBoundingClientRect().width / t.ownerSVGElement.viewBox.baseVal.width;
                    return { text: t.textContent, ratio, size };
                  })).filter(t => t.ratio < 4.5 || t.size < 14);
                });
                assert.equal(colors.length, 0, `${theme} contrast/font size: ${JSON.stringify(colors)}`);
              }
              assert(layout.scroll <= layout.width + 1, `${width}/${theme}: page overflow ${layout.scroll}`);
              assert(layout.diagrams.every(d => d.width > 200 && d.source > 0 && d.svg > 0), 'Empty diagram or missing original');
            }
          }
          assert.equal(errors.length, 0, errors.join('\n'));
          results.push({ ...target, geometry });
        } catch (error) { failures.push({ ...target, error: String(error), errors }); }
        if ((results.length + failures.length) % 20 === 0) console.log(`${results.length} pages passed, ${failures.length} failed`);
      }
      await context.close();
    }));
    fs.writeFileSync(output, JSON.stringify({ results, failures }, null, 2));
    console.log(JSON.stringify({ pages: results.length, diagrams: results.reduce((n, p) => n + p.count, 0), viewportThemeChecks: results.length * 12, failures, geometryIssues: results.flatMap(p => p.geometry.filter(g => g.clipped.length || g.overlaps.length).map(g => ({ url: p.url, ...g }))) }, null, 2));
    assert.equal(failures.length, 0, `See ${output}`);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
