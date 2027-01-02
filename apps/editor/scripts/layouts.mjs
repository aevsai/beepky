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
  const browse = page.getByRole("button", {
    name: /^(Home|Show sidebar|Hide sidebar)$/,
  });
  const menu = async (name, section) => {
    await button("File actions").click();
    if (await button("More actions…").isVisible()) await button("More actions…").click();
    if (section) await button(section).click();
    await page
      .getByLabel("File actions menu", { exact: true })
      .getByRole("button", { name, exact: true })
      .click();
  };
  await page.route("**/*", (route) => {
    const { hostname, pathname } = new URL(route.request().url());
    if (!["darwin.test", "ios.test"].includes(hostname)) return route.abort();
    return route.fulfill({
      path: join(dir, hostname, pathname === "/" ? "index.html" : pathname),
    });
  });
  await page.addInitScript(() => {
    localStorage.setItem("welcomed", "true");
    const root = { id: "docs", path: "/docs" };
    localStorage.setItem(
      "workspace",
      location.hostname === "darwin.test"
        ? JSON.stringify({
            locations: [root, { id: "other", path: "/other" }],
            pins: [{ root, path: "Pinned.md" }],
            recent: [{ root, path: "Yesterday.md" }],
            sidebar: false,
          })
        : JSON.stringify({ documentTab: JSON.parse(localStorage.workspace ?? "{}").documentTab }),
    );
    window.print = () => {
      window.pdfName = document.title;
    };
    let firstShare = true;
    let moveFolder = "Section 1";
    window.__TAURI_INTERNALS__ = {
      transformCallback: () => 1,
      async invoke(cmd, args) {
        if (cmd === "share_draft" && firstShare) {
          firstShare = false;
          throw "Address already in use (os error 48)";
        }
        if (cmd === "share_draft" || cmd === "stop_sharing") return;
        if (cmd === "focus_capture") {
          document.querySelector(".md-mobile-frame .rich-editor-surface")?.focus();
          return;
        }
        if (cmd === "incoming_files") return [];
        if (cmd === "open_note") {
          window.openedNote = args.id;
          return;
        }
        if (cmd === "location_folders") {
          if (args.directory === "~/") return ["Downloads", "Development", "Desktop"];
          if (args.directory === "~/Development/") return ["My Project"];
          return [];
        }
        if (cmd === "cloud_drives") return [
          "/Library/Mobile Documents/com~apple~CloudDocs",
          "/Library/CloudStorage/GoogleDrive-work@example.com/My Drive",
          "/Library/CloudStorage/OneDrive-Personal",
          "/Library/CloudStorage/Dropbox",
        ];
        if (cmd === "git_repositories") return [["docs", true]];
        if (cmd === "project_git" && args.action.kind === "overview")
          return {
            branch: "main", origin: true, supported: true,
            activity: [], incoming: [], outgoing: [],
            changes: ["Intro.md", "Installation.md"].map((path) => ({
              path, code: ".M", document: true,
            })),
          };
        if (cmd === "read_image")
          return '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><rect width="800" height="500" fill="#458eaa"/></svg>';
        if (cmd === "move_folder_file") {
          if (args.id !== "other" || args.path !== `${moveFolder}/Move.md`)
            throw Error("Unexpected drag source");
          moveFolder = args.folder;
          return;
        }
        if (cmd === "folder_files") {
          if (args.read)
            return { content: "# Intro\n\n![Shore](shore.svg)", version: "1" };
          const depth = args.path ? args.path.split("/").length : 0;
          const prefix = args.path ? `${args.path}/` : "";
          const files = depth
            ? ["Intro.md"]
            : ["Intro.md", "Installation.md", "Examples.md", "Reference.md"];
          const entries = files.map((name) => ({
            path: prefix + name,
            directory: false,
            title: name === "Installation.md"
              ? "Installing the editor on a new computer for the first time"
              : undefined,
          }));
          if (args.id === "other" && !depth)
            entries.push({ path: "Archive", directory: true });
          if (args.id === "other" && args.path === moveFolder)
            entries.push({ path: `${prefix}Move.md`, title: "A page to move" });
          if (args.id === "other" && depth < 8 && args.path !== "Archive")
            entries.unshift({
              path: `${prefix}Section ${depth + 1}`,
              directory: true,
            });
          return { entries };
        }
        if (cmd === "plugin:dialog|message") return "Remove";
        if (cmd === "mobile_location") {
          const { action, path, kind } = args.request;
          const revision = new URLSearchParams(location.search).get("revision");
          if (revision) {
            if (action === "locations") return { entries: [{ id: "github", name: "org/docs", branch: "main" }] };
            (window.githubRequests ??= []).push([action, args.request.version]);
            if (action === "head") return { version: revision };
            if (action === "remove") return { entries: [] };
            if (action === "tree") return { entries: [{ name: "Trip.md" }], version: revision, truncated: false };
            if (action === "title") return { title: revision, checkIcon: true };
            if (action === "icon") return { content: `---\nbeepky-icon: "${revision === "first" ? "🚋" : "🚲"}"\n---\nPrivate text` };
            throw Error(action);
          }
          if (action === "attach") {
            if (kind === "camera") return {}; // Cancel
            if (kind === "library") return { photo: document.createElement("canvas").toDataURL("image/jpeg").split(",")[1] };
            if (kind === "text") return { text: "Receipt <b>total</b>\n$15.75" };
            return { file: crypto.randomUUID(), name: kind === "documents" ? "Scan.pdf" : "Notes.pdf" };
          }
          if (action === "previewAttachment") {
            window.previewed = args.request.id;
            return {};
          }
          if (action === "pdf") {
            window.pdfName = path[0];
            return;
          }
          if (action === "locations")
            return { entries: [{ id: "files", name: "Notes" }] };
          if (action === "open")
            return {
              files: [
                { name: "Long document name ".repeat(6) + ".md", content: "# First", id: "file:1", version: "one" },
                { name: "Other.md", content: "# Other", id: "file:2", version: "one" },
              ],
              errors: [],
            };
          if (action === "list")
            return {
              entries: [
                path.length
                  ? { name: "Trip.md", directory: false }
                  : { name: "Plans", directory: true },
              ],
            };
          if (action === "read")
            return {
              content: [
                "# Lisbon",
                "- [x] Book tickets",
                "$x^2$",
                "$$\\frac{x}{2} \\in \\mathbb{R}$$",
                "```mermaid\nflowchart LR\nArrival --> Departure\n```",
              ].join("\n\n"),
              version: "one",
            };
          if (action === "version") return { version: "one" };
          return { entries: [] };
        }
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
    } else {
      assert.equal(await button("Open file").count(), 0);
      await button("Checklist").waitFor();
      await page.evaluate(() => {
        localStorage.setItem("beepky.note.board", JSON.stringify({
          id: "board", scope: "Inbox", text: "A long sticky ".repeat(80),
        }));
        window.dispatchEvent(new Event("notes-changed"));
      });
      await menu("Sticky board");
      const board = page.getByRole("region", { name: "Sticky board" });
      assert.equal(await page.getByRole("dialog").count(), 0);
      assert.equal(await board.getByRole("searchbox").count(), 0);
      assert.equal(await board.locator('.md-path [aria-current="page"]').innerText(), "Sticky board");
      const sheet = board.locator(".sticky-sheet");
      for (const width of [400, 1110]) {
        await page.setViewportSize({ width, height: 780 });
        assert.ok(await sheet.evaluate((el) =>
          Math.abs(parseFloat(getComputedStyle(el).rotate)) > 0 &&
          el.offsetWidth === el.offsetHeight && el.scrollWidth <= el.clientWidth &&
          el.querySelector("small").getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom,
        ), "Long sticky previews keep the attachment label inside the card");
      }
      const paperState = () => sheet.evaluate(async (el) => {
        await Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished));
        const { rotate, transform } = getComputedStyle(el);
        return { rotate, transform, width: el.getBoundingClientRect().width };
      });
      const resting = await paperState();
      await sheet.hover();
      const lifted = await paperState();
      assert.equal(lifted.rotate, "0deg");
      assert.equal(await sheet.locator(".board-open").evaluate((el) => getComputedStyle(el).opacity), "1");
      await page.mouse.down();
      assert.ok((await paperState()).width < lifted.width, "Pressing the sticky compresses the paper");
      await page.mouse.up();
      assert.equal(await page.evaluate(() => window.openedNote), "board");
      await page.emulateMedia({ reducedMotion: "reduce" });
      assert.deepEqual(await paperState(), resting, "Reduced motion keeps the hovered paper still");
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.keyboard.press("Escape");
      await board.waitFor({ state: "hidden" });
      const tip = page.getByRole("tooltip");
      const actions = button("File actions");
      await actions.hover();
      await tip.waitFor();
      assert.equal(await tip.innerText(), "File actions");
      const bubble = await tip.boundingBox();
      assert.ok(bubble.y > 0 && bubble.x + bubble.width < 1110);
      assert.equal(await actions.getAttribute("title"), "");
      await page.keyboard.press("Escape");
      await tip.waitFor({ state: "hidden" });
      await page.mouse.move(400, 400);
      assert.equal(await actions.getAttribute("title"), "File actions");
      await button("Show locations").focus();
      await tip.waitFor();
      assert.equal(await tip.locator("kbd").innerText(), "⌘E");
      assert.equal(await button("Show locations").getAttribute("aria-describedby"), await tip.getAttribute("id"));
      await button("Show locations").click();
      await tip.waitFor({ state: "hidden" });
      await button("Add location").click();
      const drives = page.getByRole("dialog", { name: "Add location" });
      await drives.getByText("work@example.com").waitFor();
      assert.deepEqual(
        await drives.locator(".md-drive-logo").evaluateAll((logos) =>
          logos.map((logo) => logo.getBoundingClientRect().width),
        ),
        [24, 24, 24, 24],
      );
      assert.equal(
        await drives.locator(".md-drives").evaluate((el) => getComputedStyle(el).borderWidth),
        "0px",
      );
      assert.ok(await drives.getByRole("combobox").evaluate((el) => document.activeElement === el));
      const folderInput = drives.getByRole("combobox");
      await drives.getByRole("option", { name: "Downloads" }).waitFor();
      await folderInput.fill("~/DE");
      const matches = await drives.getByRole("option").allTextContents();
      assert.deepEqual(matches.map((row) => row.trim()), ["Desktop", "Development"]);
      await folderInput.press("ArrowDown");
      await folderInput.press("Enter");
      await drives.getByRole("option", { name: "My Project" }).click();
      assert.equal(await folderInput.inputValue(), "~/Development/My Project/");
      await page.keyboard.press("Backspace");
      assert.equal(await folderInput.inputValue(), "~/Development/");
      await drives.getByRole("button", { name: "Back", exact: true }).click();
      assert.equal(await folderInput.inputValue(), "~/");
      await folderInput.fill("work");
      assert.equal(await drives.getByRole("option").count(), 1);
      // A green page icon must not tint the picker selection.
      assert.ok(await drives.getByRole("option", { selected: true }).evaluate((row) => {
        row.style.setProperty("--link-accent", "lime");
        const selected = getComputedStyle(row).backgroundColor;
        row.style.backgroundColor = "var(--selected)";
        return selected === getComputedStyle(row).backgroundColor;
      }), "Location selection uses the standard highlight, not the document accent");
      await page.keyboard.press("Escape");
      await drives.waitFor({ state: "hidden" });
      await page.getByTitle("/docs/Intro.md", { exact: true }).click();
      await page.getByRole("navigation", { name: "Documentation" }).waitFor();
      const wrapped = page.locator('.md-docs button[title$="/Installation.md"]');
      assert.ok(await wrapped.evaluate((row) => {
        const icon = row.querySelector("svg").getBoundingClientRect();
        const text = row.querySelector("span").getBoundingClientRect();
        const line = parseFloat(getComputedStyle(row).lineHeight);
        return text.height > line &&
          Math.abs(icon.y + icon.height / 2 - text.y - line / 2) <= 1;
      }), "File icons align with the first line of a long title");
      const publish = button("Publish");
      await publish.waitFor();
      const toast = page.getByRole("alert").filter({ hasText: "MCP draft unavailable" });
      await toast.waitFor();
      assert.equal(await toast.getByText("Reload from disk…").count(), 0);
      assert.ok(await toast.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return getComputedStyle(el).position === "fixed" &&
          box.right === innerWidth - 16 && box.bottom === innerHeight - 16;
      }));
      const body = page.locator(".md-body");
      const beforeDismiss = await body.boundingBox();
      await button("Dismiss").click();
      await toast.waitFor({ state: "hidden" });
      assert.deepEqual(await body.boundingBox(), beforeDismiss);
      assert.ok(await publish.evaluate((el) => {
        const divider = getComputedStyle(el, "::after");
        return el === el.parentElement.firstElementChild && divider.width === "1px";
      }));
      // Leave space for the document navigation and locations at the same time.
      const wide = 1744;
      await page.setViewportSize({ width: wide, height: 380 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await button("Hide locations").click();
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.evaluate(() => {
        window.slides = [];
        document.addEventListener("animationstart", (event) => {
          if (event.animationName !== "locations-slide") return;
          const panel = getComputedStyle(document.documentElement, event.pseudoElement);
          window.slides.push([panel.animationDirection, panel.left, panel.top, panel.transform]);
        });
      });
      const checkPathCenter = async () => {
        const path = await page.getByLabel("Document path", { exact: true }).boundingBox();
        assert.ok(Math.abs(path.x + path.width / 2 - page.viewportSize().width / 2) <= 1,
          "Breadcrumbs stay centered in the window");
      };
      await checkPathCenter();
      const toggle = await button("Show locations").elementHandle();
      await button("Show locations").click();
      const list = page.locator(".md-locations > .md-sidebar-scroll");
      const other = list.getByTitle("/other/Intro.md", { exact: true });
      await other.waitFor();
      assert.equal(await other.evaluate((el) => getComputedStyle(el).fontSize), "15px");
      assert.deepEqual(await list.locator("details").first().evaluate((section) => {
        const row = section.querySelector("[data-nav-item]");
        return [getComputedStyle(section.querySelector("summary")).fontSize,
          row.offsetHeight, getComputedStyle(row).gap, row.querySelector("svg").getBoundingClientRect().width];
      }), ["13px", 36, "10px", 18]);
      assert.equal(await page.getByLabel("Document text").evaluate((el) => getComputedStyle(el).fontSize), "17px");
      assert.ok(await toggle.evaluate((button) => {
        const style = getComputedStyle(button);
        const selected = document.createElement("span");
        selected.style.background = "var(--sidebar-item-selected)";
        button.after(selected);
        const expected = getComputedStyle(selected).backgroundColor;
        selected.remove();
        return button.ariaExpanded === "true" && style.backgroundColor === expected;
      }), "The open toggle uses the sidebar selection color");
      const width = await list.evaluate((el) => el.clientWidth);
      await button("Expand Section 1").click();
      await button("Expand Archive").click();
      const row = (path) => list.getByTitle(`/other/${path}`, { exact: true });
      for (const [from, to] of [["Section 1", "Archive"], ["Archive", "Section 1"]]) {
        const source = row(`${from}/Move.md`);
        assert.equal(await source.innerText(), from === "Archive" ? "A page to move" : "Move.md");
        const destination = from === "Archive" ? row(`${to}/Intro.md`) : row(to);
        await source.locator("span").dragTo(destination);
        await row(`${to}/Move.md`).waitFor();
        assert.equal(await source.count(), 0);
        await button("View options").click();
        await button("Documentation view").click();
      }
      await button("Collapse Archive").click();
      for (let depth = 2; depth <= 8; depth++)
        await button(`Expand Section ${depth}`).click();
      await list.locator('[title$="/Section 8/Intro.md"]').waitFor();
      assert.deepEqual(await list.evaluate((panel) => {
        panel.scrollTop = 0;
        const top = panel.getBoundingClientRect().top;
        return [...panel.querySelectorAll("summary, .md-group")].map((heading) => {
          panel.scrollTop += heading.getBoundingClientRect().top - top + 16;
          return heading.getBoundingClientRect().top - top;
        });
      }), [0, 0, 0], "Pinned, Recent and Locations each stick below the toolbar");
      await page.setViewportSize({ width: wide, height: 580 });
      assert.ok(await list.evaluate((panel) => {
        const card = panel.querySelectorAll(".md-location-card")[1];
        panel.scrollTop = 0;
        panel.scrollTop = card.getBoundingClientRect().top - panel.getBoundingClientRect().top;
        const heading = panel.querySelector(".md-group").getBoundingClientRect();
        return heading.top === panel.getBoundingClientRect().top &&
          card.getBoundingClientRect().top === heading.bottom;
      }), "Sticky locations sit below the section heading");
      await page.setViewportSize({ width: wide, height: 380 });
      assert.ok(
        await list.evaluate((el, width) => {
          el.scrollTop = el.scrollHeight;
          return (
            el.scrollTop > 0 &&
            el.clientWidth === width &&
            el.offsetWidth === width &&
            getComputedStyle(el).scrollbarWidth === "none"
          );
        }, width),
        "Scrolling doesn't narrow the location list",
      );
      const footer = page.locator(".md-sidebar-footer");
      assert.ok(await footer.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return box.top === el.previousElementSibling.getBoundingClientRect().bottom &&
          box.bottom === innerHeight - 8 && el.scrollWidth <= el.clientWidth;
      }), "Sidebar actions stay below the scrolled file list");
      await footer.getByRole("button", { name: "Sticky board 1" }).click();
      assert.equal((await board.boundingBox()).x, (await page.locator(".md-locations").boundingBox()).width);
      await button("Back from sticky board").click();
      await button("Open settings").click();
      await button("Close settings").click();
      assert.equal(await list.getByRole("button", { name: /^Git for / }).count(), 0);
      assert.equal(await list.locator(".md-location-card").first().evaluate((el) => el.offsetHeight), 36);
      const divider = page.getByLabel("Resize sidebar");
      for (const size of ["default", "minimum"]) {
        if (size === "minimum") await divider.press("Home");
        await checkPathCenter();
        assert.ok(await list.evaluate((list) => {
          const tools = document.querySelector(".md-tools");
          const style = getComputedStyle(tools);
          const header = tools.getBoundingClientRect();
          const sidebar = list.closest("nav").getBoundingClientRect();
          return style.backgroundColor === "rgba(0, 0, 0, 0)" &&
            style.borderRightWidth === "0px" && header.top === sidebar.top &&
            header.right === sidebar.right && header.bottom === list.getBoundingClientRect().top;
        }), `The sidebar extends behind the transparent toolbar (${size})`);
        const icons = page.locator(":is(.md-tools, .md-actions, .md-sidebar-footer > div) > button[aria-label]:visible");
        const side = size === "minimum" ? 28 : 34;
        assert.ok(await icons.evaluateAll((buttons, side) => buttons.every((button) => {
          const icon = button.querySelector("svg").getBoundingClientRect();
          return button.offsetWidth === side && button.offsetHeight === side &&
            icon.width === 17 && icon.height === 17;
        }), side), `Top and bottom icon buttons match (${size})`);
        for (const docs of [false, true]) {
          if (docs) {
            await button("View options").click();
            const options = page.locator("#md-location-options:popover-open");
            await options.waitFor();
            assert.ok((await options.boundingBox()).x >= 6);
            assert.ok((await button("Hide empty folders").boundingBox()).width > 160);
            await button("Documentation view").click();
          }
          assert.ok(
            await list.evaluate((panel) => {
              const labels = panel.querySelectorAll(
                '.md-branch [data-nav-item][title^="/other/"] > span',
              );
              return (
                panel.scrollWidth === panel.clientWidth &&
                labels.length >= 16 &&
                [...labels].every(
                  (label) =>
                    label.clientWidth >= 64 && label.clientHeight <= 72,
                )
              );
            }),
            `Nested labels fit the sidebar (${size}, docs=${docs})`,
          );
        }
        await button("View options").click();
        await button("Documentation view").click();
      }
      await divider.dblclick();
      await other.click();
      await page.locator('.md-path [title="/other/Intro.md"][aria-current="page"]').waitFor();
      assert.ok(await list.getByTitle("/docs", { exact: true }).isVisible());
      await button("Hide locations").click();
      await list.waitFor({ state: "detached" });
      await page.waitForFunction(() => window.slides.length === 2);
      assert.ok(await toggle.evaluate((button) => button.isConnected), "The same toggle stays mounted");
      assert.deepEqual(await page.evaluate(() => window.slides), [
        ["normal", "0px", "0px", "none"],
        ["reverse", "0px", "0px", "none"],
      ]);
      await page.setViewportSize({ width: 1110, height: 780 });
      const folder = page.locator(".md-docs .md-folder").first();
      await folder.locator("[data-nav-item]").hover();
      assert.ok(await folder.evaluate((row) => {
        const transparent = "rgba(0, 0, 0, 0)";
        return getComputedStyle(row).backgroundColor !== transparent &&
          [...row.children].every((button) => getComputedStyle(button).backgroundColor === transparent);
      }), "Book navigation highlights the whole folder row once");
      const pages = page.getByRole("navigation", { name: "Documentation" });
      await pages.getByTitle("/other/Reference.md").dragTo(pages.getByTitle("/other/Examples.md"));
      assert.equal(await pages.getByLabel("Sort book pages").inputValue(), "manual");
      assert.deepEqual(await pages.locator(":scope > .md-branch > button").allTextContents(),
        ["Reference", "Examples", "Installing the editor on a new computer for the first time", "Intro"]);
      await pages.getByLabel("Expand Section 1", { exact: true }).click();
      await pages.getByTitle("/other/Section 1/Move.md").dragTo(pages.getByTitle("/other/Archive", { exact: true }));
      await row("Archive/Move.md").waitFor();
      await button("Hide locations").click();
      await list.waitFor({ state: "detached" });
      const image = page.getByAltText("Shore");
      await image.hover();
      await button("Polaroid frame for Shore").click();
      for (const width of [1110, 420]) {
        await page.setViewportSize({ width, height: 600 });
        const photo = await image.evaluate(async (img) => {
          await img.decode();
          const style = getComputedStyle(img.parentElement);
          const page = img.closest(".md-prose");
          const frame = img.parentElement.getBoundingClientRect();
          const column = img
            .closest(".rich-editor-surface")
            .getBoundingClientRect();
          return {
            offset: frame.x + frame.width / 2 - (column.x + column.width / 2),
            lip: parseFloat(style.paddingBottom),
            edge: parseFloat(style.paddingTop),
            overflow: page.scrollWidth - page.clientWidth,
            ratio: img.width / img.height,
          };
        });
        assert.ok(
          Math.abs(photo.offset) <= 1 &&
            photo.lip > photo.edge &&
            photo.edge > 0 &&
            photo.overflow <= 1 &&
            Math.abs(photo.ratio - 1.6) < 0.02,
          JSON.stringify(photo),
        );
      }
      await page.setViewportSize({ width: 1110, height: 780 });
      await menu("Settings");
      const panel = page.getByRole("dialog", { name: "Settings" });
      assert.equal(await panel.evaluate((el) => getComputedStyle(el).outlineStyle), "none");
      assert.match(await page.locator(".md-workspace").evaluate((el) => getComputedStyle(el).filter), /blur/);
      await button("Writing space").click();
      const choose = async (label, name) => {
        await page.getByRole("combobox", { name: label }).click();
        await page.getByRole("option", { name, exact: true }).click();
      };
      const background = (selector) =>
        page
          .locator(selector)
          .evaluate((el) => getComputedStyle(el).backgroundColor);
      await choose("Edit for", "This location");
      assert.equal(await page.getByRole("combobox", { name: "Space theme" }).count(), 0);
      await choose("Writing style", "Technical");
      for (const scheme of ["Light", "Dark"]) {
        await button("App theme").click();
        await button(scheme).click();
        await button("Writing space").click();
        assert.equal(await background(".md-page"), await background(".md-app"));
        assert.match(
          await page.locator(".writing-sample").evaluate(el => getComputedStyle(el).fontFamily),
          /Geist Mono/,
        );
      }
      await button("App theme").click();
      await button("Auto").click();
      await button("Writing space").click();
      await page.emulateMedia({ colorScheme: "light" });
      await page.locator("html:not(.dark)").waitFor();
      assert.equal(await background(".md-page"), "rgb(255, 255, 255)");
      await button("Use app defaults").click();
      assert.equal(await page.locator("[data-blueprint]").count(), 0);
      await button("Close settings").hover();
      await page.locator("dialog[open]").getByRole("tooltip").waitFor();
      assert.equal(await tip.innerText(), "Close settings");
      await button("Close settings").click();
      assert.equal(await button("Metadata").count(), 0);
      await menu("Metadata…");
      assert.equal(await background(".md-metadata"), "rgb(255, 255, 255)");
      const inspector = page.locator(".md-metadata");
      const inspectorBox = await inspector.boundingBox();
      await button("Find in document").click();
      const findBox = await page.locator(".md-find").boundingBox();
      assert.ok(findBox.x + findBox.width < inspectorBox.x);
      assert.deepEqual(await inspector.boundingBox(), inspectorBox);
      await button("Close find").click();
      await button("Add property").click();
      const property = page.locator(".md-property").last();
      await property.locator("textarea").fill("Long metadata value. ".repeat(90));
      assert.ok(
        await property.evaluate((row) => {
          const label = row.querySelector("input").getBoundingClientRect();
          const value = row.querySelector("textarea");
          const remove = row.querySelector("button").getBoundingClientRect();
          return (
            label.bottom < value.getBoundingClientRect().top &&
            remove.top < label.bottom &&
            value.clientWidth === row.clientWidth &&
            value.scrollHeight <= value.clientHeight + 1 &&
            row.parentElement.scrollHeight > row.parentElement.clientHeight
          );
        }),
        "Metadata values grow below their labels; only the panel scrolls",
      );
      await button("Close metadata").click();
    }
    await menu("Source", mobile ? "Edit" : undefined);
    const field = page.getByLabel("Markdown source");
    await field.fill(draft);
    if (mobile) await browse.waitFor();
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
      const layout = await field.evaluate(async (source) => {
        await document.fonts.ready;
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        );
        const buttons = document.querySelectorAll(".md-page header button");
        return {
          width: document.documentElement.scrollWidth,
          font: parseFloat(getComputedStyle(source).fontSize),
          rail: document.querySelector("aside.md-library")?.offsetWidth,
          navigationText: document.querySelector(".md-mobile-bar")?.innerText.trim(),
          controls: Array.from(buttons, (button) => ({
            name: button.ariaLabel || button.innerText,
            ...button.getBoundingClientRect().toJSON(),
          })).filter((b) => b.width),
        };
      });
      assert.equal(layout.width, width, label);
      assert.equal(await field.inputValue(), draft, label);
      assert.ok(await button("File actions").isVisible(), label);
      if (!mobile) {
        assert.equal(layout.font, 14, label);
        assert.equal(await button("Publish").count(), 0);
        assert.ok(await page.getByLabel("Unsaved changes").evaluate((dot) => {
          const box = dot.getBoundingClientRect();
          const name = dot.previousElementSibling.getBoundingClientRect();
          const path = dot.closest(".md-path").getBoundingClientRect();
          return box.width === 6 && box.left > name.right && box.right <= path.right + 1;
        }), label);
        const search = button("Search locations");
        assert.ok(await search.isVisible(), label);
        assert.ok(await search.evaluate((el) => !!el.closest(".md-tools")), label);
        const beforeFind = await field.boundingBox();
        await page.keyboard.press("Meta+f");
        const find = page.getByRole("search", { name: "Document" });
        await find.waitFor();
        const box = await find.boundingBox();
        const actions = await button("File actions").boundingBox();
        assert.ok(box.y >= actions.y + actions.height, label);
        assert.ok(box.x >= 0 && box.x + box.width <= width, label);
        assert.deepEqual(await field.boundingBox(), beforeFind, label);
        assert.ok(box.y >= beforeFind.y && box.y + box.height <= beforeFind.y + 48, label);
        await button("Close find").click();
        assert.deepEqual(await field.boundingBox(), beforeFind, label);
      }
      if (mobile) {
        assert.equal(layout.rail, undefined, label);
        assert.equal(layout.navigationText, "", label);
        assert.ok(layout.font >= 16, `Source font: ${label}`);
        assert.ok(await browse.isVisible(), label);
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
      const goTo = page.getByRole("complementary", { name: "Home" });
      const cards = goTo.locator(".md-home-group");
      await button("Show sidebar").waitFor();
      await button("Show sidebar").click();
      assert.equal((await goTo.boundingBox()).width, 260);
      await page.setViewportSize({ width: 466, height: 678 });
      await goTo.waitFor({ state: "detached" });
      await page.setViewportSize({ width: 951, height: 669 });
      await goTo.waitFor();
      assert.equal(await field.inputValue(), draft);
      const more = button("File actions");
      await more.click();
      const menuBox = await page.getByLabel("File actions menu", { exact: true }).boundingBox();
      const anchor = await more.boundingBox();
      assert.ok(Math.abs(menuBox.x + menuBox.width - anchor.x - anchor.width) < 1);
      assert.ok(menuBox.y >= anchor.y + anchor.height);
      await page.keyboard.press("Escape");
      await button("Close file").click();
      await page.getByLabel("Document text").waitFor();
      assert.equal(await page.locator(".md-capture-actions").count(), 0);
      assert.equal(await goTo.locator('[aria-current="page"]').count(), 0);
      await more.click();
      const quick = page.locator(".md-quick-actions");
      await quick.getByText("Open file…").waitFor();
      assert.ok((await quick.boundingBox()).height < 200);
      await page.keyboard.press("Escape");
      await cards.getByText(/Long document name/).first().click();
      await page.getByRole("heading", { name: "Unpublished" }).waitFor();
      await button("Hide sidebar").click();
      await browse.click();
      await cards.getByText("Other.md").click();
      await page.getByRole("heading", { name: "Other" }).waitFor();
      await menu("Back", "View");
      await page.getByRole("heading", { name: "Unpublished" }).waitFor();
      await page.getByLabel("Unsaved changes").waitFor();
      await page.setViewportSize({ width: 320, height: 568 });
      await browse.waitFor();
      const tools = page.locator(".md-document-sidebar");
      const tab = name => tools.getByRole("tab", { name });
      await button("Document sidebar").click();
      await tools.getByRole("button", { name: "Second" }).waitFor();
      assert.equal(await tab("Outline").getAttribute("aria-selected"), "true");
      await tab("Outline").press("ArrowRight");
      await tools.getByText("Add property").click();
      await tools.getByLabel("Property name 1").fill("author");
      await tab("Book").click();
      await tools.getByText(/four Markdown pages/).waitFor();
      await tab("Metadata").click();
      assert.equal(await tools.getByLabel("Property name 1").inputValue(), "author");
      assert.ok(await tools.evaluate(el => [...el.querySelectorAll('[role=tab], [role=tabpanel]')].every(item => item.scrollWidth <= item.clientWidth + 1)));
      await tools.getByRole("button", { name: "Cancel" }).click();
      assert.ok(await button("Document sidebar").evaluate(el => el === document.activeElement));
      assert.equal(await button("Document sidebar").getAttribute("data-glass"), "slider.horizontal.3");
      await button("Document sidebar").click();
      assert.equal(await tab("Metadata").getAttribute("aria-selected"), "true");
      await tab("Outline").click();
      await tools.getByRole("button", { name: "Second" }).click();
      await tools.waitFor({ state: "detached" });
      await button("File actions").click();
      assert.equal(await button("File").getAttribute("aria-pressed"), "true");
      assert.ok(await button("Find in document").isVisible());
      assert.ok(await button("Recent notes").isVisible());
      await button("Edit").press("Space");
      assert.equal(await button("Edit").getAttribute("aria-pressed"), "true");
      await button("Find in document").click();
      await page
        .getByRole("textbox", { name: "Find in document" })
        .fill("Second");
      await page.getByText("1/1", { exact: true }).waitFor();
      await button("Close find").click();
      await menu("Open pages", "View");
      await cards.getByText("Other.md").click();
      const staysPut = async (control, panel) => {
        const box = await control.boundingBox();
        assert.ok(box.height >= 44 && box.width >= 44);
        assert.ok(
          await panel.evaluate((el) => {
            const before = el.scrollTop;
            el.scrollTop = before ? 0 : 500;
            return el.scrollTop !== before;
          }),
        );
        assert.deepEqual(await control.boundingBox(), box);
      };
      for (const width of [320, 600]) {
        await page.setViewportSize({ width, height: 300 });
        await menu("Source", "Edit");
        await field.fill(draft + "\nPage text\n".repeat(60));
        await button("Document sidebar").click();
        await tools.getByRole("button", { name: "Third" }).click();
        assert.equal(await field.evaluate(el => document.activeElement === el && el.selectionStart), draft.indexOf("## Third"));
        for (const panel of [field, page.locator(".md-prose")]) {
          if (panel !== field) await menu("Editor", "Edit");
          const header = page.locator(".md-page > header");
          const box = await header.boundingBox();
          const bounds = await panel.boundingBox();
          assert.equal(bounds.y, box.y, "The document scrolls behind the buttons");
          assert.ok(
            await panel.evaluate((el, height) => {
              const style = getComputedStyle(el);
              const rect = el.getBoundingClientRect();
              const hit = document.elementFromPoint(
                rect.x + rect.width / 2, rect.y + height / 2,
              );
              return style.maskImage === "none" &&
                parseFloat(style.paddingTop) >= height && el.contains(hit);
            }, box.height),
            "The space between the floating buttons stays interactive",
          );
          assert.ok(
            await panel.evaluate(
              (el) => parseFloat(getComputedStyle(el).paddingBottom) >= 72,
            ),
          );
          if (panel === field) await staysPut(header, panel);
          else {
            const reduced = width === 600;
            await page.emulateMedia({
              reducedMotion: reduced ? "reduce" : "no-preference",
            });
            const nav = header.locator(".md-mobile-bar");
            const checkBar = async () =>
              nav.evaluate(async (bar) => {
                await Promise.all(bar.getAnimations().map((a) => a.finished));
                const controls = [...bar.querySelectorAll("button")];
                for (const el of [bar.parentElement, bar]) {
                  const style = getComputedStyle(el);
                  if (
                    style.backgroundColor !== "rgba(0, 0, 0, 0)" ||
                    style.backgroundImage !== "none" ||
                    style.boxShadow !== "none"
                  )
                    throw Error(`Opaque navigation: ${el.className}`);
                }
                const bubbles = [
                  ...bar.querySelectorAll(":scope > .md-bubble"),
                ];
                if (
                  bubbles.length !== 4 ||
                  bubbles.some((el) => {
                    const style = getComputedStyle(el);
                    return (
                      style.backdropFilter === "none" ||
                      style.boxShadow === "none" ||
                      style.pointerEvents === "none"
                    );
                  })
                )
                  throw Error("Missing floating navigation controls");
                return controls.every((el) => {
                  const rect = el.getBoundingClientRect();
                  return rect.width >= 44 && rect.height >= 44;
                });
              });
            assert.ok(await checkBar());
            const expanded = await nav.boundingBox();
            await panel.evaluate((el) => {
              el.scrollTop = 500;
            });
            await page.locator(".md-page[data-reading]").waitFor();
            assert.ok(await checkBar());
            assert.deepEqual(await nav.boundingBox(), expanded);
            assert.deepEqual(await header.boundingBox(), box);
            await page.emulateMedia({ reducedMotion: "no-preference" });
          }
        }
        const readingTop = await page
          .locator(".md-prose")
          .evaluate((el) => el.scrollTop);
        assert.ok(readingTop > 0);
        await browse.click();
        const list = goTo.locator(".md-go-list");
        await staysPut(goTo.getByRole("button", { name: "Search notes" }), list);
        await staysPut(button("New note"), list);
        const compose = await button("New note").boundingBox();
        const homeBar = await goTo.locator(".md-home-bar").boundingBox();
        assert.ok(compose.x + compose.width < homeBar.x);
        assert.equal(compose.y, homeBar.y);
        assert.equal(compose.y + compose.height, 294);
        assert.equal(await page.locator(".md-library, .md-divider").count(), 0);
        await button("New note").click();
        await goTo.waitFor({ state: "detached" });
        assert.equal(await page.getByLabel("Document text").textContent(), "");
        await menu("Back", "View");
        await page.getByRole("heading", { name: "Unpublished" }).waitFor();
        await page.getByLabel("Unsaved changes").waitFor();
        await page.waitForFunction(
          (top) => document.querySelector(".md-prose")?.scrollTop === top,
          readingTop,
        );
        await menu("Next page", "View");
      }
      for (const [width, height] of [...sizes, [320, 568]]) {
        await page.setViewportSize({ width, height });
        const split = width >= 900 && height >= 540;
        // Let the media queries switch between the two sidebar preferences.
        await page.evaluate(() => new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ));
        if (!(await goTo.isVisible()))
          await button(split ? "Show sidebar" : "Home").click();
        await goTo.waitFor();
        const frame = page.locator(".md-mobile-frame");
        assert.equal(await frame.evaluate((el) => el.inert), !split);
        if (!split) assert.equal(await frame.evaluate((el) => getComputedStyle(el).filter), "blur(16px)");
        assert.equal(await goTo.locator(".md-go-preview").count(), 0);
        if (split)
          assert.ok(
            (await frame.boundingBox()).x >=
              (await goTo.boundingBox()).width - 1,
          );
        assert.ok(
          await goTo
            .locator(".md-go-list")
            .evaluate((el) => el.scrollWidth <= el.clientWidth),
        );
        assert.ok(
          await goTo
            .locator(
              ".md-go-tools > button, .md-home-bar > button, .md-home-compose, .md-go-tools h3",
            )
            .evaluateAll((items) =>
              items.every(
                (b) =>
                  b.scrollWidth <= b.clientWidth &&
                  (b.tagName === "H3" ||
                    (b.ariaLabel &&
                      (!b.innerText.trim() || b.matches('.md-home-search, .md-home-compose')) &&
                      b.querySelector("svg,img") &&
                      b.offsetHeight >= 44 &&
                      b.offsetWidth >= 44)),
              ),
            ),
        );
        assert.equal(
          await goTo.getByRole("button", { name: "New CSV" }).count(),
          0,
        );
        await button("Add location").press("Enter");
        await goTo.getByRole("button", { name: /^Files folder/ }).waitFor();
        assert.equal(await button("New note").count(), 1);
        await goTo
          .getByRole("button", { name: /^GitHub repository/ })
          .waitFor();
        const addMenu = await goTo
          .locator(".md-go-menu:popover-open")
          .boundingBox();
        assert.ok(addMenu.x >= 0 && addMenu.x + addMenu.width <= width);
        await page.keyboard.press("Escape");
        assert.equal(await goTo.locator(".md-home-bar > button").count(), 2);
        assert.equal(await goTo.locator(":scope > button").count(), 1);
        if (split) {
          await button("File actions").click();
          if (await button("More actions…").isVisible()) await button("More actions…").click();
        } else {
          await button("Browse options").click();
        }
        await button("New CSV").waitFor();
        const popup = await page.locator(":popover-open").boundingBox();
        assert.ok(
          popup.x >= 0 &&
            popup.x + popup.width <= width &&
            popup.y >= 0 &&
            popup.y + popup.height <= height,
        );
        await page.keyboard.press("Escape");
        await page.locator(":popover-open").waitFor({ state: "hidden" });
        if (split) await button("Hide sidebar").click();
        else await page.keyboard.press("Meta+e");
        await goTo.waitFor({ state: "detached" });
        await frame.evaluate((el) =>
          Promise.all(el.getAnimations().map((a) => a.finished)),
        );
        assert.equal((await frame.boundingBox()).width, width);
      }
      await browse.click();
      const notes = goTo.getByRole("button", { name: "Notes", exact: true });
      await notes.hover();
      assert.ok(await notes.evaluate(el => {
        const row = el.closest(".md-go-branch");
        return getComputedStyle(row).backgroundColor !== "rgba(0, 0, 0, 0)" &&
          [...row.children].every(child => getComputedStyle(child).backgroundColor === "rgba(0, 0, 0, 0)");
      }), "Location hover spans the icon, name and creation action");
      await button("Browse Notes").click();
      const home = goTo.getByLabel("Location overview");
      await home.getByText("Continue working").waitFor();
      assert.ok(await goTo.locator(".md-go-list").evaluate((el) => el.scrollWidth <= el.clientWidth));
      await button("Browse options").click();
      await goTo.getByRole("button", { name: "Style for Notes" }).click();
      assert.equal(await page.getByRole("combobox", { name: "Space theme" }).count(), 0);
      const styles = page.getByRole("combobox", { name: "Writing style" });
      await styles.click();
      const options = page.getByRole("listbox", { name: "Writing style" });
      await options.waitFor();
      assert.deepEqual(await options.getByRole("option").allTextContents(), [
        "Default",
        "Editorial",
        "Handwritten",
        "Technical",
      ]);
      for (const [name, family] of [
        ["Default", "Geist"],
        ["Editorial", "Source Serif 4"],
        ["Technical", "Geist Mono"],
        ["Handwritten", "Shantell Sans"],
      ]) {
        await options.getByRole("option", { name }).click();
        const loaded = await page
          .locator(".writing-sample")
          .evaluate(async (el) => {
            const font = getComputedStyle(el).fontFamily;
            const [face] = await document.fonts.load(`16px ${font}`);
            return face?.family.replaceAll('"', "");
          });
        assert.equal(loaded, family);
        if (name !== "Handwritten") await styles.click();
      }
      await page.getByRole("combobox", { name: "Accent color" }).click();
      await page.getByRole("option", { name: "Purple" }).click();
      await button("Close location style").click();
      await button("Back to Locations").click();
      const font = (element) =>
        element.evaluate((el) => getComputedStyle(el).fontFamily);
      assert.match(await font(notes), /Shantell Sans/);
      await button("Browse Notes").click();
      await button("Plans").click();
      assert.match(await font(button("Trip.md")), /Shantell Sans/);
      assert.match(
        await font(goTo.getByLabel("Current path").locator("h3")),
        /Shantell Sans/,
      );
      assert.equal(
        await page
          .locator(".md-browser")
          .evaluate((el) => getComputedStyle(el).backgroundImage),
        "none",
      );
      await button("Browse options").click();
      await goTo.getByText("Create in Notes/Plans").waitFor();
      await goTo.locator(":popover-open").getByText("New note").click();
      await button("Create file in folder").click();
      const destination = page.getByRole("combobox", { name: "Files location" });
      await destination.waitFor();
      assert.equal(
        await destination.evaluate((el) => el.selectedOptions[0].textContent),
        "Notes / Plans",
      );
      await button("Cancel").click();
      await page.keyboard.press("Shift+Escape");
      assert.equal(await browse.isVisible(), false);
      await menu("Exit zen mode", "View");
      await menu("Back", "View");
      // Leave room for the diagram so the manual width toggle starts off.
      await page.setViewportSize({ width: 402, height: 874 });
      await button("Trip.md").click();
      await page.getByRole("heading", { name: "Lisbon" }).waitFor();
      assert.match(
        await font(page.getByLabel("Document text")),
        /Shantell Sans/,
      );
      const task = page.locator(
        '.rich-editor-surface input[type="checkbox"]:checked',
      );
      assert.deepEqual(
        await task.evaluate((el) => {
          const style = getComputedStyle(el);
          return [style.backgroundColor, style.accentColor];
        }),
        ["rgb(185, 162, 255)", "rgb(185, 162, 255)"],
      );
      const diagram = button("Expand Mermaid diagram");
      const label = diagram.locator(".pele-label").first();
      const ink = ".pele-node .sketch-ink path";
      const strokes = diagram.locator(ink);
      await strokes.first().waitFor();
      await label.waitFor();
      // The SVG can be replaced as fonts settle. Read the current label in one evaluation.
      assert.match(await diagram.evaluate((el) => getComputedStyle(el.querySelector(".pele-label")).fontFamily), /Shantell Sans/);
      assert.equal(await strokes.count(), 4); // Hatching and outline for both boxes.
      const hatching = await strokes.first().getAttribute("d");
      assert.match(
        await diagram.locator(".pele-edge > path").first().getAttribute("d"),
        /C/,
      );
      for (const type of ["inline", "block"]) {
        assert.match(
          await font(page.locator(`[data-type="${type}-math"] .mathnormal`)),
          /Shantell Sans/,
        );
      }
      assert.match(await font(page.locator(".mathbb")), /KaTeX_AMS/);
      await menu("Export to PDF…");
      await page.waitForFunction(() => window.pdfName === "Trip.md");
      await page.emulateMedia({ media: "print" });
      assert.ok(await label.isVisible());
      assert.match(await font(label), /Shantell Sans/);
      assert.equal(await button("File actions").isVisible(), false);
      assert.equal(
        await diagram.locator(".editor-mermaid-expand-icon").isVisible(),
        false,
      );
      assert.equal(
        await page
          .locator(".md-page")
          .evaluate((el) => getComputedStyle(el).backgroundImage),
        "none",
      );
      await page.emulateMedia({ media: "screen" });
      await diagram.hover();
      assert.equal(
        await button("Wide diagram").getAttribute("aria-pressed"),
        "false",
      );
      await button("Wide diagram").click();
      assert.equal(
        await button("Wide diagram").getAttribute("aria-pressed"),
        "true",
      );
      await diagram.click();
      assert.match(
        await font(
          page.locator(".editor-mermaid-expanded .pele-label").first(),
        ),
        /Shantell Sans/,
      );
      const enlarged = page.locator(`.editor-mermaid-expanded ${ink}`);
      await enlarged.first().waitFor();
      assert.equal(await enlarged.first().getAttribute("d"), hatching);
      await button("Close diagram").click();
      await browse.click();
      const card = goTo.getByRole("group", { name: "Notes" });
      assert.match(
        await font(card.locator("[data-nav-item]")),
        /Shantell Sans/,
      );
      await goTo.getByTitle("Notes/Plans", { exact: true }).click();
      await button("Browse options").click();
      const settings = await button(
        "Location settings for Notes",
      ).boundingBox();
      assert.ok(settings.width > 180 && settings.height <= 56);
      assert.equal(await button("Add location").count(), 0);
      await goTo.getByRole("button", { name: "Style for Notes" }).click();
      await button("Use app defaults").click();
      await button("Close location style").click();
      await button("Browse options").click();
      await button("Return to editor").click();
      assert.doesNotMatch(
        await font(page.getByLabel("Document text")),
        /Shantell Sans/,
      );
      assert.doesNotMatch(await font(label), /Shantell Sans/);
      assert.equal(await strokes.count(), 0);
      await browse.click();
      await goTo.getByTitle("Notes/Plans", { exact: true }).click();
      await button("Back to Notes").click();
      await button("Plans").click();
      await button("Trip.md").waitFor();
      await goTo.getByRole("button", {name:"Search notes"}).click();
      await page.getByRole("searchbox").fill("Trip");
      await page.getByRole("option").click();
      await page.getByRole("heading", { name: "Lisbon" }).waitFor();
      await browse.click();
      await button("Browse options").click();
      await button("Note without a folder").click();
      await button("Sticky note").click();
      await page.getByLabel("Sticky text").fill("Private note");
      await button("Note options").click();
      await button("Insert into document").click();
      await page.getByText("Private note", { exact: true }).waitFor();
      await menu("Page icon…", "Edit");
      const picker = page.getByRole("dialog", { name: "Page icon" });
      assert.ok(
        await picker
          .locator(".md-icon-grid")
          .first()
          .evaluate((el) => el.scrollWidth <= el.clientWidth),
      );
      await button("Close page icon").click();
      await menu("Source", "Edit");
      const mobileTable =
        "| Item | Cost |\n| --- | --- |\n" + "| Apple | 1 |\n".repeat(32);
      await field.fill(mobileTable);
      await menu("Editor", "Edit");
      await page.locator(".tableWrapper td").first().click();
      await button("Wide table").click();
      await page.locator("[data-table-wide]").waitFor();
      await button("Focus table").click();
      await button("Exit table focus").waitFor();
      const wrapper = page.locator("[data-table-focus]");
      const top = await wrapper.locator("th").first().boundingBox();
      assert.ok(
        await wrapper.evaluate((el) => {
          el.scrollTop = 500;
          return el.scrollTop > 0;
        }),
      );
      assert.ok(
        Math.abs(
          (await wrapper.locator("th").first().boundingBox()).y - top.y,
        ) < 6,
      );
      await button("Exit table focus").click();
      await menu("Source", "Edit");
      assert.equal(await field.inputValue(), mobileTable);

      await page.setViewportSize({ width: 390, height: 844 });
      await field.fill("First paragraph\n\n" + "More text\n\n".repeat(60));
      await menu("Editor", "Edit");
      const paragraph = page.getByText("First paragraph", { exact: true });
      const original = await paragraph.boundingBox();
      await menu("Add sticky", "Edit");
      await page.getByLabel("Sticky text").fill("Private thought");
      await button("Done").click();
      const paper = button("Edit sticky: Private thought");
      await paper.waitFor();
      assert.deepEqual(await paragraph.boundingBox(), original);
      const touch = await page.context().newCDPSession(page);
      let timestamp = Date.now() / 1000;
      const move = (type, x, y) =>
        touch.send("Input.dispatchTouchEvent", {
          type,
          timestamp: (timestamp += 0.1),
          touchPoints: x ? [{ x, y }] : [],
        });
      await move("touchStart", 80, 320);
      await move("touchMove", 280, 318);
      await page.waitForFunction(() =>
        document.querySelector(".mobile-pulling"),
      );
      assert.ok((await paper.boundingBox()).x > -30);
      await move("touchEnd");
      await page.waitForFunction(
        () => !document.querySelector(".mobile-margins").style.translate,
      );
      assert.deepEqual(await paragraph.boundingBox(), original);
      await move("touchStart", 100, 440);
      await move("touchMove", 116, 340);
      await move("touchMove", 225, 260);
      await page.waitForFunction(
        () => document.querySelector(".md-prose").scrollTop > 0,
      );
      await move("touchEnd");
      assert.equal((await paragraph.boundingBox()).x, original.x);
      const pageBlur = () => page.locator(".md-page").evaluate(el => getComputedStyle(el).filter);
      const panelX = key => tools.locator(`[data-panel=${key}]`).evaluate(el => el.getBoundingClientRect().x);
      const selectedTab = name => tools.getByRole("tab", { name, selected: true }).waitFor();
      const dragRightPanel = async (from, to) => {
        await move("touchStart", from, 320);
        await move("touchMove", to, 320);
      };
      await dragRightPanel(380, 255);
      await page.locator(".md-document-sidebar[data-swiping]").waitFor();
      assert.match(await pageBlur(), /^blur\(5\./);
      assert.equal(await panelX("outline"), 8 + 390 - 125);
      await move("touchCancel");
      await tools.waitFor({ state: "detached" });
      assert.equal(await pageBlur(), "none");
      await dragRightPanel(380, 255);
      await move("touchEnd");
      await selectedTab("Outline");
      await page.locator(".md-document-sidebar:modal").waitFor();
      assert.equal(await panelX("outline"), 8);
      assert.equal(await pageBlur(), "blur(16px)");
      await touch.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "reduce" }] });
      assert.equal(await pageBlur(), "none");
      await touch.send("Emulation.setEmulatedMedia", { features: [] });
      const pills = () => tools.locator('[role="tab"]').evaluateAll(buttons => buttons.map(button => ({
        width: button.getBoundingClientRect().width,
        opacity: Number(getComputedStyle(button.querySelector("span")).opacity),
      })));
      const initialPills = await pills();
      await dragRightPanel(260, 145);
      await tools.locator('[data-panel="metadata"]:visible').waitFor();
      assert.equal(await panelX("outline"), 8 - 115);
      assert.equal(await panelX("metadata"), 8 + 390 - 115);
      const [outgoing, incoming] = await pills();
      assert.ok(outgoing.width < initialPills[0].width && incoming.width > initialPills[1].width);
      assert.ok(Math.abs(incoming.opacity - 115 / 390) < 0.01);
      assert.ok(Math.abs(outgoing.opacity + incoming.opacity - 1) < 0.01);
      await move("touchCancel");
      await tools.locator('[data-panel="metadata"]').waitFor({ state: "hidden" });
      assert.deepEqual(await pills(), initialPills);
      await dragRightPanel(260, 145);
      await move("touchEnd");
      await selectedTab("Metadata");
      assert.equal((await pills())[1].opacity, 1, "No delayed tab animation after the panel settles");
      assert.ok(await tab("Metadata").evaluate(el => el === document.activeElement));
      await tools.getByText("Add property").click();
      await tools.getByLabel("Property name 1").fill("author");
      await dragRightPanel(260, 145);
      await move("touchEnd");
      await selectedTab("Book");
      await dragRightPanel(120, 240);
      await move("touchEnd");
      await selectedTab("Metadata");
      assert.equal(await tools.getByLabel("Property name 1").inputValue(), "author");
      await dragRightPanel(15, 140);
      await move("touchEnd");
      await tools.waitFor({ state: "detached" });
      assert.equal(await pageBlur(), "none");
      await page.emulateMedia({ reducedMotion: "reduce" });
      await dragRightPanel(380, 255);
      assert.equal(await tools.count(), 0);
      await move("touchEnd");
      await selectedTab("Metadata");
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.keyboard.press("Escape");
      await tools.waitFor({ state: "detached" });
      const sliding = page.locator(".md-mobile[data-swiping]");
      const editorPanel = page.locator(".md-mobile-frame");
      await move("touchStart", 14, 320);
      await move("touchMove", 54, 320);
      await sliding.waitFor();
      assert.equal((await editorPanel.boundingBox()).x, 0);
      assert.equal((await sliding.locator(".md-go-list").boundingBox()).x, 40 - 390);
      await move("touchEnd");
      await sliding.waitFor({ state: "detached" });
      assert.equal((await editorPanel.boundingBox()).x, 0);
      assert.equal(await page.locator(".md-home").count(), 0);
      await move("touchStart", 14, 320);
      await move("touchMove", 130, 320);
      await sliding.waitFor();
      assert.equal((await editorPanel.boundingBox()).x, 0);
      const blur = () => editorPanel.evaluate(el => getComputedStyle(el).filter);
      assert.match(await blur(), /^blur\(4\./);
      const homeTools = await sliding.locator(".md-home-bar").boundingBox();
      assert.equal((await sliding.locator(".md-go-list").boundingBox()).x, 116 - 390);
      await move("touchEnd");
      await sliding.waitFor({ state: "detached" });
      await goTo.waitFor();
      await touch.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "reduce" }] });
      assert.equal(await blur(), "none");
      await touch.send("Emulation.setEmulatedMedia", { features: [] });
      await move("touchStart", 250, 320);
      await move("touchMove", 90, 318);
      await sliding.waitFor();
      assert.equal((await editorPanel.boundingBox()).x, 0);
      assert.deepEqual(await sliding.locator(".md-home-bar").boundingBox(), homeTools);
      assert.equal((await sliding.locator(".md-go-list").boundingBox()).x, -160);
      await move("touchEnd");
      await goTo.waitFor({ state: "detached" });
      await page.setViewportSize({ width: 951, height: 669 });
      await button("Show sidebar").waitFor();
      assert.ok((await paper.boundingBox()).x > 0);
      await move("touchStart", 14, 320);
      await move("touchMove", 130, 320);
      await sliding.waitFor();
      assert.equal((await sliding.locator(".md-home").boundingBox()).x, 116 - 260);
      await move("touchEnd");
      await sliding.waitFor({ state: "detached" });
      await goTo.waitFor();
      const tucked = await paper.boundingBox();
      const railBox = await page.locator(".mobile-margins").boundingBox();
      const peek = tucked.x + tucked.width - railBox.x;
      assert.ok(peek > 0 && peek < 16, JSON.stringify({ tucked, railBox }));
      await page.setViewportSize({ width: 1180, height: 820 });
      await button("Show sidebar").waitFor();
      await button("Show sidebar").click();
      assert.equal((await goTo.boundingBox()).width, 304);
      assert.ok((await paper.boundingBox()).x > 304);
      await page.setViewportSize({ width: 390, height: 844 });
      await goTo.waitFor({ state: "detached" });
      await browse.click();
      await button("New note").click();
      await page.locator(".rich-editor-surface:focus").waitFor();
      const dock = page.getByRole("toolbar", { name: "Note tools" });
      const writingPositions = () => page.locator(
        ".md-mobile-bar > button, .rich-editor-surface p.is-editor-empty[data-placeholder]",
      ).evaluateAll(nodes => nodes.map(node => {
        const { x, y } = node.getBoundingClientRect();
        return [node.getAttribute("data-placeholder") ?? node.ariaLabel, x, y];
      }));
      const beforeKeyboard = await writingPositions();
      assert.ok(beforeKeyboard.some(([label]) => label === "Start writing…"));
      assert.ok(beforeKeyboard.some(([label]) => label === "Document sidebar"));
      const idle = await dock.boundingBox();
      assert.ok(idle.x <= 20 && idle.width < 150);
      assert.equal(idle.y + idle.height, 844 - 6);
      await page.evaluate(() => document.body.style.setProperty("--bottom", "32px"));
      const indicator = await dock.boundingBox();
      assert.equal(indicator.y + indicator.height, 844 - 24);
      await page.evaluate(() => document.body.style.removeProperty("--bottom"));
      await page.evaluate(() => document.documentElement.style.setProperty("--visual-bottom", "34px"));
      const safe = await dock.boundingBox();
      assert.equal(safe.y + safe.height, 844 - 34);
      await page.evaluate(() => {
        document.documentElement.setAttribute("data-keyboard", "");
        document.documentElement.style.setProperty("--visual-bottom", "320px");
      });
      const typing = await dock.boundingBox();
      assert.deepEqual(await writingPositions(), beforeKeyboard, "Keyboard keeps buttons and placeholder stationary");
      assert.ok(typing.width >= 360 && Math.abs(typing.y + typing.height - (844 - 320)) < 12);
      await button("Start checklist").click();
      await page.keyboard.type("First task");
      const boxes = page.locator('.md-prose input[type="checkbox"]');
      await boxes.first().waitFor();
      assert.equal(await page.locator(".md-capture-actions").count(), 0);
      assert.equal(await boxes.first().evaluate((el) => getComputedStyle(el).borderRadius), "50%");
      await page.keyboard.press("Enter");
      await button("Bold (⌘B)").click();
      await page.keyboard.type("Second task");
      await boxes.first().click();
      await page.locator(".task-item:first-child strong", { hasText: "Second task" }).waitFor();
      await button("Attach").click();
      const attachmentMenu = page.locator(".md-attach:popover-open");
      assert.deepEqual((await attachmentMenu.locator("button").allTextContents()).map(s => s.trim()), [
        "Attach File", "Choose Photo or Video", "Take Photo or Video", "Scan Documents", "Scan Text",
      ]);
      assert.equal(await attachmentMenu.locator("input").count(), 0);
      const before = await page.locator(".rich-editor-surface").innerText();
      await button("Take Photo or Video").click();
      assert.equal(await page.locator(".rich-editor-surface").innerText(), before);
      await button("Attach").click();
      await button("Scan Text").click();
      await page.getByText("Receipt <b>total</b>", { exact: false }).first().waitFor();
      const attached = new Map();
      for (const [label, name] of [["Attach File", "Notes.pdf"], ["Scan Documents", "Scan.pdf"]]) {
        await button("Attach").click();
        await button(label).click();
        const href = await page.getByRole("link", { name }).getAttribute("href");
        attached.set(name, href);
      }
      await button("Attach").click();
      await button("Choose Photo or Video").click();
      await page.locator('.md-prose img[src^="data:image/jpeg;base64,"]').waitFor();
      await menu("Source", "Edit");
      const markdown = await page.getByLabel("Markdown source").inputValue();
      assert.match(markdown, /\$15\.75/);
      await menu("Editor", "Edit");
      for (const [name, href] of attached) {
        assert.ok(markdown.includes(`[${name}](${href})`));
        await page.getByRole("link", { name }).click();
        await page.waitForFunction(value => `beepky-attachments/${window.previewed}` === value, href);
      }

      // The preceding runs have no UIKit bridge (older iOS). Exercise layout
      // handoff, action routing and stale taps with a replying WebKit handler.
      assert.equal(await page.locator("[data-native-glass]").count(), 0);
      await page.addInitScript(() => {
        window.webkit = {
          messageHandlers: {
            beepkyKeyboard: {
              async postMessage(json) {
                window.keyboardTools = JSON.parse(json);
                return window.keyboardTools.length > 0;
              },
            },
            beepkyGlass: {
              async postMessage(json) {
                window.glassLayout = JSON.parse(json);
                return true;
              },
            },
          },
        };
      });
      await page.reload();
      const tapGlass = (id) =>
        page.evaluate((detail) => {
          window.dispatchEvent(new CustomEvent("beepky-glass", { detail }));
        }, id);
      const glassId = async (symbol, accent = false) => {
        await page
          .locator(`[data-glass="${symbol}"][data-native-glass]`)
          .waitFor();
        const item = await page.evaluate(
          (name) => window.glassLayout.find((b) => b.symbol === name),
          symbol,
        );
        assert.equal(item.accent, accent);
        return item.id;
      };
      await page.locator(".rich-editor-surface:focus").waitFor();
      await tapGlass(await glassId("paperclip"));
      await button("Attach File").waitFor();
      await glassId("checklist");
      await tapGlass(await glassId("paperclip"));
      await attachmentMenu.waitFor({ state: "hidden" });
      await page.evaluate(() => document.documentElement.setAttribute("data-keyboard", ""));
      await page.locator("html[data-native-keyboard]").waitFor({ state: "attached" });
      assert.equal(await dock.isVisible(), false, "No second row above the keyboard accessory");
      assert.equal(await dock.locator("[data-native-glass]").count(), 0);
      assert.deepEqual(await page.evaluate(() => window.keyboardTools.slice(0, 2).map(item => item.label)), ["Start checklist", "Attach"]);
      assert.equal(await page.locator(".md-body").evaluate(el => getComputedStyle(el).marginBottom), "0px");
      await page.evaluate(() => {
        const bold = window.keyboardTools.find(item => item.label === "Bold (⌘B)");
        window.dispatchEvent(new CustomEvent("beepky-keyboard", { detail: bold.id }));
      });
      await page.waitForFunction(() => window.keyboardTools.some(item => item.label === "Bold (⌘B)" && item.selected));
      await page.evaluate(() => {
        document.activeElement.blur();
        document.documentElement.removeAttribute("data-keyboard");
      });
      await page.waitForFunction(() => window.keyboardTools.length === 0);
      await dock.waitFor();
      await tapGlass(await glassId("checklist"));
      await button("Remove checklist").waitFor();
      await glassId("chevron.left");
      await dragRightPanel(380, 260);
      await page.waitForFunction(() => window.glassLayout.some(b =>
        b.symbol === "slider.horizontal.3" && b.opacity > 0 && b.opacity < 1));
      await move("touchEnd");
      await page.locator(".md-document-sidebar:modal").waitFor();
      await selectedTab("Metadata");
      await page.waitForFunction(() => window.glassLayout.length === 0);
      await dragRightPanel(15, 290);
      await page.waitForFunction(() => window.glassLayout.some(b =>
        b.symbol === "slider.horizontal.3" && b.opacity > 0 && b.opacity < 1));
      await move("touchEnd");
      await tools.waitFor({ state: "detached" });
      await glassId("chevron.left");
      await move("touchStart", 14, 320);
      await move("touchMove", 130, 320);
      await sliding.waitFor();
      await page.waitForFunction(() => {
        const tools = window.glassLayout.filter((b) => b.grouped);
        return tools.length === 2 && tools.every((b) => b.opacity > 0 && b.opacity < 1) &&
          window.glassLayout.some((b) => b.symbol === "chevron.left" && b.opacity > 0);
      });
      await move("touchCancel");
      await sliding.waitFor({ state: "detached" });
      await glassId("chevron.left");
      await page.emulateMedia({ reducedMotion: "reduce" });
      await move("touchStart", 14, 320);
      await move("touchMove", 130, 320);
      assert.equal((await editorPanel.boundingBox()).x, 0);
      await move("touchEnd");
      await touch.detach();
      await page.emulateMedia({ reducedMotion: "no-preference" });
      const compose = await glassId("square.and.pencil", true);
      await tapGlass(await glassId("gearshape"));
      const preferences = page.getByRole("dialog", { name: "Settings" });
      await preferences.waitFor();
      assert.equal((await preferences.boundingBox()).width, 390);
      assert.ok(await preferences.locator("nav").evaluate(el => el.scrollWidth <= el.clientWidth));
      await button("App theme").click();
      await button("Dark").waitFor();
      await tapGlass(await glassId("chevron.left"));
      await button("Page layout").waitFor();
      await glassId("arrow.counterclockwise");
      await tapGlass(await glassId("xmark"));
      await preferences.waitFor({ state: "detached" });
      await button("Browse options").click();
      await button("Stickies").click();
      await glassId("plus", true);
      await tapGlass(compose);
      assert.ok(
        await page.getByRole("dialog", { name: "Stickies" }).isVisible(),
      );
      await tapGlass(await glassId("chevron.left"));
      await tapGlass(await glassId("square.and.pencil", true));
      await tapGlass(await glassId("ellipsis"));
      await page.getByLabel("File actions menu", { exact: true }).waitFor();
      await page.waitForFunction(() => window.glassLayout.length === 0);

      // Real IndexedDB across WebView reloads; no network beyond the revision check on a hit.
      await page.evaluate(() => localStorage.clear());
      await page.setViewportSize({ width: 1110, height: 780 });
      for (const [revision, hit] of [["first", false], ["first", true], ["second", false]]) {
        await page.goto(`https://${host}/?revision=${revision}`);
        const root = page.locator(".md-go-root");
        await root.click();
        await page.locator(".md-go-children").getByText(revision === "first" ? "🚋" : "🚲").waitFor();
        const calls = await page.evaluate(() => window.githubRequests);
        assert.deepEqual(calls.map(([action]) => action), hit ? ["head"] : ["head", "tree", "title", "icon"]);
        assert.ok(calls.slice(1).every(([, version]) => version === revision));
      }
      const cachedRows = () => page.evaluate(() => new Promise((resolve, reject) => {
        const open = indexedDB.open("beepky.github");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const rows = open.result.transaction("metadata").objectStore("metadata").getAll();
          rows.onsuccess = () => resolve(rows.result);
          rows.onerror = () => reject(rows.error);
          open.result.close();
        };
      }));
      const rows = await cachedRows();
      assert.equal(rows.length, 3, "Only the current revision remains");
      assert.ok(!JSON.stringify(rows).includes("Private text"));
      await button("Browse org/docs · main").click();
      await button("Browse options").click();
      await button("Location settings for org/docs · main").click();
      await button("Disconnect org/docs · main").click();
      await button("Browse org/docs · main").waitFor({ state: "detached" });
      await page.waitForFunction(() => window.githubRequests.some(([action]) => action === "remove"));
      assert.deepEqual(await cachedRows(), []);
    } else {
      const fits = async (control) =>
        assert.ok(
          await control.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
          `Clipped label: ${await control.innerText()}`,
        );
      await button("File actions").click();
      await fits(button("Find in document"));
      await fits(button("Search locations"));
      assert.ok(await button("Add sticky").evaluate((row) => {
        const next = row.nextElementSibling;
        return row.offsetWidth === next.offsetWidth && row.offsetHeight === next.offsetHeight;
      }), "Add sticky uses a full-width, single-line menu row");
      await button("Settings").click();
      await button("Updates").click();
      await button("App theme").click();
      await button("Close settings").click();
      await page.setViewportSize({ width: 1110, height: 780 });
      await button("Show locations").click();
      await button("Location settings for other").click();
      await fits(button("Disconnect other"));
      await button("Close location settings").click();
      await button("Hide locations").click();
      assert.equal(await field.inputValue(), draft);
      await field.fill(draft + "\nPage text\n".repeat(80));
      await page.emulateMedia({ reducedMotion: "reduce" });
      const reopen = async () => {
        await button("File actions").click();
        await button("Hide stickies").click();
        const surface = page.locator(".md-body > textarea, .md-body .rich-editor-surface").first();
        const before = await surface.boundingBox();
        await button("Peek at stickies").hover();
        const preview = page.getByLabel("Margin preview");
        await preview.waitFor();
        assert.deepEqual(await surface.boundingBox(), before, "Peeking leaves the writing column in place");
        await button("File actions").click();
        await preview.waitFor({ state: "hidden" });
        await button("Show stickies").click();
      };
      await field.evaluate((source) => {
        source.scrollTop = 850;
      });
      assert.equal(await button("Add sticky").count(), 0);
      await menu("Add sticky");
      const stickies = page.getByLabel("Sticky text");
      const note = stickies.first();
      assert.equal(await stickies.count(), 1);
      assert.equal(await page.getByLabel("Note view").count(), 0);
      assert.ok(await note.evaluate((el) => document.activeElement === el));
      assert.equal(await button("Delete note").isVisible(), false);
      const cycle = button("Cycle note font");
      await cycle.click();
      await cycle.click();
      await cycle.click();
      assert.ok(await note.evaluate((el) => document.activeElement === el));
      await button("Note options").click();
      await button("Delete note").waitFor();
      assert.equal(
        await field.evaluate((source) => source.parentElement.scrollTop),
        850,
      );
      assert.equal(await page.getByLabel("Sticky typeface").count(), 0);
      assert.match(
        await note.evaluate((el) => getComputedStyle(el).fontFamily),
        /Source Serif 4/,
      );
      await page.keyboard.press("Escape");
      assert.equal(await button("Delete note").isVisible(), false);
      await button("Note options").click();
      await button("Delete note").click();
      assert.equal(await stickies.count(), 0);
      await field.evaluate((source) => {
        source.parentElement.scrollTop = 0;
      });
      await menu("Add sticky");
      const text = "Long thought with wrapping words and line breaks.\n".repeat(
        30,
      );
      for (const mode of ["source", "rich"]) {
        await page.setViewportSize({ width: 1110, height: 780 });
        if (mode === "rich") await button("Editor").click();
        await note.fill("Remember this");
        const outline = page.getByRole("navigation", {
          name: "Table of contents",
        });
        await outline.waitFor();
        if (mode === "rich") {
          await page.setViewportSize({ width: 1440, height: 780 });
          const column = await page.locator(".rich-editor-surface").boundingBox();
          const pages = await page.locator(".md-docs").boundingBox();
          const headings = await page.locator(".md-outline").boundingBox();
          assert.equal(pages.x, (1440 - 1376) / 2 + 12);
          assert.equal(headings.x + headings.width, 1440 - pages.x);
          assert.ok(Math.abs(column.x + column.width / 2 - 720) <= 1);
          const outlineStyle = () => outline.evaluate((nav) => ({
            heading: getComputedStyle(nav, "::before").content,
            active: getComputedStyle(nav.querySelector("[aria-current]")).backgroundColor,
          }));
          const style = await outlineStyle();
          await button("Show locations").click();
          await page.locator(".md-docs").waitFor({ state: "detached" });
          assert.deepEqual(await page.locator(".md-outline").boundingBox(), headings);
          assert.deepEqual(await outlineStyle(), style);
          await button("Hide locations").click();
          await page.locator(".md-docs").waitFor();
          await page.setViewportSize({ width: 2560, height: 780 });
          const widePages = await page.locator(".md-docs").boundingBox();
          const wideOutline = await page.locator(".md-outline").boundingBox();
          assert.equal(widePages.x, (2560 - 1376) / 2 + 12);
          assert.equal(wideOutline.x - widePages.x, headings.x - pages.x);
          await page.setViewportSize({ width: 1110, height: 780 });
        }
        await button("Hide outline").click();
        assert.equal(await outline.isVisible(), false);
        await button("Show outline").click();
        await outline.waitFor();
        // Allow the outline's ResizeObserver to reposition the default sticky stack.
        await page.evaluate(
          () =>
            new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve)),
            ),
        );
        const scroll = (y) =>
          note.evaluate((field, top) => {
            const sheet = field.closest(".md-prose, .md-body");
            sheet.scrollTop = top;
            return Math.round(field.getBoundingClientRect().top);
          }, y);
        const initial = await scroll(0);
        const docs = page.getByRole("navigation", { name: "Documentation" });
        const pagesTop = (await docs.boundingBox()).y;
        const rail = await outline.boundingBox();
        const card = await page.locator(".sticky-sheet").boundingBox();
        assert.ok(
          card.x + card.width < rail.x,
          JSON.stringify({ mode, card, rail }),
        );
        assert.equal(
          await scroll(850),
          initial - 850,
          `Moves with ${mode} text`,
        );
        assert.equal((await outline.boundingBox()).y, rail.y);
        assert.equal((await docs.boundingBox()).y, pagesTop);
        await outline.getByRole("button", { name: "Unpublished" }).click();
        assert.ok(
          await note.evaluate(
            (el) => el.closest(".md-body, .md-prose").scrollTop < 120,
          ),
        );
        const atPin = await scroll(30);
        await button("Pin sticky").click();
        assert.equal(
          await scroll(30),
          atPin,
          `No jump when pinning in ${mode}`,
        );
        assert.equal(await scroll(850), atPin, `Pinned in ${mode}`);
        assert.equal(
          await scroll(100000),
          atPin,
          `Pinned at the end in ${mode}`,
        );
        await scroll(850);
        await button("Unpin sticky").click();
        assert.equal(
          await scroll(850),
          atPin,
          `No jump when unpinning in ${mode}`,
        );
        assert.equal(
          await scroll(900),
          atPin - 50,
          `Placed at the new paragraph in ${mode}`,
        );
        await scroll(850);
        const grip = button("Move sticky");
        const before = await grip.boundingBox();
        const editor = mode === "rich" ? page.locator(".rich-editor") : field;
        const column = await editor.boundingBox();
        const dx = mode === "source" ? -355 : 120;
        const dy = 86;
        await page.mouse.move(before.x + 40, before.y + 12);
        await page.mouse.down();
        await page.mouse.move(before.x + 40 + dx, before.y + 12 + dy, {
          steps: 6,
        });
        await page.mouse.up();
        const moved = await grip.boundingBox();
        const detail = JSON.stringify({ mode, before, moved, column });
        assert.ok(
          Math.abs(moved.x - before.x - dx) <= 1 &&
            Math.abs(moved.y - before.y - dy) <= 1,
          detail,
        );
        assert.ok(
          moved.x < column.x + column.width && moved.x + moved.width > column.x,
          detail,
        );
        assert.deepEqual(await editor.boundingBox(), column);
        await reopen();
        await scroll(850);
        assert.deepEqual(await grip.boundingBox(), moved);
        // A left-margin sticky stays put even when the sidebar covers part of it.
        await page.setViewportSize({ width: 1740, height: 780 });
        await scroll(550); // Move the grip below the floating page navigation.
        const start = await grip.boundingBox();
        await page.mouse.move(start.x + 40, start.y + 12);
        await page.mouse.down();
        await page.mouse.move(160, start.y + 12, { steps: 4 });
        await page.mouse.up();
        const left = (await grip.boundingBox()).x;
        assert.ok(
          Math.abs(left - 120) <= 1,
          JSON.stringify({ mode, start, left }),
        );
        for (const action of ["Show locations", "Hide locations"]) {
          await button(action).click();
          const x = await grip.evaluate(async (el) => {
            await new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve)),
            );
            return el.getBoundingClientRect().x;
          });
          assert.ok(
            Math.abs(x - left) < 1,
            `${action} in ${mode}: ${left} → ${x}`,
          );
        }
        await page.mouse.move(left + 40, start.y + 12);
        await page.mouse.down();
        await page.mouse.move(start.x + 40, start.y + 12, { steps: 4 });
        await page.mouse.up();
        await page.setViewportSize({ width: 1110, height: 780 });
        await scroll(850);
        await button("Pin sticky").click();
        await scroll(0);
        await button("Unpin sticky").click();
        await note.fill(text);
        assert.ok(
          (await stickies.count()) > 1,
          "Text continues on another square",
        );
        for (const width of [1110, 420]) {
          await page.setViewportSize({ width, height: 780 });
          const layout = await note.evaluate(async (field) => {
            await document.fonts.ready;
            await new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve)),
            );
            const page = field.closest(".md-prose, .md-body");
            return {
              overflow: field.scrollHeight - field.clientHeight,
              shared:
                !field.closest("aside") &&
                page.scrollHeight > page.clientHeight,
              width: page.scrollWidth - page.clientWidth,
            };
          });
          const detail = `${mode} ${width}: ${JSON.stringify(layout)}`;
          assert.ok(
            layout.shared && layout.overflow <= 1 && layout.width <= 1,
            detail,
          );
          const pages = await stickies.evaluateAll((fields) =>
            fields.map((field) => ({
              text: field.value,
              width: field.parentElement.offsetWidth,
              height: field.parentElement.offsetHeight,
              overflow: field.scrollHeight - field.clientHeight,
            })),
          );
          assert.equal(pages.map((p) => p.text).join(""), text);
          assert.ok(
            pages.every(
              (p) => p.width === 240 && p.height === 240 && p.overflow <= 1,
            ),
            JSON.stringify(pages),
          );
        }
        await page.setViewportSize({ width: 1110, height: 780 });
        await button("Pin sticky").click();
        assert.equal(await stickies.count(), 1);
        await button("Unpin sticky").click();
        assert.ok((await stickies.count()) > 1);
        // Clear the chain from the end without disturbing the earlier pages.
        for (let n = await stickies.count(); n > 1; n--) {
          await stickies.last().fill("");
          assert.equal(await stickies.count(), n - 1);
        }
        const lines = "1\n2\n3\n4\n5\n6\n7\n8";
        await note.fill(lines);
        await note.press("End");
        await page.keyboard.press("Enter");
        await page.keyboard.type("continued");
        assert.equal(await stickies.count(), 2);
        assert.equal(
          (await note.inputValue()) + (await stickies.last().inputValue()),
          lines + "\ncontinued",
        );
        await stickies.last().fill("");
        await note.fill("First");
        await button("Continue on new sticky").click();
        await page.keyboard.type("Second");
        await reopen();
        assert.equal(await stickies.last().inputValue(), "Second");
        assert.equal(await button("Next sticky").count(), 0);
        assert.ok(
          await page.locator(".sticky-sheet").evaluateAll(([first, second]) => {
            const seam =
              first.getBoundingClientRect().bottom -
              second.getBoundingClientRect().top;
            return (
              seam > 0 &&
              seam < 27 &&
              parseFloat(getComputedStyle(first).rotate) *
                parseFloat(getComputedStyle(second).rotate) <
                0 &&
              first.querySelector("textarea").getBoundingClientRect().bottom <
                second.getBoundingClientRect().top
            );
          }),
          "Tilted sheets overlap without covering the writing",
        );
        await button("Pin sticky").click();
        assert.equal(await note.inputValue(), "First");
        await button("Next sticky").click();
        assert.equal(await note.inputValue(), "Second");
        await button("Previous sticky").click();
        assert.equal(await note.inputValue(), "First");
        await button("Next sticky").click();
        await page.keyboard.press("Backspace");
        assert.equal(await note.inputValue(), "FirstSecond");
        await button("Unpin sticky").click();
        assert.equal(await stickies.count(), 1);
      }
      await page.setViewportSize({ width: 1110, height: 780 });
      await note.fill("First passage");
      const sheet = page.locator(".md-prose");
      await sheet.evaluate((el) => {
        el.scrollTop = 500;
      });
      await menu("Add sticky");
      const second = page.locator(".note-item:has(textarea:placeholder-shown)");
      const first = page.locator(
        ".note-item:has(textarea:not(:placeholder-shown))",
      );
      await second.getByRole("button", { name: "Pin sticky" }).click();
      const top = async (card) => (await card.boundingBox()).y;
      const moving = await top(first);
      const fixed = await top(second);
      await sheet.evaluate((el) => {
        el.scrollTop += 150;
      });
      assert.equal(await top(first), moving - 150);
      assert.equal(await top(second), fixed);

      await page.setViewportSize({ width: 1440, height: 780 });
      await button("File actions").click();
      await button("Source").click();
      const row = (value, columns = 11) =>
        `|${` ${value} |`.repeat(columns)}\n`;
      const sample = (columns) =>
        row("Header", columns) +
        row("---", columns) +
        row("A long description that needs room to wrap", columns);
      const flow =
        "```mermaid\nflowchart LR\nPlan --> Draft --> Review --> Revise --> Approve --> Publish --> Archive\n```";
      const markdown = `# Tables\n\n## Overview\n\nText column\n\n${flow}\n\n${sample(3)}\n${sample(4)}\n${row("Header")}${row("---")}${row("Value").repeat(40)}\n![End photo](end.svg)`;
      await field.fill(markdown);
      await button("Editor").click();
      const table = page.locator(".tableWrapper table").last();
      const textColumn = page.getByText("Text column", { exact: true });
      const book = page.getByRole("navigation", { name: "Documentation" });
      await table.waitFor();
      // Export loads local images beyond the editor's lazy-loading threshold.
      const endPhoto = page.getByAltText("End photo");
      assert.equal(await endPhoto.count(), 0);
      await menu("Export to PDF…");
      await page.waitForFunction(() => window.pdfName === "Intro");
      assert.ok(await endPhoto.evaluate((img) => img.naturalWidth > 0));
      const column = await textColumn.boundingBox();
      const small = await page.getByRole("table").first().boundingBox();
      assert.equal(small.width, column.width);
      assert.equal(small.x, column.x);
      await button("Collapse book navigation").click();
      await button("Hide outline").click();
      const preferences = await page.evaluate(
        () => JSON.parse(localStorage.workspace).expanded,
      );
      assert.equal(preferences["other/book-navigation"], false);
      assert.equal(preferences["other/page-outline"], false);
      const preview = button("Expand Mermaid diagram");
      // Resizing can replace the SVG between locating it and measuring it.
      const checkDiagram = (wide) => page.waitForFunction(
        ({ width, wide }) => {
          const svg = document.querySelector('.editor-mermaid-drawing svg.pele');
          if (!svg) return false;
          const actual = svg.getBoundingClientRect().width;
          return wide ? actual > width : actual === width;
        },
        { width: column.width, wide },
      );
      await page.locator('[data-diagram-wide="auto"]').waitFor();
      await checkDiagram(true);
      assert.ok((await preview.boundingBox()).width > column.width);
      await preview.hover();
      const wideDiagram = button("Wide diagram");
      assert.equal(await wideDiagram.getAttribute("aria-pressed"), "true");
      await wideDiagram.click();
      await checkDiagram(false);
      await preview.hover();
      await wideDiagram.click();
      await page.locator('[data-diagram-wide="auto"]').waitFor();
      await checkDiagram(true);
      assert.equal((await textColumn.boundingBox()).width, column.width);
      await preview.click();
      const viewer = page.getByRole("dialog", { name: "Mermaid diagram" });
      await viewer.locator("svg.pele").waitFor();
      assert.deepEqual(await viewer.boundingBox(), {
        x: 0,
        y: 0,
        width: 1440,
        height: 780,
      });
      await page.setViewportSize({ width: 420, height: 600 });
      assert.ok((await viewer.locator("svg.pele").boundingBox()).width <= 420);
      await page.setViewportSize({ width: 1440, height: 780 });
      await page.keyboard.press("Escape");
      await viewer.waitFor({ state: "hidden" });
      assert.equal(await wideDiagram.getAttribute("aria-pressed"), "true");
      const three = page.getByRole("table").first();
      const four = page.getByRole("table").nth(1);
      assert.ok((await four.boundingBox()).width > column.width);
      const toggle = button("Wide table");
      await three.locator("td").last().click();
      assert.equal(await toggle.getAttribute("aria-pressed"), "false");
      await toggle.click();
      assert.ok((await three.boundingBox()).width > column.width);
      await four.locator("td").last().click();
      await toggle.click();
      assert.equal((await four.boundingBox()).width, column.width);
      assert.ok((await three.boundingBox()).width > column.width);
      const wide = await table.boundingBox();
      assert.ok(
        wide.width > column.width &&
          wide.x < column.x &&
          wide.x + wide.width <= 1440,
        JSON.stringify({ column, wide }),
      );
      assert.equal((await textColumn.boundingBox()).width, column.width);
      await page.setViewportSize({ width: 420, height: 600 });
      const overflow = await table.evaluate(async (el) => {
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        );
        const wrapper = el.parentElement;
        const panel = el.closest(".md-prose");
        return {
          table: wrapper.scrollWidth - wrapper.clientWidth,
          page: panel.scrollWidth - panel.clientWidth,
        };
      });
      assert.ok(overflow.table > 0, JSON.stringify(overflow));
      assert.equal(overflow.page, 0);
      await page.setViewportSize({ width: 1440, height: 780 });
      await button("Expand page outline").click();
      await button("Expand book navigation").click();
      await book.waitFor();
      const cell = table.locator("tr").nth(26).locator("td").first();
      await cell.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await cell.click();
      const beforeFocus = await table.boundingBox();
      await button("Focus table").click();
      await button("Exit table focus").waitFor();
      assert.equal(await book.isVisible(), false);
      assert.equal(await note.isVisible(), false);
      assert.equal(await textColumn.isVisible(), false);
      const focused = await table.boundingBox();
      assert.ok(focused.width > wide.width, JSON.stringify({ focused, wide }));
      const header = table.locator("th").first();
      const headerTop = (await header.boundingBox()).y;
      const selected = await cell.boundingBox();
      assert.ok(selected.y >= headerTop && selected.y + selected.height <= 780);
      const scrollTop = await table.evaluate((el) => {
        el.parentElement.scrollTop = 500;
        return el.parentElement.scrollTop;
      });
      assert.ok(scrollTop > 0);
      assert.ok(Math.abs((await header.boundingBox()).y - headerTop) < 6);
      await page.keyboard.press("Escape");
      await book.waitFor();
      assert.deepEqual(await table.boundingBox(), beforeFocus);
      assert.ok(await note.isVisible());
      assert.ok(await textColumn.isVisible());
      await page.emulateMedia({ media: "print" });
      assert.equal(await note.isVisible(), false);
      assert.equal(await book.isVisible(), false);
      assert.ok(await preview.locator("svg.pele").isVisible());
      assert.ok(
        await table.evaluate(
          (el) => el.scrollWidth <= el.closest(".md-prose").clientWidth,
        ),
      );
      const pdf = await page.pdf();
      assert.ok(pdf.toString("latin1").match(/\/Type \/Page\b/g).length > 1);
      await page.emulateMedia({ media: "screen" });
      await button("File actions").click();
      await button("Source").click();
      assert.equal(await field.inputValue(), markdown);
    }
    assert.deepEqual(errors, []);
  }
});
