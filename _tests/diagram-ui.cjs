const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:4000';
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['clipboard-read', 'clipboard-write'] });
    await context.route('https://utteranc.es/client.js', route => route.fulfill({ contentType: 'text/javascript', body: '' }));
    const page = await context.newPage();
    const url = base + '/aws-backend/part-06/02-cache-aside/';
    await page.goto(url);
    await page.waitForFunction(() => document.querySelectorAll('figure[data-diagram="ready"]').length === 2);
    const figure = page.locator('figure.diagram').first();
    await figure.locator('summary').click();
    const source = await figure.locator('code').textContent();
    await figure.getByRole('button', { name: '코드 복사' }).click();
    await page.waitForFunction(() => document.querySelector('.diagram-source button').textContent === '복사 완료');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), source);
    await figure.locator('summary').click();
    const open = figure.getByRole('button', { name: '크게 보기' });
    await open.click();
    const dialog = page.locator('dialog');
    assert(await dialog.isVisible());
    assert.equal(await page.locator('[id]').evaluateAll(es => es.length - new Set(es.map(e => e.id)).size), 0, 'Duplicate SVG IDs');
    const before = await dialog.locator('svg').evaluate(e => e.getBoundingClientRect().width);
    await dialog.getByRole('button', { name: '확대', exact: true }).click();
    assert(await dialog.locator('svg').evaluate(e => e.getBoundingClientRect().width) > before);
    await dialog.getByRole('button', { name: '축소', exact: true }).click();
    const scroll = dialog.locator('.diagram-scroll');
    await scroll.evaluate(e => e.scrollLeft = e.scrollWidth);
    assert(await scroll.evaluate(e => e.scrollLeft) > 0, 'Cannot pan enlarged diagram');
    assert(await dialog.locator('svg path, svg line').count() > 0);
    await page.keyboard.press('Escape');
    assert(!await dialog.isVisible());
    assert(await open.evaluate(e => e === document.activeElement));
    await page.locator('#theme').click();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
    await open.click();
    await dialog.getByRole('button', { name: '닫기', exact: true }).click();
    assert(!await dialog.isVisible());
    // Series pages use the page layout, so verify copy and flowchart markers there too.
    await page.goto(base + '/mysql-performance/');
    await page.waitForFunction(() => document.querySelector('figure[data-diagram="ready"]'));
    await page.locator('.diagram-source summary').click();
    const pageSource = await page.locator('.diagram-source code').textContent();
    await page.getByRole('button', { name: '코드 복사' }).first().click();
    await page.waitForFunction(() => document.querySelector('.diagram-source button').textContent === '복사 완료');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), pageSource);
    await page.getByRole('button', { name: '크게 보기' }).click();
    assert.equal(await page.locator('[id]').evaluateAll(es => es.length - new Set(es.map(e => e.id)).size), 0);
    const markers = await page.locator('figure.diagram svg .marker').evaluateAll(es => es.map(e => e.getAttribute('d')));
    assert(markers.length > 0, 'Missing flowchart arrows');
    assert.deepEqual(await dialog.locator('svg .marker').evaluateAll(es => es.map(e => e.getAttribute('d'))), markers);
    await page.keyboard.press('Escape');
    await page.goto(url);
    // A failed library download must leave readable, copyable source code.
    await context.route('**/mermaid-13.0.0.min.js', route => route.fulfill({ contentType: 'text/javascript', body: '' }));
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll('figure[data-diagram="error"]').length === 2);
    assert.equal(await page.locator('figure.diagram details[open]').count(), 2);
    assert.equal(await page.locator('figure.diagram code').first().textContent(), source);
    await context.unroute('**/mermaid-13.0.0.min.js');
    // Invalid Mermaid must not prevent the next diagram from rendering.
    await context.route(url, async route => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replace('class="language-mermaid">sequenceDiagram', 'class="language-mermaid">invalidDiagram') });
    });
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll('figure[data-diagram="ready"]').length === 1 && document.querySelectorAll('figure[data-diagram="error"]').length === 1);
    assert.equal(await page.locator('figure[data-diagram="error"] details[open]').count(), 1);
    assert.equal(await page.locator('body > div[id^="djournal-diagram"]').count(), 0, 'Orphaned error SVG');
    await context.close();
    console.log('PASS: source copy, mobile pan, enlarge/zoom/close, unique IDs, focus, dark mode, missing-library fallback, invalid-source isolation');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
