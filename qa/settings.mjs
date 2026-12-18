// The Settings button on both screens, with the Windows bar as well, and what it leads to.
// Also the failures it helps with: a projects folder that is gone and a project that cannot be saved.
import { connect } from "node:net";
import { chmod, readFile, rename, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { check, openProject, project } from "./lib.mjs";

const dialog = page => page.locator('[role="dialog"][aria-label="Settings"]');
const as = (page, platform) => page.evaluate(p => (document.documentElement.dataset.platform = p), platform);

/** The middle of the button is the button, not something drawn over it. */
const onTop = (page, label) =>
  page.evaluate(l => {
    const el = [...document.querySelectorAll(`button[aria-label="${l}"]`)].find(b => b.offsetParent);
    const r = el?.getBoundingClientRect();
    return !!r && r.right <= innerWidth && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  }, label);

export default async function ({ app, page, userData, shot }) {
  await page.waitForSelector(".home");
  const real = await page.evaluate(() => document.documentElement.dataset.platform);
  const size = (w, h) => app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setContentSize(...s), [w, h]);

  for (const platform of [real, "win32"]) {
    await as(page, platform);
    check(`home has a settings button (${platform})`, await onTop(page, "Settings"));
    await shot(`settings-home-${platform}`);
  }
  await page.click('button[aria-label="Settings"]');
  check("it opens settings from home", await dialog(page).isVisible());
  check("no shortcut row without a project", (await dialog(page).getByText("Keyboard shortcuts").count()) === 0);
  await dialog(page).getByText("Updates and help").scrollIntoViewIfNeeded();
  await shot("settings-help");
  await dialog(page).getByRole("button", { name: "Report a problem" }).click();
  check("report opens from settings", (await page.locator(".report-field").count()) > 0);
  await page.keyboard.press("Escape");
  await page.locator('[role="dialog"] [aria-label="Close"]').click().catch(() => {});

  await openProject(page);
  for (const [w, h] of [[1440, 900], [960, 600]]) {
    await size(w, h);
    await page.waitForTimeout(300);
    for (const platform of [real, "win32"]) {
      await as(page, platform);
      check(`editor has a settings button (${platform}, ${w} wide)`, await onTop(page, "Settings"));
      const clear = await page.evaluate(p => document.querySelector(".top .export:last-child").getBoundingClientRect().right <= innerWidth - (p === "darwin" ? 0 : 138), platform);
      check(`export stays clear of the window controls (${platform}, ${w} wide)`, clear);
      await shot(`settings-editor-${platform}-${w}`);
    }
  }
  await as(page, real);
  await size(1440, 900);
  await page.click('.top button[aria-label="Settings"]');
  await dialog(page).getByRole("button", { name: "Show", exact: true }).last().click();
  check("shortcuts open from settings", await page.locator(".keysheet").isVisible());
  await page.keyboard.press("Escape");
  await page.click('button[aria-label="Undo history"]');
  await page.getByText("Saved versions…").click();
  check("versions open from undo history", (await page.locator('[role="dialog"]').count()) === 1);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);

  // keys
  const clips = async () => (await project(page)).tracks.find(t => t.main).items.length;
  const before = await clips();
  await page.evaluate(() => window.__or.editor.seek(3e6));
  await page.locator("input.zoom").click();
  await page.keyboard.press("s");
  check("split works right after the zoom slider", (await clips()) === before + 1);
  const hold = (key, code) => page.evaluate(([k, c]) => { for (const repeat of [false, true, true]) window.dispatchEvent(new KeyboardEvent("keydown", { key: k, code: c, repeat, bubbles: true, cancelable: true })); }, [key, code]);
  await hold(" ", "Space");
  await page.waitForTimeout(200);
  check("holding space starts playback once", await page.evaluate(() => window.__or.editor.player.playing));
  await page.keyboard.press("Space");
  await page.keyboard.press("l");
  await page.keyboard.press("l");
  await page.click("button.play");
  check("the play button stops a shuttle", await page.evaluate(() => window.__or.editor.shuttle === 0 && !window.__or.editor.player.playing));

  // a locked track keeps its clips and says why
  const steps = await page.evaluate(() => {
    const e = window.__or.editor;
    e.apply("Lock", p => ({ ...p, tracks: p.tracks.map(t => (t.main ? { ...t, locked: true } : t)) }));
    e.select([e.project.tracks.find(t => t.main).items[0].id]);
    return e.history.timeline.applied;
  });
  const kept = await clips();
  await page.keyboard.press("Delete");
  check("delete on a locked track changes nothing and says so", (await clips()) === kept && (await page.evaluate(() => window.__or.editor.history.timeline.applied)) === steps && (await page.getByText("That track is locked").count()) > 0);
  await page.evaluate(() => window.__or.editor.undo());

  // typed values
  await page.evaluate(() => { const e = window.__or.editor; e.select([e.project.tracks.find(t => t.main).items[0].id]); });
  await page.waitForTimeout(200);
  const speedTab = page.locator(".inspector, .insp").getByText("Speed", { exact: true }).first();
  await speedTab.click().catch(() => {});
  const custom = page.locator(".field", { hasText: "Custom" }).first();
  await custom.locator(".field-value").click();
  await page.keyboard.type("1,5");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(150);
  const speed = await page.evaluate(() => window.__or.editor.project.tracks.find(t => t.main).items[0].speed);
  check("typing 1,5 in speed gives 1.5x", speed === 1.5, String(speed));

  // turning AI control off cuts the tool that is connected
  const token = readFileSync(join(userData, "control-token"), "utf8").trim();
  if (process.platform !== "win32") {
    const sock = connect(join(userData, "control.sock"));
    sock.on("error", () => {});
    sock.write(JSON.stringify({ hello: { token, client: { name: "test" } } }) + "\n");
    sock.resume();
    await page.waitForFunction(() => window.openroll.agent.clients().then(c => c.length === 1));
    await page.evaluate(() => window.openroll.settings.set({ aiControl: false }));
    await page.waitForTimeout(400);
    check("AI control off disconnects the tool", (await page.evaluate(() => window.openroll.agent.clients().then(c => c.length))) === 0);
  }

  // a save that fails: going home asks first, and Keep open keeps the edit
  if (process.platform !== "win32") {
    const answer = response => app.evaluate(({ dialog: d }, r) => { globalThis.asked = 0; d.showMessageBox = async () => (globalThis.asked++, { response: r, checkboxChecked: false }); }, response);
    const asked = () => app.evaluate(() => globalThis.asked);
    const settle = s => page.waitForFunction(x => window.__or.editor.saveState === x, s, { timeout: 8000 });
    await page.evaluate(() => window.__or.editor.save());
    const path = await page.evaluate(() => window.__or.editor.path);
    const dir = join(userData, "projects");
    await answer(0);
    await chmod(dir, 0o555);
    await page.evaluate(() => window.__or.editor.apply("Marker", p => ({ ...p, markers: [...p.markers, { id: "late", t: 1000 }] })));
    await settle("error");
    await page.click(".top .mark");
    await page.waitForTimeout(600);
    check("going home with an unsaved project asks", (await asked()) === 1 && (await page.locator(".editor").count()) === 1);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    await page.waitForTimeout(3200);
    check("so does closing the window", (await asked()) === 2 && (await page.locator(".editor").count()) === 1);
    await chmod(dir, 0o755);
    await page.click(".top .mark");
    await page.waitForSelector(".home");
    check("the edit is saved once the folder works again", JSON.parse(await readFile(path, "utf8")).markers.some(m => m.id === "late"));

    await rename(dir, dir + "-away");
    await writeFile(dir, "x");
    await page.reload();
    await page.waitForSelector(".home-error");
    check("home says why there are no projects", (await page.locator(".home-error").innerText()).includes(dir));
    await shot("settings-home-no-folder");
  }
}
