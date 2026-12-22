import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { chromium } from "@playwright/test";
import { preview } from "astro";
import worker from './worker.mjs';

test('Mac download follows stable Main releases, not drafts or previews', async (t) => {
  const url = 'https://beepky.app/download/mac';
  const releases = 'https://github.com/aevsai/beepky/releases';
  const release = version => ({
    tag_name: `editor-v${version}`,
    assets: [{ name: `Beepky_${version}_aarch64.dmg`, state: 'uploaded' }],
  });
  const staged = { ...release('1.0.1'), prerelease: true };
  const github = t.mock.method(globalThis, 'fetch', async () => Response.json([
    { ...release('2.0.0'), draft: true }, release('1.0.2-preview'), staged, release('1.0.0'),
  ]));
  const target = async () => (await worker.fetch(new Request(url))).headers.get('location');
  assert.equal(await target(), `${releases}/download/editor-v1.0.0/Beepky_1.0.0_aarch64.dmg`);
  staged.prerelease = false;
  assert.equal(await target(), `${releases}/download/editor-v1.0.1/Beepky_1.0.1_aarch64.dmg`);
  github.mock.mockImplementation(async () => Response.json([]));
  assert.equal(await target(), `${releases}/latest`);
});

test("the browser demo keeps sample drafts separate and exports Markdown", async (t) => {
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
  assert.match(platforms, /macOS|Apple silicon Macs/);
  assert.match(platforms, /Windows, Linux, iOS, and Android/);
  assert.match(platforms, /planned/i);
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
  await page.getByLabel("Edit the sample document").waitFor();
  await page.getByText("Try Beepky").click();
  const demo = page.locator(".page");
  await demo.hover();
  const before = await demo.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return window.scrollY;
  });
  await page.mouse.wheel(0, 100);
  await page.waitForFunction((y) => window.scrollY > y, before);
  await page.getByRole("checkbox").nth(1).check();
  await button("Show Markdown source").click();
  const source = page.getByLabel("Markdown source");
  const text = await source.inputValue();
  assert.match(text, /- \[x\] Pack coffee/);
  const edited = `${text}\n\n**Bring a map**`;
  await source.fill(edited);
  await button("Show rich text").click();
  await page.locator("strong", { hasText: "Bring a map" }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await button("Dark mode").click();
  await button("Browse sample files").click();
  await button("Trail guide.md").click();
  await page.getByRole("table").waitFor();
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  await button("Browse sample files").click();
  await button("Field notes.md").click();
  const ready = page.waitForEvent("download");
  await button("Download Markdown file").click();
  const download = await ready;
  assert.equal(download.suggestedFilename(), "Field notes.md");
  assert.equal(await readFile(await download.path(), "utf8"), edited);
  assert.equal(captures.length, 0);
  const links = await page.locator('footer .links a').evaluateAll(nodes => nodes.map(a => a.href));
  assert.deepEqual(links, ['https://github.com/aevsai/beepky', 'https://twitter.com/aevsai', 'https://aevsai.me/']);
  const footer = page.locator('footer');
  assert.ok((await footer.innerText()).includes(`© ${new Date().getFullYear()} Beepky contributors`));
  const license = await footer.getByRole('link', { name: 'License' }).getAttribute('href');
  const terms = await page.request.get(new URL(license, page.url()).href);
  assert.equal(terms.status(), 200);
  assert.equal(await terms.text(), await readFile(new URL('../../LICENSE', import.meta.url), 'utf8'));
  const installer = 'https://beepky.app/download/mac';
  const site = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent());
  assert.equal(site.url, 'https://beepky.app/');
  assert.equal(site.mainEntity.downloadUrl, installer);
  assert.equal(site.mainEntity.image, 'https://beepky.app/og.png');
  for (const tag of ['meta[property="og:image"]', 'meta[name="twitter:image"]']) {
    assert.equal(await page.locator(tag).getAttribute('content'), site.mainEntity.image);
  }
  const downloads = page.locator('a[data-event="download_clicked"]');
  assert.equal(await downloads.count(), 3);
  for (const link of await downloads.all()) assert.equal(await link.getAttribute('href'), installer);
  for (const card of await page.locator('#features article').all()) {
    for (const view of await card.locator('[data-image]').all()) {
      await view.click();
      const shot = card.locator('.screenshot');
      assert.equal(await shot.getAttribute('href'), await view.getAttribute('data-image'));
      await shot.scrollIntoViewIfNeeded();
      await shot.locator('img').evaluate(img => img.decode());
      assert.equal(await card.locator('[aria-pressed=true]').count(), 1);
    }
  }
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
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
    assert.doesNotMatch(request.postData(), /do-not-send|Bring a map|Field notes/);
    const click = event();
    await page.getByText('Try Beepky').click();
    assert.equal((await click).postDataJSON().event, 'demo_clicked');
    const next = event();
    await page.reload();
    const returning = (await next).postDataJSON();
    assert.equal(returning.distinct_id, payload.distinct_id);
    assert.equal(returning.properties.$session_id, payload.properties.$session_id);
    await page.locator('#preferences').click();
    assert.equal(await optional.isChecked(), true);
    await optional.uncheck();
    await button('Save preferences').click();
    await page.getByText('Try Beepky').click();
    await page.reload();
    await page.getByLabel('Edit the sample document').waitFor();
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
  assert.deepEqual(errors, []);
});
