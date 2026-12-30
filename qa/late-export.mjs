// Two exports queued, then the project is closed. The second starts later and has to keep the steadied
// camera all the same. Needs shaky_1080p.mp4 in the test media.
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { check, openProject } from "./lib.mjs";

const OUT = process.env.OPENROLL_QA_OUT;
const FFMPEG = process.env.FFMPEG ?? "ffmpeg";

export default async function ({ page }) {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  await openProject(page, ["shaky_1080p.mp4"]);
  await page.locator(".clip").first().click({ position: { x: 40, y: 20 } });
  await page.getByRole("tab", { name: "Video" }).click();
  const steady = page.locator(".toggle", { hasText: "Steady the camera" }).locator("button");
  await steady.scrollIntoViewIfNeeded();
  await steady.click();
  await page.getByText(/cropped in by/).waitFor({ timeout: 90000 });
  const queue = async name => {
    await page.evaluate(n => window.__or.editor.apply("Rename", p => ({ ...p, name: n })), name);
    await page.locator(".top .export").click();
    await page.locator(".modal .export").click();
    await page.waitForTimeout(100);
    await page.locator('.modal button[aria-label="Minimise"], .modal button[aria-label="Close"]').click();
  };
  await queue("first");
  await queue("second");
  await page.locator(".mark").click();
  await page.waitForSelector(".home");
  const done = () => readdirSync(OUT).filter(f => f.endsWith(".mp4"));
  for (let i = 0; i < 300 && done().length < 2; i++) await page.waitForTimeout(250);
  check("both exports finish after the project was closed", done().length === 2, done().join());
  await page.waitForTimeout(500);
  const text = spawnSync(FFMPEG, ["-nostats", "-i", join(OUT, "first.mp4"), "-i", join(OUT, "second.mp4"), "-lavfi", "psnr", "-f", "null", "-"], { encoding: "utf8" }).stderr;
  const psnr = /average:(inf|[\d.]+)/.exec(text)?.[1];
  check("and show the same steadied picture", psnr === "inf" || Number(psnr) > 38, psnr);
}
