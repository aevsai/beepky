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

test('the README links to nine editable feature guides with icons and a writing style comparison', async (t) => {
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
  await nav.locator('.md-page-icon svg').nth(8).waitFor();
  const icons = await nav.locator('.md-page-icon svg').evaluateAll(images => images.map(image => image.innerHTML));
  assert.equal(new Set(icons).size, 9);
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
