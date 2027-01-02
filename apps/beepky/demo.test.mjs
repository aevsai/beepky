import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";
import { chromium } from "@playwright/test";
import { dev, preview } from "astro";
import worker from './worker.mjs';

test('downloads follow the newest stable Main release with an uploaded installer for each platform', async (t) => {
  const url = 'https://beepky.app/download/';
  const releases = 'https://github.com/aevsai/beepky/releases';
  const release = version => ({
    tag_name: `editor-v${version}`,
    assets: ['aarch64.dmg', 'x64-setup.exe', 'amd64.deb'].map(suffix => ({
      name: `Beepky_${version}_${suffix}`, state: 'uploaded',
    })),
  });
  const staged = { ...release('1.0.1'), prerelease: true };
  const github = t.mock.method(globalThis, 'fetch', async () => Response.json([
    { ...release('2.0.0'), draft: true }, release('1.0.2-preview'), staged, release('1.0.0'),
  ]));
  const target = async (os, method = 'GET') => (await worker.fetch(new Request(url + os, { method }))).headers.get('location');
  assert.equal(await target('mac'), `${releases}/download/editor-v1.0.0/Beepky_1.0.0_aarch64.dmg`);
  staged.prerelease = false;
  for (const [os, suffix] of Object.entries({ mac: 'aarch64.dmg', windows: 'x64-setup.exe', linux: 'amd64.deb' })) {
    assert.equal(await target(os, 'HEAD'), `${releases}/download/editor-v1.0.1/Beepky_1.0.1_${suffix}`);
  }
  staged.assets[1].state = 'new';
  assert.equal(await target('windows'), `${releases}/download/editor-v1.0.0/Beepky_1.0.0_x64-setup.exe`);
  assert.equal((await worker.fetch(new Request(url + 'other'))).status, 404);
  assert.equal((await worker.fetch(new Request(url + 'linux', { method: 'POST' }))).status, 405);
  github.mock.mockImplementation(async () => Response.json([]));
  assert.equal(await target('linux'), releases);
});

test('updater requires signed newer builds, separates Preview and only opts Main into staged builds by header', async (t) => {
  const targets = { 'darwin/aarch64': 'aarch64.app.tar.gz', 'windows/x86_64': 'x64-setup.exe', 'linux/x86_64': 'amd64.deb' };
  const release = (version, flags = {}) => ({
    tag_name: `editor-v${version}`, ...flags,
    assets: Object.values(targets).flatMap(suffix => ['', '.sig'].map(ext => ({
      name: `${version.endsWith('-preview') ? 'Beepky-Preview' : 'Beepky'}_${version}_${suffix}${ext}`, state: 'uploaded',
    }))),
  });
  const missing = release('2.0.0');
  missing.assets = missing.assets.filter(asset => !asset.name.endsWith('.sig'));
  const releases = [release('1.0.2'), missing, release('1.0.10'), release('3.0.0', { draft: true }), release('1.1.0', { prerelease: true }), release('4.0.0-preview', { prerelease: true })];
  t.mock.method(globalThis, 'fetch', async url => url.endsWith('.sig') ? new Response('signature\n') : Response.json(releases));
  const get = (platform, version, stream = 'stable') => worker.fetch(new Request(`https://beepky.app/api/releases/update/${platform}/${version}`, {
    headers: { 'X-Beepky-Update-Stream': stream },
  }));
  for (const [platform, suffix] of Object.entries(targets)) {
    assert.deepEqual(await (await get(platform, '1.0.2')).json(), {
      version: '1.0.10', signature: 'signature',
      url: `https://github.com/aevsai/beepky/releases/download/editor-v1.0.10/Beepky_1.0.10_${suffix}`,
    });
    assert.equal((await get(platform, '1.1.0')).status, 204);
    assert.equal((await (await get(platform, '1.0.10', 'production-preview')).json()).version, '1.1.0');
  }
  const preview = await (await get('darwin/aarch64', '0.1.0-preview', 'production-preview')).json();
  assert.match(preview.url, /Beepky-Preview_4\.0\.0-preview_aarch64\.app\.tar\.gz$/);
  assert.equal((await get('darwin/x86_64', '1.0.0')).status, 404);
});

test('the editor mounts with React Fast Refresh on the Astro dev server', async (t) => {
  const server = await dev({ server: { host: '127.0.0.1', port: 0 } });
  t.after(() => server.stop());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address.port}/`);
  assert.ok(await page.getByLabel('Document text').isEditable({ timeout: 10000 }));
});

test('the welcome document is readable before JS and keeps its place when editing starts', async (t) => {
  const server = await preview({ server: { host: '127.0.0.1', port: 0 } });
  t.after(() => server.stop());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const url = `http://127.0.0.1:${server.port}/`;
  const welcome = page.getByLabel('Welcome document');
  const heading = page.getByRole('heading', { name: 'Browse a folder like a book' });
  const background = el => getComputedStyle(el).backgroundColor;
  for (const [width, colorScheme, expected] of [
    [1280, 'dark', 'rgb(21, 21, 20)'],
    [390, 'light', 'rgb(46, 52, 64)'],
  ]) {
    await page.emulateMedia({ colorScheme });
    if (width === 390) await page.addInitScript(() => {
      localStorage.setItem('workspace', JSON.stringify({ scheme: 'Dark', dark: 'nord' }));
    });
    await page.setViewportSize({ width, height: 720 });
    const { promise, resolve } = Promise.withResolvers();
    await page.route('**/*.js', async route => { await promise; await route.continue(); });
    try {
      await page.goto(url, { waitUntil: 'commit' });
      await welcome.waitFor();
      assert.equal(await page.locator('.md-page').evaluate(background), expected);
      assert.equal(await page.locator('html').evaluate(background), expected);
      assert.equal(await welcome.getByRole('link', { name: 'What is Git?' }).getAttribute('href'), '/editor/use-cases/what-is-git/');
      assert.equal(await welcome.getByRole('link', { name: 'Canvas' }).getAttribute('href'), '/editor/features/canvas/');
      assert.equal(await page.locator('[contenteditable=true]').count(), 0);
      await welcome.evaluate(async el => { await document.fonts.ready; el.scrollTop = 135; });
      const before = await heading.boundingBox();
      resolve();
      await page.getByLabel('Document text').getByRole('heading', { name: 'Beepky', exact: true }).waitFor();
      assert.equal(await welcome.count(), 0);
      assert.equal(await page.locator('.md-page').evaluate(background), expected);
      assert.deepEqual(await heading.boundingBox(), before);
    } finally {
      resolve();
      await page.unrouteAll({ behavior: 'wait' });
    }
  }
  await page.route('**/*.js', route => route.abort());
  for (const path of ['editor/features/book-view/', '#new=md', '#file=example', '#local=example']) {
    await page.goto('about:blank');
    await page.goto(url + path);
    assert.equal(await welcome.isVisible(), false);
    assert.ok(await page.locator('.web-loading').isVisible());
    assert.equal(await page.locator('html').evaluate(background), 'rgb(46, 52, 64)');
  }
});

test('the landing editor defers math and syntax highlighting until needed', async (t) => {
  const server = await preview({ server: { host: '127.0.0.1', port: 0 } });
  t.after(() => server.stop());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(`http://127.0.0.1:${server.port}/`);
  const editor = page.getByLabel('Document text');
  await editor.getByRole('heading', { name: 'Beepky', exact: true }).waitFor();
  assert.ok(await editor.isEditable());
  const bytes = await page.evaluate(async () => {
    await document.fonts.ready;
    const size = suffix => performance.getEntriesByType('resource')
      .filter(entry => entry.name.endsWith(suffix))
      .reduce((sum, entry) => sum + entry.decodedBodySize, 0);
    return { scripts: size('.js'), fonts: size('.woff2') };
  });
  // Use decoded sizes rather than machine-dependent timings or hashed filenames.
  assert.ok(bytes.scripts < 1_250_000, `Initial JS: ${bytes.scripts} bytes`);
  assert.ok(bytes.fonts < 200_000, `Initial fonts: ${bytes.fonts} bytes`);
  const source = 'Inline $x^2$\n\n$$y^2$$\n\n```js\nconst x = 1;\n```';
  await page.locator('input[type=file]:not([multiple])').setInputFiles({
    name: 'Example.md', mimeType: 'text/markdown', buffer: Buffer.from(source),
  });
  await editor.locator('.katex').nth(1).waitFor();
  assert.equal(await editor.locator('.hljs-keyword').textContent(), 'const');
  await page.getByRole('button', { name: 'File actions', exact: true }).click();
  await page.getByRole('button', { name: 'Source', exact: true }).click();
  assert.equal(await page.getByLabel('Markdown source').inputValue(), source);
});

test('a new Canvas can be arranged, connected and reopened as JSON', async (t) => {
  const server = await preview({ server: { host: '127.0.0.1', port: 0 } });
  t.after(() => server.stop());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const button = name => page.getByRole('button', { name, exact: true });
  await page.goto(`http://127.0.0.1:${server.port}/`);
  await button('File actions').click();
  await button('New canvas').click();
  assert.ok(page.url().endsWith('#new=canvas'));
  await button('More tools').click();
  await button('Add text card').click();
  await page.locator('.canvas-card').getByLabel('Card text').fill('From');
  await page.locator('.canvas-card .canvas-ink [data-hatch]').waitFor();
  await button('Done').click();
  await button('Green').click();
  assert.equal(await page.locator('.canvas-inline').count(), 0);
  const sketch = button('Sketch style');
  const ink = button('From').locator('.canvas-ink');
  await ink.waitFor();
  assert.equal(await ink.locator('path').count(), 2); // hatching and outline
  const outline = () => ink.locator('path').last().getAttribute('d');
  const stroke = await outline();
  const start = await button('From').boundingBox();
  assert.equal((await ink.boundingBox()).width, start.width);
  assert.ok(start.width < 120 && start.height < 80);
  const x = start.x + start.width / 2, y = start.y + start.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 250, y + 100, { steps: 4 });
  await page.mouse.up();
  assert.equal((await button('From').boundingBox()).x, start.x - 250);
  await button('More tools').click();
  await button('Add link').click();
  await page.locator('.canvas-card').getByLabel('Web address').fill('https://example.org');
  await page.keyboard.press('Enter');
  await button('Connect').click();
  await button('From').click();
  await button('Connection').waitFor();
  const line = button('Connection').locator('g > path').last();
  const curve = await line.getAttribute('d');
  assert.equal(await outline(), stroke);
  await sketch.click();
  assert.equal(await ink.count(), 0);
  assert.notEqual(await line.getAttribute('d'), curve);
  await sketch.click();
  assert.equal(await outline(), stroke);
  assert.equal(await line.getAttribute('d'), curve);
  await button('File actions').click();
  await button('Source').click();
  const { nodes, edges } = JSON.parse(await page.getByLabel('Canvas source').inputValue());
  assert.equal(nodes[0].text, 'From');
  assert.equal(nodes[1].url, 'https://example.org');
  assert.equal(edges[0].fromNode, nodes[1].id);
  assert.equal(edges[0].toNode, nodes[0].id);
  await button('Editor').click();
  await button('From').waitFor();

  // Changing the writing space restyles the board, not the saved geometry.
  const choose = async (label, name) => {
    await page.getByRole('combobox', { name: label, exact: true }).click();
    await page.getByRole('option', { name, exact: true }).click();
  };
  const card = page.locator('.canvas-card[data-type=text]');
  const before = await card.boundingBox();
  await button('File actions').click();
  await button('Settings').click();
  await button('Writing space').click();
  for (const [style, font, line] of [
    ['Editorial', 'Source Serif 4', '28px'],
    ['Handwritten', 'Shantell Sans', '26px'],
    ['Technical', 'Geist Mono', '23px'],
  ]) {
    await choose('Writing style', style);
    const css = await card.evaluate(el => {
      const { fontFamily, lineHeight } = getComputedStyle(el);
      return { fontFamily, lineHeight };
    });
    assert.ok(css.fontFamily.includes(font), css.fontFamily);
    assert.equal(css.lineHeight, line);
  }
  assert.equal(await page.getByRole('combobox', { name: 'Space theme' }).count(), 0);
  await choose('Accent color', 'Teal');
  await button('Close settings').click();
  const theme = button('Blueprint canvas theme');
  const paper = selector => page.locator(selector).evaluate(el => getComputedStyle(el).backgroundColor);
  await theme.click();
  assert.equal(await theme.getAttribute('aria-pressed'), 'true');
  assert.equal(await outline(), stroke);
  assert.deepEqual(await card.boundingBox(), before);
  for (const [colorScheme, color] of [['dark', 'rgb(0, 0, 0)'], ['light', 'rgb(16, 69, 128)']]) {
    await page.emulateMedia({ colorScheme });
    await page.locator(colorScheme === 'dark' ? 'html.dark' : 'html:not(.dark)').waitFor();
    assert.equal(await paper('.canvas-stage'), color);
    assert.notEqual(await paper('.md-page'), color);
    const header = page.locator('.md-page > header');
    assert.equal(await paper('.md-page > header'), 'rgba(0, 0, 0, 0)');
    assert.equal(await header.evaluate(el => getComputedStyle(el).backgroundImage), 'none');
    assert.ok(await header.evaluate(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      const stack = document.elementsFromPoint(x + width / 2, y + height / 2);
      return stack.indexOf(el) >= 0 && stack.indexOf(el) < stack.indexOf(document.querySelector('.canvas-stage'));
    }), 'The live canvas extends behind the title bar');
    const title = await page.locator('.md-page > header > strong').evaluate(el => {
      const { color, fontFamily } = getComputedStyle(el);
      return { color, fontFamily };
    });
    assert.match(title.fontFamily, /Geist Mono/);
    assert.equal(title.color, colorScheme === 'dark' ? 'rgb(250, 250, 250)' : 'rgb(243, 251, 255)');
    assert.match(await page.locator('.canvas-stage').evaluate(el => getComputedStyle(el).backgroundImage), /linear-gradient/);
  }
  await button('File actions').click();
  await button('Source').click();
  assert.equal(await page.locator('[data-blueprint]').count(), 0);
  assert.equal(await paper('.md-page > header'), 'rgba(0, 0, 0, 0)');
  assert.deepEqual(JSON.parse(await page.getByLabel('Canvas source').inputValue()), { nodes, edges });
  await button('Editor').click();
  assert.equal(await theme.getAttribute('aria-pressed'), 'true');
  await theme.click();
  assert.equal(await paper('.canvas-stage'), await paper('.md-page'));
  assert.equal(await page.locator('.canvas-card[data-type=link] .canvas-caption span').evaluate(el => getComputedStyle(el).textDecorationColor), 'rgb(117, 217, 220)');
  await button('From').dblclick();
  assert.match(await page.getByLabel('Card text').evaluate(el => getComputedStyle(el).fontFamily), /Geist Mono/);
  await page.keyboard.press('Escape');
  await button('Connection').dblclick();
  await page.locator('.canvas-plane').getByLabel('Label', { exact: true }).fill('Go');
  await page.keyboard.press('Enter');
  await button('Go').waitFor();
  await theme.click();
  await button('More tools').click();
  await button('Add file').click();
  const file = page.locator('.canvas-card[data-type=file]');
  const path = file.getByLabel('File path from location root');
  await path.fill('Test2');
  await page.keyboard.press('Enter');
  await file.locator('[data-hatch]').waitFor();
  const caption = await file.locator('.canvas-caption span').boundingBox();
  await file.getByText('Test2').dblclick();
  const input = await path.boundingBox();
  assert.equal(input.x, caption.x);
  assert.equal(input.y, caption.y);
  await path.fill('Test2.md');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  assert.equal(await button('Red').getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Escape');
  await button('Test2.md').waitFor();
  await button('From').dblclick();
  const markdown = '# Trip / Plan\n\n**Bring** [maps](https://example.org)\n\n- One\n- Two';
  await page.getByLabel('Card text').fill(markdown);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.md-page > header > strong').innerText(), 'Trip Plan.canvas');
  await card.locator('h1').waitFor();
  assert.equal(await card.locator('strong').innerText(), 'Bring');
  assert.equal(await card.locator('li').count(), 2);
  assert.equal(await card.locator('a').evaluate(el => getComputedStyle(el).textDecorationColor), 'rgb(117, 217, 220)');
  assert.match(await card.locator('p').first().evaluate(el => getComputedStyle(el).fontFamily), /Geist Mono/);
  assert.equal(await card.locator('p').first().evaluate(el => getComputedStyle(el).lineHeight), '23px');
  const overflow = await card.locator('.canvas-caption').evaluate(el => [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight]);
  assert.deepEqual(overflow, [0, 0]);
  await card.locator('h1').dblclick({ position: { x: 8, y: 12 } });
  assert.equal(await page.getByLabel('Card text').inputValue(), markdown);
  await page.keyboard.press('Escape');
  await button('File actions').click();
  await button('Source').click();
  assert.equal(JSON.parse(await page.getByLabel('Canvas source').inputValue()).nodes[0].text, markdown);

  // Standalone T labels have separate inline, measurement, plain and Markdown surfaces.
  await button('Editor').click();
  const stage = page.locator('.canvas-stage');
  const label = stage.locator('[data-shape="text"]');
  const family = el => el.evaluate(node => getComputedStyle(node).fontFamily);
  await stage.focus();
  await page.keyboard.press('t');
  await stage.click({ position: { x: 350, y: 180 } });
  const inputT = label.getByLabel('Card text');
  await inputT.fill('Standalone text');
  assert.match(await family(inputT), /Geist Mono/);
  assert.equal(await family(label.locator('.canvas-measure')), await family(inputT));
  await inputT.press('Escape');
  assert.match(await family(label.locator('.canvas-caption > span')), /Geist Mono/);
  const typeface = async name => {
    await button('File actions').click();
    await button('Settings').click();
    await button('Writing space').click();
    await choose('Typeface', name);
    await button('Close settings').click();
    await page.evaluate(() => document.fonts.ready);
  };
  await typeface('Source Serif 4');
  await label.dblclick();
  await inputT.fill('# This is a test canvas');
  assert.match(await family(inputT), /Source Serif 4/);
  await inputT.press('Escape');
  assert.match(await family(label.locator('h1')), /Source Serif 4/);
  await typeface('Shantell Sans');
  assert.match(await family(label.locator('h1')), /Shantell Sans/);
  await stage.focus();
  await page.keyboard.press('t');
  await stage.click({ position: { x: 620, y: 120 } });
  await inputT.fill('Jhvjhc');
  await inputT.press('Escape');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument');
  for (const selector of ['h1', '.canvas-caption > span']) {
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: `[data-shape="text"] ${selector}` });
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    assert.match(fonts[0].familyName, /Shantell Sans/);
  }
  await cdp.detach();
  const bounds = await label.first().boundingBox();
  const heading = await label.locator('h1').boundingBox();
  assert.ok(heading.x + heading.width <= bounds.x + bounds.width);
  assert.ok(heading.y + heading.height <= bounds.y + bounds.height);
});

test('Canvas shortcuts draw, pan and erase without stealing keys from inline editing', async t => {
  const server = await preview({ server: { host: '127.0.0.1', port: 0 } });
  t.after(() => server.stop());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const button = name => page.getByRole('button', { name, exact: true });
  const press = key => page.keyboard.press(key);
  await page.goto(`http://127.0.0.1:${server.port}/#new=canvas`);
  const stage = page.locator('.canvas-stage');
  const bounds = await stage.boundingBox();
  const drag = async (x, y, dx, dy, button = 'left') => {
    await page.mouse.move(bounds.x + x, bounds.y + y);
    await page.mouse.down({ button });
    await page.mouse.move(bounds.x + x + dx, bounds.y + y + dy, { steps: 6 });
    await page.mouse.up({ button });
  };
  const card = shape => stage.locator(`[data-shape=${shape}]`);
  await press('q');
  await press('r');
  await drag(90, 160, 190, 130);
  assert.equal(await button('Rectangle').getAttribute('aria-pressed'), 'true');
  assert.equal(await card('rectangle').count(), 1);
  await press('q');
  await press('d');
  await drag(450, 160, 190, 130);
  assert.equal(await button('Selection').getAttribute('aria-pressed'), 'true');
  const selected = stage.locator('.canvas-card[aria-pressed=true]');
  const plane = () => stage.locator('.canvas-plane').evaluate(el => el.style.transform);
  const original = await plane();
  await page.mouse.move(bounds.x + 660, bounds.y + 320);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 60, bounds.y + 140, { steps: 4 });
  await stage.locator('.canvas-marquee').waitFor();
  await page.mouse.up();
  assert.equal(await plane(), original);
  assert.equal(await selected.count(), 2);
  await drag(170, 230, 15, 5);
  assert.equal((await card('rectangle').boundingBox()).x, bounds.x + 105);
  assert.equal((await card('diamond').boundingBox()).x, bounds.x + 465);
  await press('Control+z');
  await drag(170, 230, 2, 1);
  assert.equal((await card('rectangle').boundingBox()).x, bounds.x + 90);
  assert.equal(await selected.count(), 1);
  await card('diamond').click({ modifiers: ['Shift'] });
  assert.equal(await selected.count(), 2);
  await button('Red').click();
  assert.equal(await selected.evaluateAll(els => els.every(el => el.style.getPropertyValue('--card-color') === '#de5656')), true);
  await card('rectangle').click({ modifiers: ['Shift'] });
  assert.equal(await selected.count(), 1);
  await press('Control+a');
  assert.equal(await selected.count(), 2);
  await press('Delete');
  assert.equal(await stage.locator('.canvas-card').count(), 0);
  await press('Control+z');
  await press('t');
  await card('rectangle').click();
  await card('rectangle').getByLabel('Card text').fill('Start');
  await press('Escape');
  assert.equal((await card('rectangle').boundingBox()).width, 190);
  await press('a');
  // Start and finish just outside the borders, not on their DOM elements.
  await drag(289, 225, 152, 0);
  const connection = button('Connection');
  await connection.waitFor();
  await button('Orange').click();
  assert.equal(await connection.locator('g').getAttribute('stroke'), '#e48335');
  const curve = () => connection.locator('path[stroke="transparent"]').getAttribute('d');
  const before = await curve();
  await drag(550, 225, 25, 10);
  assert.notEqual(await curve(), before);
  await press('a');
  await card('diamond').click();
  await card('rectangle').hover();
  assert.equal(await stage.locator('[data-snap]').count(), 2);
  await stage.locator('.canvas-binding').waitFor();
  await card('rectangle').click();
  assert.equal(await connection.count(), 2);
  await press('Control+z');
  assert.equal(await connection.count(), 1);
  await press('o');
  await drag(90, 380, 175, 130);
  await card('ellipse').locator('[data-hatch]').waitFor();
  await press('l');
  await drag(320, 400, 180, 90);
  await press('p');
  await drag(350, 530, 190, -20);
  await press('t');
  await stage.click({ position: { x: 760, y: 440 } });
  const text = card('text').getByLabel('Card text');
  await text.fill('Hi');
  const small = await card('text').boundingBox();
  assert.ok(small.width < 50 && small.height < 40);
  await text.fill('0'.repeat(58));
  assert.equal((await card('text').boundingBox()).height, small.height);
  await text.fill('road trip');
  assert.ok((await card('text').boundingBox()).width > small.width);
  await text.fill('Hi');
  assert.deepEqual(await card('text').boundingBox(), small);
  await text.fill('road trip');
  await press('Enter');
  await text.pressSequentially('next');
  await press('Escape');
  assert.equal(await card('text').innerText(), 'road trip\nnext');
  assert.equal(await page.locator('.md-page > header > strong').innerText(), 'road trip.canvas');
  assert.ok((await card('text').boundingBox()).height > small.height);
  await button('Red').click();
  assert.equal(await card('text').evaluate(el => getComputedStyle(el).color), 'rgb(222, 86, 86)');
  await press('n');
  await stage.click({ position: { x: 800, y: 215 } });
  const sticky = card('note').locator('.sticky-sheet');
  await sticky.getByLabel('Card text').fill('**note**');
  const paper = () => sticky.evaluate(el => {
    const { backgroundColor, color, boxShadow, rotate, height, width } = getComputedStyle(el);
    const tape = getComputedStyle(el, '::before');
    return { backgroundColor, color, boxShadow, rotate, height, width, tape: tape.content };
  });
  const yellow = await paper();
  assert.equal(yellow.height, yellow.width);
  assert.notEqual(yellow.boxShadow, 'none');
  assert.notEqual(yellow.rotate, 'none');
  assert.equal(yellow.tape, '""');
  assert.equal(await card('note').locator('.canvas-ink').count(), 0);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.locator('html.dark').waitFor();
  const dimYellow = await paper();
  assert.notEqual(dimYellow.backgroundColor, yellow.backgroundColor);
  assert.equal(dimYellow.color, yellow.color);
  assert.equal(await sticky.locator('textarea').evaluate(el => getComputedStyle(el).color), yellow.color);
  await button('Purple').click();
  const purple = await paper();
  assert.notEqual(purple.backgroundColor, dimYellow.backgroundColor);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.locator('html:not(.dark)').waitFor();
  assert.notEqual((await paper()).backgroundColor, purple.backgroundColor);
  assert.equal((await paper()).color, purple.color);
  await stage.click({ position: { x: 30, y: 320 } });
  await button('Sketch style').click();
  assert.equal(await sticky.locator('strong').innerText(), 'note');
  assert.equal((await paper()).rotate, yellow.rotate);
  await button('Sketch style').click();
  assert.equal(await stage.locator('textarea').count(), 0);
  await press('v');
  await page.keyboard.down('Space');
  await drag(170, 230, 35, 10);
  await page.keyboard.up('Space');
  await drag(170, 230, 10, 5, 'middle');
  await press('h');
  await drag(170, 230, 10, 5);
  assert.equal((await card('ellipse').boundingBox()).x, bounds.x + 145);
  await press('e');
  await card('diamond').click();
  assert.equal(await card('diamond').count(), 0);
  assert.equal(await button('Connection').count(), 0);
  await press('Control+z');
  await button('Connection').waitFor();
  await button('File actions').click();
  await button('Source').click();
  const { nodes, edges } = JSON.parse(await page.getByLabel('Canvas source').inputValue());
  assert.deepEqual(nodes.map(n => n.beepkyShape), ['rectangle', 'diamond', 'ellipse', 'line', 'draw', 'text', 'note']);
  assert.ok(nodes[4].beepkyPoints.length > 2);
  assert.equal(edges[0].fromNode, nodes[0].id);
  assert.equal(edges[0].toNode, nodes[1].id);
  assert.equal(edges[0].color, '2');
  assert.equal(nodes[5].color, '1');
  await button('Editor').click();
  await card('draw').waitFor();
  assert.deepEqual(errors, []);
});

test('Canvas text hugs the content up to a reading width unless sized by hand', async t => {
  const server = await preview({ server: { host: '127.0.0.1', port: 0 } });
  t.after(() => server.stop());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await page.goto(`http://127.0.0.1:${server.port}/#new=canvas`);
  const stage = page.locator('.canvas-stage');
  const card = stage.locator('.canvas-card');
  const input = card.getByLabel('Card text');
  const size = () => card.evaluate(el => [el.offsetWidth, el.offsetHeight]);
  await stage.focus();
  await page.keyboard.press('r');
  await stage.click({ position: { x: 400, y: 300 } });
  await card.dblclick();
  await input.fill('Hi');
  const small = await size();
  assert.ok(small[0] < 80 && small[1] < 80);
  await input.fill('0'.repeat(58));
  assert.equal((await size())[1], small[1]);
  const paragraph = 'A longer paragraph should wrap naturally without needing to scroll. '.repeat(5);
  await input.fill(paragraph);
  const [width, height] = await size();
  assert.ok(height > small[1] * 2);
  await input.fill(paragraph.repeat(2));
  assert.equal((await size())[0], width);
  assert.ok((await size())[1] > height);
  await input.press('Escape');
  assert.ok(Math.abs((await size())[0] - width) <= 1);
  assert.ok(await card.locator('.canvas-caption').evaluate(el => el.scrollHeight <= el.clientHeight));
  await card.dblclick();
  await input.fill('Hi');
  await input.press('Escape');
  assert.deepEqual(await size(), small);
  const handle = await card.locator('.canvas-resize').boundingBox();
  await page.mouse.move(handle.x + 9, handle.y + 9);
  await page.mouse.down();
  await page.mouse.move(handle.x + 200, handle.y + 100, { steps: 4 });
  await page.mouse.up();
  const fixed = await size();
  assert.ok(fixed[0] > small[0]);
  await card.dblclick();
  await input.fill('**Short**');
  await input.press('Escape');
  assert.deepEqual(await size(), fixed);
});

test('Canvas properties style drawings and connections and survive reopening', async t => {
  const server = await preview({ server: { host: '127.0.0.1', port: 0 } });
  t.after(() => server.stop());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const button = name => page.getByRole('button', { name, exact: true });
  const click = name => button(name).click();
  await page.goto(`http://127.0.0.1:${server.port}/#new=canvas`);
  const stage = page.locator('.canvas-stage');
  const place = (x, y) => stage.click({ position: { x, y } });
  await click('Rectangle');
  await click('Show properties');
  await click('Thick');
  await click('Dotted');
  await click('Architect');
  await click('No fill');
  await place(340, 300);
  const rect = stage.locator('[data-shape=rectangle]').first();
  assert.equal(await rect.evaluate(el => getComputedStyle(el).borderTopStyle), 'dotted');
  assert.equal(await rect.evaluate(el => getComputedStyle(el).borderTopWidth), '4px');
  assert.equal(await rect.locator('.canvas-ink').count(), 0);
  assert.equal(await rect.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
  await click('Duplicate');
  assert.equal(await stage.locator('[data-shape=rectangle]').count(), 2);
  await click('Delete');
  await click('Ellipse');
  await place(750, 450);
  const ellipse = stage.locator('[data-shape=ellipse]');
  await ellipse.locator('[data-hatch]').waitFor();
  await click('No fill');
  assert.equal(await ellipse.locator('[data-hatch]').count(), 0);
  assert.equal(await ellipse.locator('.canvas-shape').evaluate(el => getComputedStyle(el).fill), 'rgba(0, 0, 0, 0)');
  await click('Filled');
  await ellipse.locator('[data-hatch]').waitFor();
  await click('Arrow');
  await rect.click();
  await stage.locator('[data-shape=ellipse]').click();
  const edge = button('Connection');
  const path = () => edge.first().locator('path[stroke="transparent"]').getAttribute('d');
  await click('Straight');
  assert.match(await path(), /L/);
  await click('Elbow');
  assert.match(await path(), /H.*V/);
  await click('Curved');
  assert.match(await path(), /C/);
  await click('Thick');
  await click('Dashed');
  await click('Cartoonist');
  await click('Start arrowhead');
  await click('End arrowhead');
  const stroke = edge.locator('g');
  assert.equal(await stroke.getAttribute('stroke-dasharray'), '7 5');
  assert.equal(await stroke.getAttribute('stroke-width'), '4');
  assert.ok(await stroke.getAttribute('marker-start'));
  assert.equal(await stroke.getAttribute('marker-end'), null);
  await page.getByLabel('Custom stroke color').fill('#ad54cc');
  await page.getByRole('slider', { name: 'Opacity' }).fill('63');
  await click('Send to back');
  assert.equal(await edge.evaluate(el => el.ownerSVGElement.style.zIndex), '0');
  await click('Bring forward');
  assert.equal(await edge.evaluate(el => el.ownerSVGElement.style.zIndex), '2');
  await click('Add link to selection');
  await page.getByLabel('Selection link').fill('https://example.org/diagram');
  await click('Apply link');
  await button('Open').waitFor();
  await click('Edit line');
  const handle = await stage.locator('.canvas-bend').boundingBox();
  await page.mouse.move(handle.x + 9, handle.y + 9);
  await page.mouse.down();
  await page.mouse.move(handle.x + 9, handle.y + 72, {steps: 4});
  await page.mouse.up();
  const adjusted = await path();
  assert.match(adjusted, /Q/);
  await rect.click();
  await ellipse.click({ modifiers: ['Shift'] });
  await page.keyboard.press('ControlOrMeta+c');
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+v');
  assert.equal(await stage.locator('.canvas-card[aria-pressed=true]').count(), 2);
  assert.equal(await edge.count(), 2);
  await click('Undo');
  assert.equal(await edge.count(), 1);
  await click('Redo');
  await click('File actions');
  await click('Source');
  const { nodes, edges: [e, copy] } = JSON.parse(await page.getByLabel('Canvas source').inputValue());
  assert.equal(nodes.length, 4);
  assert.equal(nodes[2].beepkyFill, false);
  assert.equal(nodes[2].x, nodes[0].x + 16);
  assert.notEqual(copy.id, e.id);
  assert.equal(copy.fromNode, nodes[2].id);
  assert.equal(copy.toNode, nodes[3].id);
  assert.equal(nodes[0].beepkyRoughness, 0);
  assert.equal(e.fromEnd, 'arrow');
  assert.equal(e.toEnd, 'none');
  assert.equal(e.color, '#ad54cc');
  assert.equal(e.beepkyRoughness, 2);
  assert.equal(e.beepkyLink, 'https://example.org/diagram');
  assert.equal(e.beepkyOpacity, 63);
  assert.equal(e.beepkyLayer, 1);
  await click('Editor');
  assert.equal(await path(), adjusted);
  assert.equal(await edge.first().evaluate(el => getComputedStyle(el.ownerSVGElement).opacity), '0.63');
  await stage.locator('[data-shape=rectangle]').last().dblclick();
  await page.keyboard.press('ControlOrMeta+v');
  assert.equal(JSON.parse(await stage.getByLabel('Card text').inputValue()).nodes.length, 2);
  assert.equal(await stage.locator('.canvas-card').count(), 4);
  assert.deepEqual(errors, []);
});

test("the homepage edits local documents, protects external changes and shares only a snapshot", async (t) => {
  const server = await preview({ server: { host: "127.0.0.1", port: 0 } });
  t.after(() => server.stop());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ permissions: ['clipboard-read', 'clipboard-write'] });
  const url = `http://127.0.0.1:${server.port}/`;
  page.setDefaultTimeout(5000);
  const errors = [], sent = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', request => {
    if (!request.url().startsWith('blob:') && (!request.url().startsWith(url) || request.method() !== 'GET')) sent.push(request.url());
  });
  await page.goto(url);
  const button = name => page.getByRole('button', { name, exact: true });
  await page.getByRole('heading', { name: 'Beepky', exact: true }).waitFor();
  await page.locator('.md-prose img[alt="Beepky"]').evaluate(img => img.decode());
  assert.equal(await page.locator('.md-tools img').count(), 0);
  const nav = page.getByRole('navigation', { name: 'Locations' });
  const row = name => nav.getByRole('button', { name, exact: true });
  const mark = row('Collapse Beepky');
  assert.equal(await mark.locator('img').getAttribute('src'), '/beepky.png');
  await nav.locator('.md-location-card [aria-current="page"]').waitFor();
  assert.equal(await row('Beepky').getAttribute('aria-current'), 'page');
  assert.equal(await row('README.md').count(), 0);
  assert.equal(await page.locator('.md-path strong').innerText(), 'README.md');
  await nav.locator('.md-group').getByRole('button', { name: 'Add location' }).waitFor();
  await row('Collapse Beepky').click();
  assert.equal(await row('Use cases').count(), 0);
  await row('Expand Beepky').click();
  await row('Local folders').waitFor();
  await row('Documentation as code').waitFor();
  assert.equal(await row('Features').getAttribute('title'), null);
  assert.equal(await row('Local folders').getAttribute('title'), null);
  await row('Local folders').locator('.md-page-icon').waitFor();
  const labelX = name => row(name).locator('> span').evaluate(el => el.getBoundingClientRect().left);
  assert.equal(await labelX('Local folders'), await labelX('Documentation as code'));
  const folder = await row('Collapse Features').boundingBox();
  assert.ok(await row('Local folders').evaluate((row, center) => {
    const branch = row.closest('.md-branch');
    const box = branch.getBoundingClientRect();
    const guide = getComputedStyle(branch, '::after');
    return guide.width === '1px' && Math.abs(parseFloat(guide.height) - box.height) < 1 &&
      Math.abs(box.left + parseFloat(guide.left) - center) < 1;
  }, folder.x + folder.width / 2), 'One continuous guide lines up with the folder icon');
  const sticky = page.getByRole('complementary', { name: 'GitHub sticky' });
  await sticky.waitFor();
  assert.ok(await sticky.evaluate(el => el.getBoundingClientRect().left > document.querySelector('.rich-editor').getBoundingClientRect().right));
  const start = await sticky.boundingBox();
  await button('Move sticky').press('ArrowLeft');
  assert.equal(Math.round((await sticky.boundingBox()).x - start.x), -12);
  await button('Unpin sticky').click();
  await button('Pin sticky').click();
  assert.equal(await page.evaluate(() => Object.keys(localStorage).some(key => key.startsWith('beepky.note.'))), false);
  const site = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent());
  assert.equal(site.url, 'https://beepky.app/');
  assert.deepEqual(site.mainEntity.downloadUrl, ['mac', 'windows', 'linux'].map(os => `https://beepky.app/download/${os}`));
  assert.deepEqual(site.mainEntity.operatingSystem, ['macOS', 'Windows', 'Linux']);
  assert.equal(site.mainEntity.image, 'https://beepky.app/og.png');
  for (const width of [1280, 768, 390, 320, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await button(width < 760 ? 'Show locations' : 'Hide locations').waitFor();
    assert.ok(await page.getByLabel('Document text').isVisible());
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    assert.ok(await button('Share').isVisible());
    if (width < 760) assert.ok(await sticky.evaluate(el => el.getBoundingClientRect().top >= document.querySelector('.rich-editor').getBoundingClientRect().bottom));
  }
  await row('Collapse Features').click();
  await row('View options').click();
  const titles = row('Documentation view');
  assert.equal(await titles.getAttribute('aria-pressed'), 'true');
  await row('Documentation as code').waitFor();
  await titles.click();
  await page.reload();
  await row('View options').click();
  assert.equal(await titles.getAttribute('aria-pressed'), 'false');
  await page.keyboard.press('Escape');
  await row('Expand Features').waitFor();
  await row('documentation-as-code.md').click();
  await page.getByRole('heading', { name: 'Documentation as code', exact: true }).waitFor();
  await button('Move sticky').press('ArrowLeft');
  const moved = await sticky.boundingBox();
  await page.getByText('Git repository', { exact: true }).click();
  await page.getByRole('heading', { name: 'What is Git?', exact: true }).waitFor();
  assert.equal(await row('what-is-git.md').getAttribute('aria-current'), 'page');
  assert.deepEqual(await sticky.boundingBox(), moved);
  const gitUrl = url + 'editor/use-cases/what-is-git/';
  assert.equal(page.url(), gitUrl);
  await page.goBack();
  await page.getByRole('heading', { name: 'Documentation as code', exact: true }).waitFor();
  assert.equal(page.url(), url + 'editor/use-cases/documentation-as-code/');
  await page.goForward();
  await page.getByRole('heading', { name: 'What is Git?', exact: true }).waitFor();
  assert.equal(page.url(), gitUrl);
  await row('Collapse Use cases').click();
  assert.equal(await row('what-is-git.md').count(), 0);
  await row('Beepky').click();
  await page.getByRole('heading', { name: 'Beepky', exact: true }).waitFor();
  assert.equal(page.url(), url);
  const readme = page.locator('.md-prose');
  await readme.getByRole('heading', { name: 'Features' }).waitFor();
  const repo = 'https://github.com/aevsai/beepky';
  await page.context().route(repo, route => route.fulfill({ body: 'GitHub' }));
  const popup = page.waitForEvent('popup');
  await sticky.getByRole('link', { name: 'Star Beepky on GitHub' }).click();
  const github = await popup;
  assert.equal(github.url(), repo);
  await github.close();
  await button('Dismiss GitHub sticky').click();
  await sticky.waitFor({ state: 'detached' });
  await readme.getByText('What is Git?', { exact: true }).click();
  await page.waitForURL(gitUrl);
  await sticky.waitFor({ state: 'detached' });
  await page.goBack();
  await page.getByRole('heading', { name: 'Beepky', exact: true }).waitFor();
  await button('Download Beepky').click();
  await page.getByRole('dialog', { name: 'Download Beepky' }).waitFor();
  await page.keyboard.press('Escape');
  // Use Chromium's own file handles and writable streams; replace only the OS picker.
  await page.evaluate(async () => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('Private folder', { create: true });
    const docs = await root.getDirectoryHandle('Notes', { create: true });
    const file = await docs.getFileHandle('Résumé.md', { create: true });
    window.writeFile = async text => {
      const stream = await file.createWritable();
      await stream.write(text);
      await stream.close();
    };
    await window.writeFile('# Original');
    const board = await (await root.getFileHandle('01-test.canvas', { create: true })).createWritable();
    const node = { type: 'text', x: 0, y: 0, width: 200, height: 100 };
    await board.write(JSON.stringify({ nodes: [
      { ...node, id: 'a', beepkyShape: 'note', text: 'Sticky' },
      { ...node, id: 'b', beepkyShape: 'text', text: '# Route / Map\nDay 1' },
    ] }));
    await board.close();
    await root.getFileHandle('other.csv', { create: true });
    await root.getFileHandle('ignore.exe', { create: true });
    window.showDirectoryPicker = async () => root;
    window.showOpenFilePicker = async () => { throw new DOMException('Canceled', 'AbortError'); };
    window.showSaveFilePicker = async () => root.getFileHandle('New.md', { create: true });
    window.readFile = async () => (await file.getFile()).text();
    window.readNew = async () => (await (await root.getFileHandle('New.md')).getFile()).text();
  });
  await button('File actions').click();
  await button('Open file').click();
  assert.equal(await page.getByRole('alert').count(), 0);
  await button('New document').click();
  await page.getByLabel('Document text').fill('Browser draft');
  await page.keyboard.press('Control+s');
  await page.getByText('Saved to disk').waitFor();
  assert.equal(await page.evaluate(() => window.readNew()), 'Browser draft');
  await button('Add location').click();
  await button('Add location').click();
  assert.equal(await button('Private folder').count(), 1);
  await row('01-test.canvas').waitFor();
  await row('View options').click();
  await titles.click();
  await row('Route / Map').waitFor();
  await row('View options').click();
  await titles.click();
  await page.keyboard.press('Escape');
  await row('01-test.canvas').waitFor();
  assert.ok(await row('Beepky').isVisible());
  await button('New document').click();
  await page.getByLabel('Document text').fill('New local page');
  await page.evaluate(() => {
    window.showSaveFilePicker = ({ startIn }) => startIn.getFileHandle('Local.md', { create: true });
  });
  await button('Save').click();
  assert.equal(await button('Local.md').getAttribute('aria-current'), 'page');
  await button('Notes').click();
  assert.equal(await button('ignore.exe').count(), 0);
  await button('Résumé.md').click();
  await page.getByRole('heading', { name: 'Original' }).waitFor();
  const localUrl = page.url();
  assert.match(new URL(localUrl).hash, /^#local=[a-f0-9-]+$/);
  assert.doesNotMatch(await page.evaluate(() => JSON.stringify(history.state)), /Private folder|Résumé|Original/);
  await page.goBack();
  await page.locator('.md-path strong').filter({ hasText: 'Local.md' }).waitFor();
  await page.goForward();
  await page.getByRole('heading', { name: 'Original' }).waitFor();
  assert.equal(page.url(), localUrl);
  await page.evaluate(() => {
    window.picks = [];
    window.showSaveFilePicker = async ({ startIn, suggestedName }) => {
      window.picks.push([startIn?.name, suggestedName]);
      throw new DOMException('Canceled', 'AbortError');
    };
  });
  await page.keyboard.press('Control+Shift+s');
  await page.waitForFunction(() => window.picks.length === 1);
  await button('New document').click();
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => window.picks.length === 2);
  await button('File actions').click();
  await button('New CSV').click();
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => window.picks.length === 3);
  await button('Notes').click();
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => window.picks.length === 4);
  assert.deepEqual(await page.evaluate(() => window.picks), [
    ['Résumé.md', 'Résumé.md'], ['Résumé.md', 'Untitled.md'], ['Résumé.md', 'Untitled.csv'],
    ['Notes', 'Untitled.csv'],
  ]);
  await button('Expand Notes').click();
  await button('Résumé.md').click();
  await page.getByRole('heading', { name: 'Original' }).waitFor();
  await button('File actions').click();
  await button('Source').click();
  const source = page.getByLabel('Markdown source');
  await source.fill('# Saved');
  await page.evaluate(async () => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('Second', { create: true });
    const docs = await root.getDirectoryHandle('Notes', { create: true });
    await docs.getFileHandle('Résumé.md', { create: true });
    window.showDirectoryPicker = async () => root;
  });
  await button('Add location').click();
  await row('Expand Notes').click();
  await row('Résumé.md').nth(1).waitFor();
  assert.equal(await nav.getByTitle('Private folder/Notes/Résumé.md').getAttribute('aria-current'), 'page');
  assert.equal(await nav.getByTitle('Second/Notes/Résumé.md').getAttribute('aria-current'), null);
  const firstLocation = nav.locator('.md-location-card [data-nav-item]').first();
  await row('Private folder').dragTo(row('Second'));
  assert.equal(await firstLocation.innerText(), 'Private folder');
  await row('Private folder').dragTo(row('Second'));
  assert.equal(await firstLocation.innerText(), 'Second');
  assert.equal(await source.inputValue(), '# Saved');
  await row('Location settings for Second').click();
  await button('Disconnect Second').click();
  assert.equal(await button('Second').count(), 0);
  await button('Save').click();
  await page.getByText('Saved to disk').waitFor();
  assert.equal(await page.evaluate(() => window.readFile()), '# Saved');
  await source.fill('# Unsaved 🐝');
  await page.goBack(); // Dismiss the discard prompt. Keep the current history entry and text.
  await page.waitForURL(localUrl);
  assert.equal(await source.inputValue(), '# Unsaved 🐝');
  await page.evaluate(() => window.writeFile('# External change'));
  await button('Save').click();
  await page.getByText(/changed on disk/).waitFor();
  assert.equal(await page.evaluate(() => window.readFile()), '# External change');
  await button('other.csv').click(); // Playwright dismisses the discard prompt.
  assert.equal(await source.inputValue(), '# Unsaved 🐝');
  await button('Share').click();
  await button('Copy snapshot link').click();
  await page.getByText('Link copied').waitFor();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(link.startsWith(url + '#file='));
  assert.deepEqual(JSON.parse(Buffer.from(link.split('#file=')[1], 'base64url').toString()), ['Résumé.md', '# Unsaved 🐝']);
  await page.close();
  const recipient = await browser.newPage();
  recipient.setDefaultTimeout(5000);
  recipient.on('pageerror', e => errors.push(e.message));
  await recipient.addInitScript(() => {
    delete window.showDirectoryPicker;
    delete window.showOpenFilePicker;
    delete window.showSaveFilePicker;
  });
  await recipient.goto(localUrl);
  await recipient.getByRole('alert').filter({hasText: 'no longer connected'}).waitFor();
  assert.equal(recipient.url(), url);
  await recipient.goto(link);
  await recipient.getByRole('heading', { name: 'Unsaved 🐝' }).waitFor();
  assert.equal(await recipient.getByText('Private folder').count(), 0);
  await recipient.locator('input[type=file]:not([multiple])').setInputFiles({ name: 'Rows.csv', mimeType: 'text/csv', buffer: Buffer.from('City,Count\nOslo,2') });
  await recipient.getByText('Oslo').waitFor();
  const download = recipient.waitForEvent('download');
  await recipient.getByRole('button', { name: 'Save', exact: true }).click();
  assert.equal(await readFile(await (await download).path(), 'utf8'), 'City,Count\nOslo,2');
  const folderInput = recipient.locator('input[webkitdirectory]');
  await folderInput.evaluate(input => {
    const transfer = new DataTransfer();
    for (const [name, text] of [
      ['file.md', '# Fallback'],
      ['2026-01-02-winter.md', '# Winter'],
      ['a.md', '---\ndate: 2025-03-01\n---\n# Spring'],
      ['z.md', '---\ntitle: Summer\npubDate: "2026-06-14"\n---\n# Travel'],
    ]) {
      const file = new File([text], name);
      Object.defineProperty(file, 'webkitRelativePath', { value: `Project/Nested/${name}` });
      transfer.items.add(file);
    }
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await recipient.getByRole('button', { name: 'Expand Nested' }).click();
  await recipient.getByRole('button', { name: 'Fallback', exact: true }).click();
  await recipient.getByRole('heading', { name: 'Fallback' }).waitFor();
  await recipient.setViewportSize({ width: 1800, height: 800 });
  await recipient.getByLabel('Sort book pages').selectOption('newest');
  const chapters = recipient.locator('.md-docs [data-nav-item]');
  await chapters.first().filter({ hasText: 'Summer' }).waitFor();
  assert.deepEqual(await chapters.allTextContents(), ['Summer', 'Winter', 'Spring', 'Fallback']);
  await recipient.getByRole('button', { name: 'New document', exact: true }).click();
  assert.equal(recipient.url(), url + '#new=md');
  await recipient.getByRole('button', { name: 'Location settings for Project' }).click();
  await recipient.getByRole('button', { name: 'Disconnect Project' }).click();
  await recipient.goBack();
  await recipient.getByRole('alert').filter({ hasText: 'no longer connected' }).waitFor();
  await recipient.goBack();
  await recipient.getByText('Oslo').waitFor();
  await recipient.goto(url + '#file=invalid');
  await recipient.getByRole('alert').filter({ hasText: 'invalid' }).waitFor();
  await recipient.goto(link);
  await recipient.getByRole('heading', { name: 'Unsaved 🐝' }).waitFor();
  assert.deepEqual(errors, []);
  assert.deepEqual(sent, []);
});

test('web editor uses shared location preferences, search, pins and private notes', async (t) => {
  const server = await preview({ server: { host: '127.0.0.1', port: 0 } });
  t.after(() => server.stop());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', { name, exact: true });
  const choose = async (label, name) => {
    await page.getByRole('combobox', { name: label, exact: true }).click();
    await page.getByRole('option', { name, exact: true }).click();
  };
  const url = `http://127.0.0.1:${server.port}/`;
  const guide = url + 'editor/use-cases/what-is-git/';
  await page.goto(guide);
  await page.getByRole('heading', { name: 'What is Git?', exact: true }).waitFor();
  await button('Save or publish?').click();
  assert.equal(page.url(), guide + '#save-or-publish');
  await page.reload();
  await page.getByRole('heading', { name: 'What is Git?', exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('.md-prose').scrollTop > 0);
  await button('File actions').click();
  await button('Source').click();
  await button('What will other people receive?').click();
  assert.equal(page.url(), guide + '#what-will-other-people-receive');
  await page.goBack();
  await page.waitForFunction(() => {
    const source = document.querySelector('textarea[aria-label="Markdown source"]');
    return source?.value.slice(source.selectionStart).startsWith('## Save or publish?');
  });
  await page.getByRole('navigation', { name: 'Locations' }).getByRole('button', { name: 'Beepky', exact: true }).click();
  await page.getByRole('heading', { name: 'Beepky', exact: true }).waitFor();
  assert.equal(page.url(), url);
  const underline = () => page.locator('.rich-editor-surface a').first().evaluate(a => getComputedStyle(a).textDecorationColor);
  assert.equal(await underline(), 'rgb(239, 165, 26)');
  await button('Location settings for Beepky').click();
  assert.equal(await button('Disconnect Beepky').count(), 0);
  await page.getByText('Using app defaults').waitFor();
  await choose('Accent color', 'Teal');
  assert.equal(await page.locator('.writing-sample u').evaluate(el => getComputedStyle(el).textDecorationColor), 'rgb(117, 217, 220)');
  await choose('Writing style', 'Editorial');
  await page.getByRole('textbox', { name: 'Emoji', exact: true }).fill('🐝');
  await button('Set emoji').click();
  await page.reload();
  const editor = page.locator('.web-editor');
  assert.equal(await editor.getAttribute('data-typeface'), 'Source Serif 4');
  assert.equal(await editor.getAttribute('data-paper'), null);
  const body = page.locator('.rich-editor-surface p').first();
  assert.deepEqual(await body.evaluate(async el => {
    const {fontFamily, fontSize, lineHeight} = getComputedStyle(el);
    const [italic] = await document.fonts.load(`italic ${fontSize} ${fontFamily}`);
    return [italic.family.replaceAll('"', ''), italic.style, fontSize, lineHeight];
  }), ['Source Serif 4', 'italic', '17px', '28px']);
  assert.equal(await button('Collapse Beepky').textContent(), '🐝');
  assert.equal(await underline(), 'rgb(117, 217, 220)');
  await button('Location settings for Beepky').click();
  await button('Reset icon').click();
  await button('File actions').click();
  await button('Settings').click();
  await button('Writing space').click();
  await choose('Edit for', 'This document');
  await page.getByText('Using location settings').waitFor();
  await choose('Accent color', 'None');
  assert.equal(await underline(), await page.locator('.rich-editor-surface a').first().evaluate(a => getComputedStyle(a).color));
  await choose('Accent color', 'Purple');
  await choose('Spacing', 'Compact');
  await button('Page layout').click();
  await choose('Text size', 'Large');
  await button('Close settings').click();
  assert.equal(await editor.getAttribute('data-spacing'), 'Compact');
  assert.equal(await editor.getAttribute('data-size'), 'Large');
  assert.equal(await underline(), 'rgb(185, 162, 255)');
  assert.equal(await page.getByText('Edited', { exact: true }).count(), 0);
  await button('File actions').click();
  await button('Pin document').click();
  await page.getByText('Pinned', { exact: true }).waitFor();
  await page.keyboard.press('Control+p');
  await page.getByRole('searchbox').fill('blogs-as-code');
  await page.getByRole('option', { name: /blogs-as-code/ }).click();
  await page.getByRole('heading', { name: 'Blogs as code', exact: true }).waitFor();
  assert.equal(await editor.getAttribute('data-spacing'), 'Spacious');
  assert.equal(await editor.getAttribute('data-typeface'), 'Source Serif 4');
  assert.equal(page.url(), url + 'editor/use-cases/blogs-as-code/');
  assert.equal(await underline(), 'rgb(117, 217, 220)');
  await page.keyboard.press('Control+Shift+f');
  await page.getByRole('searchbox').fill('page titles as chapter names');
  await page.getByRole('option', { name: /README\.md/ }).click();
  await button('Close find').click();
  await button('File actions').click();
  await button('Add sticky').click();
  const reminder = page.getByLabel('Sticky text');
  await reminder.fill('Private reminder');
  await button('Note options').click();
  assert.equal(await button('Float on desktop').count(), 0);
  await button('Pin to location').click();
  await page.locator('.md-prose').getByText('Book view', { exact: true }).click();
  await page.getByRole('heading', { name: 'Book view', exact: true }).waitFor();
  assert.equal(await reminder.inputValue(), 'Private reminder');
  await page.reload();
  assert.equal(await reminder.inputValue(), 'Private reminder');
  await button('Note options').click();
  await button('Unpin from location').click();
  await reminder.waitFor({ state: 'detached' });
  await page.getByRole('group', { name: 'Pinned' }).getByRole('button', { name: 'Beepky', exact: true }).click();
  assert.equal(await reminder.inputValue(), 'Private reminder');
  await button('File actions').click();
  await button('Saved stickies…').click();
  const notes = page.getByRole('dialog', { name: 'Saved stickies' });
  assert.equal(await notes.getByLabel('Sticky text').inputValue(), 'Private reminder');
  await button('Close saved stickies').click();
  await button('New document').click();
  await reminder.waitFor({ state: 'detached' });
  assert.equal(await page.getByRole('complementary', { name: 'GitHub sticky' }).count(), 0);
  assert.equal(await editor.getAttribute('data-spacing'), 'Comfortable');
  assert.deepEqual(errors, []);
});

test('the feature guides and their relative links resolve in a local checkout', async () => {
  const readme = new URL('./src/README.md', import.meta.url);
  const markdown = await readFile(readme, 'utf8');
  const paths = new Set(markdown.match(/Features\/[\w-]+\.md/g));
  assert.equal(paths.size, 9);
  for (const path of paths) {
    const file = new URL(path, readme);
    const page = await readFile(file, 'utf8');
    for (const [, href] of page.matchAll(/\]\(([^)]+)\)/g)) {
      const target = new URL(href, file);
      if (target.protocol === 'file:') await access(target);
    }
  }
});

test('the README links to editable feature guides and a live Canvas example', async (t) => {
  const server = await preview({ server: { host: '127.0.0.1', port: 0 } });
  t.after(() => server.stop());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const url = `http://127.0.0.1:${server.port}/`;
  await page.goto(url);
  const nav = page.getByRole('navigation', { name: 'Locations' });
  const prose = page.locator('.md-prose');
  await nav.getByRole('button', { name: 'Collapse Features' }).waitFor();
  await nav.locator('.md-page-icon svg').nth(9).waitFor();
  const icons = await nav.locator('.md-page-icon svg').evaluateAll(images => images.map(image => image.innerHTML));
  assert.equal(new Set(icons).size, 10);
  const board = page.locator('.canvas-stage');
  await nav.getByRole('button', { name: 'Canvas', exact: true }).click();
  await board.getByText('← All features').click();
  await page.waitForURL(url + '#features');
  for (const title of [
    'Local folders', 'Book view', 'Rich text', 'Writing styles', 'Diagrams',
    'CSV tables', 'Git history', 'Floating notes', 'MCP tools',
  ]) {
    await prose.getByText(title, { exact: true }).click();
    const path = url + 'editor/features/' + title.toLowerCase().replaceAll(' ', '-') + '/';
    await page.waitForURL(path);
    if (title === 'Local folders') await page.reload();
    await prose.getByRole('heading', { name: title, exact: true }).waitFor();
    if (title === 'Writing styles') {
      await prose.getByRole('img', { name: /Morning train/ }).evaluate(img => img.decode());
    } else {
      assert.equal(await prose.locator('.file-image').count(), 0);
    }
    assert.equal(await prose.getByText('View full-size screenshot').count(), 0);
    const iconColor = await prose.locator('.md-heading-icon .md-page-icon').evaluate(el => getComputedStyle(el).backgroundColor);
    assert.equal(await prose.locator('.rich-editor-surface a').first().evaluate(a => getComputedStyle(a).textDecorationColor), iconColor);
    assert.ok(await prose.locator('[contenteditable=true]').count());
    if (title === 'Local folders') {
      await page.getByRole('button', { name: 'Change page icon' }).click();
      const picker = page.getByRole('dialog', { name: 'Page icon' });
      assert.equal(await picker.getByLabel('folder', { exact: true }).getAttribute('aria-pressed'), 'true');
      await picker.getByLabel('Close page icon').click();
    }
    if (title === 'Diagrams') {
      const button = name => page.getByRole('button', { name, exact: true });
      const diagram = button('Expand Mermaid diagram').locator('.editor-mermaid-drawing svg');
      await diagram.getByText('Beach', { exact: true }).waitFor();
      await button('File actions').click();
      await button('Source').click();
      const source = page.getByLabel('Markdown source');
      await source.fill((await source.inputValue()).replace('Ferry --> Beach', 'Ferry --> Lighthouse'));
      await button('Editor').click();
      await diagram.getByText('Lighthouse', { exact: true }).waitFor();
      await button('Expand Mermaid diagram').click();
      await page.getByRole('dialog').getByText('Lighthouse', { exact: true }).waitFor();
      await button('Close diagram').click();
      page.once('dialog', dialog => dialog.accept()); // Discard the example edit.
    }
    await prose.getByText('← All features').click();
    await page.waitForURL(url + '#features');
  }
  await prose.getByText('Canvas', { exact: true }).click();
  await page.waitForURL(url + 'editor/features/canvas/');
  await page.reload();
  await board.getByText('Ferry').waitFor();
  const icon = page.getByRole('button', { name: 'Change page icon' });
  await icon.locator('.lucide-map-pin').waitFor();
  await icon.click();
  await page.getByRole('button', { name: 'Reset icon' }).click();
  assert.equal(await icon.count(), 0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await icon.locator('.lucide-map-pin').waitFor();
  assert.equal(await board.getByRole('button', { name: 'Connection' }).count(), 4);
  await board.getByText('Beach').dblclick();
  assert.equal(await board.getByLabel('Card text').inputValue(), 'Beach');
});

test('page icons follow saved Markdown through the sidebar, pins, recent files and reloads', async (t) => {
  const server = await preview({ server: { host: '127.0.0.1', port: 0 } });
  t.after(() => server.stop());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const button = name => page.getByRole('button', { name, exact: true });
  const nav = page.getByRole('navigation', { name: 'Locations' });
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('Travel', { create: true });
      const file = await root.getFileHandle('Trip.md', { create: true });
      if (!(await file.getFile()).size) {
        const stream = await file.createWritable();
        await stream.write('---\ntitle: Trip # keep\n---\n\n# Trip\n\n[Route](https://example.org)\n');
        await stream.close();
      }
      window.savedText = async () => (await file.getFile()).text();
      return root;
    };
  });
  await page.goto(`http://127.0.0.1:${server.port}/`);
  await button('Add location').click();
  await button('Trip').click();
  await page.getByRole('complementary', { name: 'GitHub sticky' }).waitFor({ state: 'detached' });
  await button('File actions').click();
  await button('Page icon…').click();
  await button('blue').click();
  await button('heart').click();
  await nav.locator('.md-page-icon .lucide-heart').waitFor();
  const link = page.locator('.rich-editor-surface a');
  assert.equal(await link.evaluate(a => getComputedStyle(a).textDecorationColor), 'rgb(154, 213, 255)');
  await button('Change page icon').click();
  await page.getByRole('textbox', { name: 'Emoji', exact: true }).fill('🏕️');
  await button('Set emoji').click();
  await button('Save').click();
  await page.getByText('Saved to disk').waitFor();
  assert.equal(await link.evaluate(a => getComputedStyle(a).textDecorationColor), 'rgb(239, 165, 26)');
  assert.equal(await page.evaluate(() => window.savedText()), '---\nbeepky-icon: "🏕️"\ntitle: Trip # keep\n---\n\n# Trip\n\n[Route](https://example.org)\n');
  await button('New document').click();
  await nav.locator('.md-recent .md-page-icon').filter({ hasText: '🏕️' }).waitFor();
  await page.reload();
  await button('Add location').click();
  await nav.locator('.md-page-icon').filter({ hasText: '🏕️' }).waitFor();
  await button('Trip').click();
  await button('File actions').click();
  await button('Pin document').click();
  const tripIcons = nav.getByTitle('Travel/Trip.md', { exact: true }).locator('.md-page-icon');
  await tripIcons.nth(1).waitFor();
  await button('Change page icon').click();
  await page.getByLabel('Choose image').setInputFiles('public/beepky.png');
  await button('Change page icon').locator('img').evaluate(img => img.decode());
  await button('Save').click();
  await page.getByText('Saved to disk').waitFor();
  assert.match(await page.evaluate(() => window.savedText()), /^---\nbeepky-icon: "data:image\/png;base64,/);
  await button('Change page icon').click();
  await button('Reset icon').click();
  await button('Save').click();
  await page.getByText('Saved to disk').waitFor();
  assert.equal(await page.evaluate(() => window.savedText()), '---\ntitle: Trip # keep\n---\n\n# Trip\n\n[Route](https://example.org)\n');
  assert.equal(await tripIcons.count(), 0);
});

test("the about page shows features, one editor screenshot, downloads and guides", async (t) => {
  const server = await preview({ server: { host: "127.0.0.1", port: 0 } });
  t.after(() => server.stop());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const captures = [];
  await page.route(/https:\/\/[^/]*posthog\.com\//, async (route) => {
    const request = route.request();
    if (request.method() !== 'OPTIONS') captures.push(request);
    await route.fulfill({ status: 200, body: '{}', headers: {
      'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type',
    }});
  });
  await page.goto(`http://127.0.0.1:${server.port}/about/?private=do-not-send`);
  const platforms = await page.locator(".intro small").innerText();
  assert.match(platforms, /macOS, Windows and Linux/);
  const button = (name) => page.getByRole("button", { name });
  page.setDefaultTimeout(5000);
  const consent = page.getByRole('dialog', { name: 'Cookie preferences' });
  const analytics = process.env.PUBLIC_POSTHOG_PROJECT_TOKEN !== '';
  const optional = consent.getByLabel('Analytics cookies');
  if (analytics) {
    await button('Manage preferences').click();
    const necessary = consent.getByLabel('Strictly necessary cookies');
    assert.ok(await necessary.isChecked() && await necessary.isDisabled());
    assert.equal(await optional.isChecked(), false);
    await optional.check();
    await page.keyboard.press('Escape');
    assert.equal((await page.context().cookies()).length, 0);
    await button('Reject all').click();
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#theme').hasAttribute('aria-pressed'));
    assert.equal(await page.locator('#cookies').isVisible(), false);
  }
  assert.equal(await page.locator('#demo, [contenteditable], a[href="#demo"]').count(), 0);
  assert.equal(await page.locator('#features li svg').count(), 9);
  async function checkScreenshot(image) {
    await image.scrollIntoViewIfNeeded();
    const lights = await image.evaluate(async img => {
      await img.decode();
      if (getComputedStyle(img).boxShadow === 'none') return [];
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.drawImage(img, 0, 0);
      // All captures use the same 2× Mac title bar, including the small window.
      return [40, 80, 120].map(x => Array.from(ctx.getImageData(x, 46, 1, 1).data));
    });
    const [red, yellow, green] = lights;
    assert.ok(red && red[0] > 200 && red[1] < 150);
    assert.ok(yellow[0] > 200 && yellow[1] > 150 && yellow[2] < 100);
    assert.ok(green[0] < 100 && green[1] > 150);
  }
  const shot = page.locator('main img');
  await shot.evaluate(img => img.decode());
  assert.equal(await shot.getAttribute('src'), '/screens/folders.webp');
  for (const width of [1280, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const features = await page.locator('#features').boundingBox();
    const image = await shot.boundingBox();
    assert.ok(features.y + features.height < image.y && image.width >= width * 0.8);
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  }
  const frame = page.locator('#screenshot');
  const { height } = await frame.boundingBox();
  const screens = ['folders', 'book', 'format', 'settings', 'code', 'csv', 'history', 'small', 'mcp'];
  for (const [index, feature] of (await page.locator('#features button').all()).entries()) {
    await feature.click();
    await checkScreenshot(shot);
    assert.equal(await shot.getAttribute('src'), `/screens/${screens[index]}.webp`);
    assert.equal(await frame.getAttribute('href'), await shot.getAttribute('src'));
    assert.equal(await shot.getAttribute('alt'), await feature.getAttribute('data-alt'));
    assert.equal(await feature.getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#features [aria-pressed=true]').count(), 1);
    assert.equal((await frame.boundingBox()).height, height);
  }
  await button('Local folders').press('Enter');
  assert.equal(await shot.getAttribute('src'), '/screens/folders.webp');
  await button('Dark mode').click();
  assert.equal(captures.length, 0);
  const links = await page.locator('footer .links a').evaluateAll(nodes => nodes.map(a => a.href));
  assert.deepEqual(links, ['https://github.com/aevsai/beepky', 'https://twitter.com/aevsai', 'https://aevsai.me/']);
  const footer = page.locator('footer');
  assert.ok((await footer.innerText()).includes(`© ${new Date().getFullYear()} Beepky contributors`));
  const license = await footer.getByRole('link', { name: 'License' }).getAttribute('href');
  const terms = await page.request.get(new URL(license, page.url()).href);
  assert.equal(terms.status(), 200);
  assert.equal(await terms.text(), await readFile(new URL('../../LICENSE', import.meta.url), 'utf8'));
  const installers = ['mac', 'windows', 'linux'].map(os => `https://beepky.app/download/${os}`);
  for (const tag of ['meta[property="og:image"]', 'meta[name="twitter:image"]']) {
    assert.equal(await page.locator(tag).getAttribute('content'), 'https://beepky.app/og.png');
  }
  const chooser = page.getByRole('dialog', { name: 'Download Beepky' });
  for (const section of ['.intro', 'footer', 'header']) {
    if (section === 'header') await page.setViewportSize({ width: 1280, height: 800 });
    const trigger = page.locator(`${section} [aria-controls="downloads"]`);
    await trigger.click();
    await chooser.waitFor();
    assert.ok(await chooser.evaluate(el => el.scrollWidth <= el.clientWidth));
    const links = chooser.locator('a[data-event="download_clicked"]');
    assert.deepEqual(await links.evaluateAll(nodes => nodes.map(a => a.href)), installers);
    assert.match(await chooser.innerText(), /experimental and unsigned/);
    if (section === 'footer') await button('Close downloads').click();
    else await page.keyboard.press('Escape');
    assert.equal(await chooser.isVisible(), false);
    assert.ok(await trigger.evaluate(el => document.activeElement === el));
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#preferences').click();
  assert.equal(await consent.isVisible(), true);
  if (analytics) {
    assert.equal(captures.length, 0);
    const event = () => page.waitForRequest(r => r.method() === 'POST' && r.url().includes('.i.posthog.com/'));
    assert.equal(await optional.isChecked(), false);
    const view = event();
    await button('Accept all').click();
    const request = await view;
    assert.equal(request.url(), `https://${process.env.PUBLIC_POSTHOG_REGION ?? 'us'}.i.posthog.com/i/v0/e/`);
    assert.equal(request.headers().referer, undefined);
    const payload = request.postDataJSON();
    assert.equal(payload.api_key, process.env.PUBLIC_POSTHOG_PROJECT_TOKEN ?? await page.locator('#cookie-settings').getAttribute('data-token'));
    assert.equal(payload.event, '$pageview');
    const session = payload.properties.$session_id;
    assert.match(session, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(parseInt(session.slice(0, 13).replace('-', ''), 16), Date.parse(payload.timestamp));
    assert.equal(payload.properties.$process_person_profile, false);
    assert.doesNotMatch(request.postData(), /do-not-send/);
    await page.route(installers[0], route => route.fulfill({ status: 204 }));
    const download = async () => {
      await page.locator('.intro [aria-controls="downloads"]').click();
      await chooser.getByRole('link', { name: /macOS/ }).click();
    };
    const click = event();
    await download();
    assert.equal((await click).postDataJSON().event, 'download_clicked');
    const next = event();
    await page.reload();
    const returning = (await next).postDataJSON();
    assert.equal(returning.distinct_id, payload.distinct_id);
    assert.equal(returning.properties.$session_id, payload.properties.$session_id);
    await page.locator('#preferences').click();
    assert.equal(await optional.isChecked(), true);
    await optional.uncheck();
    await button('Save preferences').click();
    await download();
    await page.reload();
    assert.equal(captures.length, 3);
    const cookies = await page.context().cookies();
    assert.equal(cookies.find(c => c.name === '__Host-beepky-analytics')?.value, 'off');
    assert.equal(cookies.some(c => c.name === '__Host-beepky-session'), false);
    await button('Cookie settings').click();
    await optional.check();
    const renewed = event();
    await button('Save preferences').click();
    const fresh = (await renewed).postDataJSON();
    assert.notEqual(fresh.distinct_id, payload.distinct_id);
    assert.notEqual(fresh.properties.$session_id, session);
  } else {
    assert.match(await consent.innerText(), /Analytics is off/);
    assert.equal(captures.length, 0);
  }
  const homeGuides = await page.locator('#use-cases a').evaluateAll(nodes => nodes.map(a => a.href));
  await page.getByRole('link', { name: 'Use cases', exact: true }).click();
  await page.getByRole('link', { name: 'Work with an agent in Beepky' }).click();
  assert.equal(new URL(page.url()).pathname, '/use-cases/working-with-an-agent/');
  const walkthrough = await page.locator('.guide img').all();
  assert.equal(walkthrough.length, 4);
  for (const image of walkthrough) await checkScreenshot(image);
  await page.getByRole('link', { name: 'All use cases' }).click();
  await page.getByRole('link', { name: 'What is Git?' }).click();
  assert.equal(new URL(page.url()).pathname, '/use-cases/what-is-git/');
  assert.equal(await page.locator('h1').textContent(), 'What is Git?');
  await checkScreenshot(page.locator('.guide img'));
  await page.getByRole('link', { name: 'All use cases' }).click();
  const guides = page.locator('main article a');
  assert.equal(await guides.count(), 4);
  assert.deepEqual(homeGuides, await guides.evaluateAll(nodes => nodes.map(a => a.href)));
  for (const link of await guides.all()) {
    const title = await link.locator('h2').textContent();
    await link.click();
    assert.equal(await page.locator('h1').textContent(), title);
    assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'), `https://beepky.app${new URL(page.url()).pathname}`);
    const images = await page.locator('.guide img').all();
    assert.ok(images.length > 0);
    for (const image of images) await checkScreenshot(image);
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    await page.getByRole('link', { name: 'All use cases' }).click();
  }
  assert.deepEqual(errors, []);
});
