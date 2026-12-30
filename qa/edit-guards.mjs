// Small ways to lose work: keys meant for a control that also hit a clip, looking at a number that
// changes it, edits that land in the middle of a drag, and undo buttons that take back the wrong thing.
import { box, check, clipBox, openProject, project, selection } from "./lib.mjs";

const mod = process.platform === "darwin" ? "Meta" : "Control";

export default async function ({ app, page, shot }) {
  await openProject(page);
  const items = async () => (await project(page)).tracks.find(t => t.main).items;
  const time = () => page.evaluate(() => window.__or.editor.time);
  const steps = () => page.evaluate(() => window.__or.editor.history.timeline.applied);
  const tab = name => page.getByRole("tab", { name }).click();
  const pickClip = async n => {
    const c = await clipBox(page, n);
    await page.mouse.click(c.x + 40, c.y + 20);
    return c;
  };
  const settle = () => page.waitForTimeout(150);

  // Keys on a speed curve point
  await pickClip(0);
  await tab("Speed");
  await page.locator(".sc-graph").scrollIntoViewIfNeeded();
  await page.locator(".chips .chip", { hasText: "Montage" }).first().click();
  const points = page.locator(".sc-point");
  const n = await points.count();
  await points.nth(1).focus();
  const t0 = await time();
  await page.keyboard.press("ArrowRight");
  await settle();
  check("an arrow on a speed point leaves the playhead", (await time()) === t0);
  await points.nth(1).focus();
  await page.keyboard.press("Backspace");
  await settle();
  check("Backspace on a speed point removes the point", (await points.count()) === n - 1, `${n} to ${await points.count()}`);
  check("and leaves the clip", (await items()).length === 3);
  await page.evaluate(() => window.__or.editor.undo());
  await settle();

  // Looking at a number
  const s0 = await steps();
  await page.locator(".field-value").first().click();
  await page.locator(".insp-title").click();
  await settle();
  check("clicking a number and leaving keeps the speed curve", !!(await items())[0].ramp && (await steps()) === s0);
  await page.evaluate(() => window.__or.editor.undo());
  await page.locator('.tl-bar button[title^="Fit"]').click();
  await page.waitForTimeout(350);
  await pickClip(1);
  await tab("Video");
  await page.locator(".field-value").first().click();
  await page.locator(".field-input").first().fill("150");
  await page.keyboard.press("Enter");
  await settle();
  await page.locator(".field-value").first().dblclick({ delay: 30 });
  await settle();
  check("double click on a number does not reset it", Math.abs((await items())[1].transform.scale - 1.5) < 0.01, String((await items())[1].transform.scale));
  await page.keyboard.press("Escape");
  await page.locator(".field-label-text").first().dblclick();
  await settle();
  check("double click on its label does", Math.abs((await items())[1].transform.scale - 1) < 0.01, String((await items())[1].transform.scale));

  // An edit in the middle of a drag
  const c = await pickClip(1);
  await page.mouse.move(c.x + 40, c.y + 20);
  await page.mouse.down();
  await page.mouse.move(c.x + 90, c.y + 20, { steps: 5 });
  await page.keyboard.press("Backspace");
  await page.waitForTimeout(100);
  await page.mouse.move(c.x + 110, c.y + 20, { steps: 2 });
  await page.mouse.up();
  await settle();
  check("a clip deleted while it is dragged stays deleted", (await items()).length === 2);
  await page.keyboard.press(`${mod}+z`);
  await settle();
  check("and one undo brings it back", (await items()).length === 3);

  // A trim that runs into the edge of the view
  await page.evaluate(() => {
    const e = window.__or.editor;
    e.apply("Cut short", p => ({ ...p, tracks: p.tracks.map(t => (t.main ? { ...t, items: [{ ...t.items[0], speed: 1, ramp: undefined, duration: 8_000_000 }] } : t)) }));
    e.seek(0);
  });
  await page.locator('.tl-bar button[title^="Fit"]').click();
  await page.waitForTimeout(400);
  for (let i = 0; i < 2; i++) {
    await page.locator('.tl-bar button[title^="Zoom in"]').click();
    await page.waitForTimeout(300);
  }
  await page.evaluate(() => (document.querySelector(".tl-scroll").scrollLeft = 1e6));
  await settle();
  const clip = await clipBox(page, 0);
  const view = await box(page, ".tl-scroll");
  const edge = view.x + view.width - 20;
  await page.mouse.move(clip.x + clip.width - 3, clip.y + 25);
  await page.mouse.down();
  await page.mouse.move(edge, clip.y + 25, { steps: 8 });
  await page.waitForTimeout(500);
  await page.mouse.move(edge - 140, clip.y + 25, { steps: 4 });
  await settle();
  const held = await clipBox(page, 0);
  check("a trimmed edge stays under the pointer while the view scrolls", Math.abs(held.x + held.width - (edge - 140)) < 14, `${Math.round(held.x + held.width)} and ${Math.round(edge - 140)}`);
  await page.mouse.up();
  await settle();
  check("clip times are whole microseconds", (await project(page)).tracks.every(t => t.items.every(i => Number.isInteger(i.start) && Number.isInteger(i.duration))));

  // Undo on a message
  await pickClip(0);
  await page.keyboard.press("Backspace");
  const undo = page.locator(".toast").getByRole("button", { name: /Undo/ });
  check("deleting offers undo", (await undo.count()) === 1);
  const under = await page.evaluate(() => {
    const r = document.querySelector(".toast span").getBoundingClientRect();
    return !document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest(".toast");
  });
  check("a message does not block what is under it", under);
  await page.locator(".ratio button", { hasText: "9:16" }).click();
  await settle();
  check("the offer goes once something else was done", (await undo.count()) === 0);
  await page.keyboard.press(`${mod}+z`);
  await settle();
  check("and it returns when that is taken back", (await undo.count()) === 1);
  await page.keyboard.press(`${mod}+z`);

  // A locked track
  await page.getByRole("button", { name: "Text" }).first().click();
  await page.locator(".text-grid button").first().click();
  await settle();
  await page.locator('.tl-head button[title="Lock track"]').first().click();
  await page.keyboard.press(`${mod}+a`);
  const picked = (await selection(page)).length;
  await page.keyboard.press("Backspace");
  await settle();
  check("a clip on a locked track survives delete", (await project(page)).tracks.flatMap(t => t.items).length === 1, `${picked} selected`);
  check("and is not counted as deleted", (await page.locator(".toast span").allTextContents()).every(t => !/2 clips/.test(t)), (await page.locator(".toast span").allTextContents()).join(" | "));

  // Typing a caption while the list is searched
  await page.getByRole("button", { name: "Captions" }).first().click();
  const srt = "1\n00:00:01,000 --> 00:00:03,000\nteh first line\n\n2\n00:00:04,000 --> 00:00:06,000\nsecond line\n";
  await page.locator('input[type=file][accept*=".srt"]').setInputFiles({ name: "a.srt", mimeType: "text/plain", buffer: Buffer.from(srt) });
  await page.waitForTimeout(500);
  await page.getByPlaceholder("Find in captions").fill("teh");
  const line = page.locator(".cap-row input").first();
  await line.click();
  await line.evaluate(el => el.setSelectionRange(3, 3));
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("he");
  await settle();
  const texts = (await project(page)).tracks.flatMap(t => t.items).filter(i => i.type === "caption").map(i => i.words.map(w => w.text).join(" "));
  check("a line found by search can be corrected", texts.includes("the first line") && texts.length === 2, texts.join(" | "));

  // Undo from the menu, which is how Cmd Z arrives on a Mac
  const undoMenu = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("menu", "undo"));
  const typed = await steps();
  const find = page.getByPlaceholder("Find in captions");
  await find.click();
  await page.keyboard.type("x");
  await undoMenu();
  await settle();
  check("undo in a text field undoes the typing", (await steps()) === typed && (await find.inputValue()) === "teh", await find.inputValue());
  await page.locator(".tl-bar .zoom").focus();
  await undoMenu();
  await settle();
  check("undo with a slider in focus undoes the edit", (await steps()) === typed - 1);

  // The smallest window
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(960, 600));
  await page.waitForTimeout(400);
  const covered = await page.evaluate(() =>
    [...document.querySelectorAll(".viewer-controls button, .tl-bar button")]
      .filter(b => {
        const r = b.getBoundingClientRect();
        return !b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      })
      .map(b => b.title || b.textContent),
  );
  check("every viewer and timeline button is reachable at 960 by 600", covered.length === 0, covered.join(" | "));
  await shot("edit-guards-small");
}
