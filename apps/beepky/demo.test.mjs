import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { chromium } from "@playwright/test";
import { preview } from "astro";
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

test("the homepage shows features, one editor screenshot, downloads and guides", async (t) => {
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
  await page.goto(`http://127.0.0.1:${server.port}/?private=do-not-send`);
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
  assert.equal(await page.locator('#features li svg').count(), 8);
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
  const screens = ['folders', 'book', 'format', 'code', 'csv', 'history', 'small', 'mcp'];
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
  const site = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent());
  assert.equal(site.url, 'https://beepky.app/');
  assert.deepEqual(site.mainEntity.downloadUrl, installers);
  assert.deepEqual(site.mainEntity.operatingSystem, ['macOS', 'Windows', 'Linux']);
  assert.equal(site.mainEntity.image, 'https://beepky.app/og.png');
  for (const tag of ['meta[property="og:image"]', 'meta[name="twitter:image"]']) {
    assert.equal(await page.locator(tag).getAttribute('content'), site.mainEntity.image);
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
