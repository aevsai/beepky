import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { chromium } from "@playwright/test";
import { build } from "vite";

// Exercise the real entry points and CSS. Never overwrite dist or contact a provider.
test("drafts and controls survive desktop, phone, fold and tablet resizing", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "beepky-layouts-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cdp = process.env.BEEPKY_TEST_CDP;
  const browser = cdp
    ? await chromium.connectOverCDP(cdp)
    : await chromium.launch();
  t.after(() => browser.close());
  const page = cdp
    ? browser
        .contexts()[0]
        .pages()
        .find((tab) => tab.url() === "about:blank")
    : await browser.newPage();
  assert.ok(page, "Use a fresh blank test tab");
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.route("**/*", (route) => {
    const { hostname, pathname } = new URL(route.request().url());
    if (!["darwin.test", "ios.test"].includes(hostname)) return route.abort();
    return route.fulfill({
      path: join(dir, hostname, pathname === "/" ? "index.html" : pathname),
    });
  });
  await page.addInitScript(() => {
    localStorage.setItem("welcomed", "true");
    localStorage.setItem("workspace", "{}");
    window.__TAURI_INTERNALS__ = {
      async invoke(cmd) {
        if (cmd === "mobile_location") return { entries: [] };
        if (cmd === "import_documents")
          return [
            ["Long document name ".repeat(6) + ".md", "# First"],
            ["Other.md", "# Other"],
          ];
        throw Error(cmd);
      },
    };
  });
  const draft = "# Unpublished\n\n## Second\n\n## Third\n\n## Fourth\n";
  for (const platform of ["darwin", "ios"]) {
    const mobile = platform === "ios";
    const host = platform + ".test";
    process.env.TAURI_ENV_PLATFORM = platform;
    await build({ logLevel: "error", build: { outDir: join(dir, host) } });
    await page.setViewportSize({ width: 1110, height: 780 });
    await page.goto(`https://${host}/`);
    if (mobile) {
      await button("Open file").click();
      await page.getByRole("heading", { name: "First" }).waitFor();
    }
    await button("File actions").click();
    await button("Source").click();
    const field = page.getByLabel("Markdown source");
    await field.fill(draft);
    if (mobile) await button("Show outline").waitFor();
    const sizes = mobile
      ? [
          [320, 568],
          [382, 580],
          [402, 874],
          [852, 393],
          [599, 900],
          [600, 900],
          [669, 867],
          [834, 1194],
          [1194, 834],
          [951, 585],
        ]
      : [
          [1110, 780],
          [420, 360],
        ];
    for (const [width, height] of sizes) {
      const label = `${platform} ${width}×${height}`;
      await page.setViewportSize({ width, height });
      if (mobile)
        await page
          .locator(width < 600 ? "dialog.md-library" : "aside.md-library")
          .waitFor({ state: "attached" });
      if (width === 382) {
        await button("Show library").click();
        await page.getByRole("dialog", { name: "Library" }).waitFor();
        await button("Close library").click();
      }
      const layout = await field.evaluate(async (source) => {
        await document.fonts.ready;
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        );
        const trail = document.querySelector(".md-mobile-path");
        const buttons = document.querySelectorAll(
          ".md-page header button, .md-pager button",
        );
        return {
          width: document.documentElement.scrollWidth,
          font: parseFloat(getComputedStyle(source).fontSize),
          rail: document.querySelector("aside.md-library")?.offsetWidth,
          singleLine:
            trail &&
            trail.offsetHeight === 44 &&
            trail.scrollWidth <= trail.clientWidth,
          controls: Array.from(buttons, (button) => ({
            name: button.ariaLabel || button.innerText,
            ...button.getBoundingClientRect().toJSON(),
          })).filter((b) => b.width),
        };
      });
      assert.equal(layout.width, width, label);
      assert.equal(await field.inputValue(), draft, label);
      assert.ok(await button("File actions").isVisible(), label);
      if (mobile) {
        assert.equal(
          layout.rail,
          width < 600 ? undefined : Math.max(200, Math.round(width * 0.3)),
          label,
        );
        assert.ok(layout.singleLine, `Breadcrumb overflow: ${label}`);
        assert.ok(layout.font >= 16, `Source font: ${label}`);
        assert.ok(await button("Choose page").isVisible(), label);
      }
      for (const b of layout.controls) {
        const detail = `${label}: ${JSON.stringify(b)}`;
        assert.ok(
          b.left >= 0 && b.right <= width && b.top >= 0 && b.bottom <= height,
          detail,
        );
        if (mobile) assert.ok(b.height >= 44 && b.width >= 44, detail);
      }
      t.diagnostic(label);
    }
    if (mobile) {
      const bar = page.getByRole("separator", { name: "Resize sidebar" });
      await bar.press("End");
      assert.equal(
        (await page.locator("aside.md-library").boundingBox()).width,
        571,
      );
      await bar.press("Home");
      assert.equal(
        (await page.locator("aside.md-library").boundingBox()).width,
        285,
      );
      await button("Next page").click();
      await page.getByRole("heading", { name: "Other" }).waitFor();
      await button("Previous page").click();
      await page.getByRole("heading", { name: "Unpublished" }).waitFor();
      await page.getByLabel("Unsaved changes").waitFor();
      await page.setViewportSize({ width: 320, height: 568 });
      await button("Show library").waitFor();
      await button("File actions").click();
      await button("Find in document").click();
      await page
        .getByRole("textbox", { name: "Find in document" })
        .fill("Second");
      await page.getByText("1/1", { exact: true }).waitFor();
      await button("Close find").click();
    }
    assert.deepEqual(errors, []);
  }
});
