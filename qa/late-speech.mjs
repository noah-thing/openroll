// Listening for captions takes a while, and the project does not stand still: a clip moves, or the
// project is closed and opened again. Needs speech_video_en.mp4 in the test media.
import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { check, openProject, project } from "./lib.mjs";

const captions = p => p.tracks.flatMap(t => t.items).filter(i => i.type === "caption").sort((a, b) => a.start - b.start);

async function generate(page) {
  await page.getByRole("button", { name: "Captions" }).first().click();
  await page.getByRole("button", { name: "Generate captions" }).click();
}

export default async function ({ page, userData }) {
  await openProject(page, ["speech_video_en.mp4"]);
  await page.locator('.tl-head button[title^="Magnetic"]').click();
  await generate(page);
  const c = await page.locator(".clip").first().boundingBox();
  await page.mouse.move(c.x + 30, c.y + 20);
  await page.mouse.down();
  await page.mouse.move(c.x + 330, c.y + 20, { steps: 8 });
  await page.mouse.up();
  await page.waitForFunction(() => window.__or.editor.project.tracks.some(t => t.items.some(i => i.type === "caption")), null, { timeout: 90000, polling: 250 });
  let p = await project(page);
  const clip = p.tracks.find(t => t.main).items[0];
  const caps = captions(p);
  check("the clip moved while it was listened to", clip.start > 1_000_000, String(clip.start));
  check("captions land on the clip where it is now", caps[0].start >= clip.start && caps.at(-1).start + caps.at(-1).duration <= clip.start + clip.duration, `${caps[0].start} on ${clip.start}`);

  // Leave while it listens, open the project again and edit it.
  await page.evaluate(() => {
    const e = window.__or.editor;
    e.apply("Clear captions", p => ({ ...p, tracks: p.tracks.map(t => ({ ...t, items: t.items.filter(i => i.type !== "caption") })) }));
  });
  const old = await page.evaluateHandle(() => window.__or.editor);
  await page.locator(".mark").click();
  await page.waitForSelector(".home-card");
  await page.locator(".home-card").first().click();
  await page.waitForSelector(".clip");
  await page.locator(".ratio button", { hasText: "9:16" }).click();
  await old.evaluate(e => e.apply("Late edit", p => ({ ...p, name: "stale" })));
  await old.evaluate(e => e.save());
  await page.waitForTimeout(1200);
  const dir = join(userData, "projects");
  const saved = JSON.parse(readFileSync(join(dir, readdirSync(dir, { recursive: true }).find(f => f.endsWith(".openroll"))), "utf8"));
  check("an old copy cannot write over the project that is open", saved.settings.width === 1080 && saved.name !== "stale", `${saved.settings.width} ${saved.name}`);

  // A file that finishes importing after its project closed still ends up in it.
  const last = await page.evaluateHandle(() => window.__or.editor);
  await page.locator(".mark").click();
  await page.waitForSelector(".home-card");
  await last.evaluate(async (e, path) => window.__or.importFiles(e, await window.openroll.qa.allow([path])), join(process.env.OPENROLL_TESTMEDIA ?? join(homedir(), "openroll-testmedia"), "ferry.jpg"));
  await page.waitForTimeout(1200);
  await page.locator(".home-card").first().click();
  await page.waitForSelector(".clip");
  check("a late import lands in the closed project", Object.values((await project(page)).media).some(m => m.name === "ferry.jpg"));
}
