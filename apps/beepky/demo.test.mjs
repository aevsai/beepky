import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { chromium } from "@playwright/test";
import { preview } from "astro";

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
  const consent = page.locator('#cookies');
  const analytics = Boolean(process.env.PUBLIC_POSTHOG_PROJECT_TOKEN);
  if (analytics) {
    await button('Decline').click();
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#theme').hasAttribute('aria-pressed'));
    assert.equal(await consent.isVisible(), false);
  }
  await page.getByLabel("Edit the sample document").waitFor();
  await page.getByText("Try Beepky").click();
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
  const installer = process.env.PUBLIC_BEEPKY_DMG_URL;
  const downloads = page.locator('a[data-event="download_clicked"]');
  assert.equal(await downloads.count(), installer ? 3 : 0);
  if (installer) assert.equal(await downloads.first().getAttribute('href'), installer);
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
    const view = event();
    await button('Accept').click();
    const request = await view;
    assert.equal(request.url(), `https://${process.env.PUBLIC_POSTHOG_REGION}.i.posthog.com/i/v0/e/`);
    assert.equal(request.headers().referer, undefined);
    const payload = request.postDataJSON();
    assert.equal(payload.event, '$pageview');
    assert.equal(payload.properties.$process_person_profile, false);
    assert.doesNotMatch(request.postData(), /do-not-send|Bring a map|Field notes/);
    const click = event();
    await page.getByText('Try Beepky').click();
    assert.equal((await click).postDataJSON().event, 'demo_clicked');
    const next = event();
    await page.reload();
    assert.equal((await next).postDataJSON().distinct_id, payload.distinct_id);
    await page.locator('#preferences').click();
    await button('Decline').click();
    await page.getByText('Try Beepky').click();
    await page.reload();
    await page.getByLabel('Edit the sample document').waitFor();
    assert.equal(captures.length, 3);
    assert.equal((await page.context().cookies()).find(c => c.name === '__Host-beepky-analytics')?.value, 'off');
  } else {
    assert.match(await consent.innerText(), /Analytics is off/);
    assert.equal(captures.length, 0);
  }
  assert.deepEqual(errors, []);
});
