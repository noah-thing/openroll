// Voiceover with the fake microphone, then detach audio from a video clip.
// usage: node qa/launch.mjs qa/voiceover.mjs
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { check } from "./lib.mjs";

export default async function ({ page, shot }) {
  await page.waitForSelector(".home");
  const infos = await page.evaluate(p => window.openroll.qa.allow(p), [join(process.env.OPENROLL_TESTMEDIA ?? join(homedir(), "openroll-testmedia"), "h264_1080p30_60s.mp4")]);
  await page.evaluate(i => window.__or.newProject(i), infos);
  await page.waitForSelector(".clip");
  await page.evaluate(() => window.__or.editor.seek(4_000_000));

  await page.click('.rail button:has-text("Audio")');
  await page.click(".aud-rec");
  await page.waitForSelector(".aud-count");
  await shot("voiceover-countin");
  // The button is already live during the count in, and a click then cancels instead of stopping.
  await page.waitForFunction(() => !document.querySelector(".aud-count"), null, { timeout: 6000 });
  await page.waitForTimeout(2500);
  await shot("voiceover-recording");
  const level = await page.evaluate(() => document.querySelector(".aud-meter > span").style.transform);
  console.log("level meter while recording:", level);
  await page.click(".aud-rec");
  await page.waitForFunction(() => Object.values(window.__or.editor.project.media).some(m => m.origin === "recording"), null, { timeout: 15000 });
  const rec = await page.evaluate(() => {
    const e = window.__or.editor;
    const m = Object.values(e.project.media).find(x => x.origin === "recording");
    const item = e.project.tracks.flatMap(t => t.items).find(i => i.mediaId === m.id);
    return { path: m.path, duration: m.duration / 1e6, start: item.start / 1e6 };
  });
  console.log("recording:", JSON.stringify(rec), "file exists:", existsSync(rec.path));

  // Another tab mid take keeps the recording, and during the count in it starts nothing.
  const takes = () => page.evaluate(() => Object.values(window.__or.editor.project.media).filter(m => m.origin === "recording").length);
  const playing = () => page.evaluate(() => window.__or.editor.player.playing);
  await page.evaluate(() => window.__or.editor.seek(20_000_000));
  await page.click(".aud-rec");
  await page.waitForSelector(".aud-count");
  await page.click('.rail button:has-text("Text")');
  await page.waitForTimeout(3600);
  check("leaving during the count in starts nothing", !(await playing()) && (await takes()) === 1);
  await page.click('.rail button:has-text("Audio")');
  await page.click(".aud-rec");
  await page.waitForSelector(".aud-count");
  await page.waitForFunction(() => !document.querySelector(".aud-count"), null, { timeout: 6000 });
  await page.waitForTimeout(1500);
  await page.click('.rail button:has-text("Text")');
  await page.waitForFunction(() => Object.values(window.__or.editor.project.media).filter(m => m.origin === "recording").length === 2, null, { timeout: 15000 }).catch(() => {});
  check("leaving mid take keeps it and stops playback", (await takes()) === 2 && !(await playing()));

  // Going home mid take keeps it too: it is in the project when that opens again.
  await page.click('.rail button:has-text("Audio")');
  await page.click(".aud-rec");
  await page.waitForSelector(".aud-count");
  await page.waitForFunction(() => !document.querySelector(".aud-count"), null, { timeout: 6000 });
  await page.waitForTimeout(1200);
  await page.click(".top .mark");
  await page.waitForSelector(".home-card");
  await page.click(".home-card >> nth=0");
  await page.waitForSelector(".clip");
  check("going home mid take keeps it", (await takes()) === 3, String(await takes()));

  // detach audio from the video clip
  await page.evaluate(() => {
    const e = window.__or.editor;
    const v = e.project.tracks.find(t => t.main).items[0];
    e.select([v.id]);
  });
  await page.click('.tabs [role="tab"]:has-text("Audio")');
  await shot("detach-before");
  await page.click("text=Detach audio");
  await page.waitForTimeout(500);
  const after = await page.evaluate(() => {
    const e = window.__or.editor;
    const main = e.project.tracks.find(t => t.main).items[0];
    const lane = e.project.tracks.filter(t => t.kind === "audio").flatMap(t => t.items).find(i => i.link && i.id !== main.id);
    return { videoMuted: main.muteAudio, linked: !!lane && lane.link === main.link, laneDuration: lane?.duration / 1e6 };
  });
  console.log("after detach:", JSON.stringify(after));
  await shot("detach-after");
  await page.keyboard.press(process.platform === "darwin" ? "Meta+z" : "Control+z");
  const undone = await page.evaluate(() => !window.__or.editor.project.tracks.find(t => t.main).items[0].muteAudio);
  console.log("undo restores the clip's sound:", undone);
}
