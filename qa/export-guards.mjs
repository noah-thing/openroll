// A WebM long enough to be written in several pieces, the size offered for a small project,
// and a file that goes missing while its project is open.
import { copyFile, rm } from "node:fs/promises";
import { statSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { check } from "./lib.mjs";

const DIR = process.env.OPENROLL_TESTMEDIA ?? join(homedir(), "openroll-testmedia");

export default async function ({ page, userData }) {
  const fallbacks = [];
  page.on("console", m => /export with \w+ failed/.test(m.text()) && fallbacks.push(m.text()));
  await page.waitForSelector(".home");
  const clip = join(userData, "people.mp4");
  await copyFile(join(DIR, "people_pan_1280x720.mp4"), clip);
  await page.evaluate(async p => window.__or.newProject(await window.openroll.qa.allow([p])), clip);
  await page.waitForSelector(".clip");
  // Long enough that the writer needs more than one 4 MB piece.
  await page.evaluate(() => {
    const e = window.__or.editor;
    while (e.player.duration < 14e6) {
      e.select([e.project.tracks.find(t => t.main).items[0].id]);
      e.duplicateSelection();
    }
  });
  await page.click(".top .export:last-child");
  const modal = page.locator('[role="dialog"][aria-label="Export"]');
  const frame = await page.evaluate(() => window.__or.editor.project.settings);
  const size = await modal.innerText();
  check("a 720p project is offered at 720p", frame.height === 720 && size.includes("1280") && !size.includes("1920"), `${frame.width}x${frame.height}`);

  await modal.getByText("WebM", { exact: false }).first().click();
  await modal.locator(".export").last().click();
  await page.waitForFunction(() => document.querySelector(".job .modal-done, .job .modal-warn"), null, { timeout: 240_000 });
  const path = await page.locator(".job .modal-path").innerText();
  check("a long WebM is written", statSync(path).size > 4 * 1024 * 1024, `${(statSync(path).size / 1e6).toFixed(1)} MB`);
  check("by the encoder it started with, apart from a missing hardware one", !fallbacks.some(t => /software failed|detached/.test(t)), fallbacks.join(" | ").slice(0, 200));
  await rm(path, { force: true });

  await rm(clip);
  await modal.locator(".export").last().click();
  await page.waitForTimeout(600);
  check("a file that went missing stops the export and says so", (await modal.innerText()).includes("Some files are missing"));
}
