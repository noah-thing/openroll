// Known signals through the preview and the export: frame count, tones, half transparent pictures,
// colour in the formats ffmpeg writes, and a missing file that comes back.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check } from "./lib.mjs";

const OUT = process.env.OPENROLL_QA_OUT;
const FFMPEG = process.env.FFMPEG ?? "ffmpeg";
const mod = process.platform === "darwin" ? "Meta" : "Control";
const M = mkdtempSync(join(tmpdir(), "openroll-truth-"));
const ff = (...args) => execFileSync(FFMPEG, ["-v", "error", "-y", ...args], { maxBuffer: 1 << 28 });

function makeMedia() {
  // 152 frames of 29.97 is a length that does not land on a whole number of milliseconds.
  ff("-f", "lavfi", "-i", "color=c=0x00be00:s=640x360:r=30000/1001", "-frames:v", "152", "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-vf", "scale=out_color_matrix=bt709:out_range=tv", join(M, "green.mp4"));
  ff("-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100:duration=6", "-af", "volume=12dB", join(M, "tone.wav"));
  ff("-f", "lavfi", "-i", "color=c=white:s=640x360,format=rgba,colorchannelmixer=aa=0.5", "-frames:v", "1", join(M, "half.png"));
  ff("-f", "lavfi", "-i", "color=c=red:s=640x360", "-frames:v", "1", join(M, "red.png"));
}

/** The colour in the middle of each frame. Shrinking the picture to one pixel would be less exact: ffmpeg for Intel shifts colours when it scales. */
function frames(file) {
  const raw = ff("-i", file, "-vf", "format=rgb24,crop=1:1:iw/2:ih/2", "-fps_mode", "passthrough", "-f", "rawvideo", "-");
  return Array.from({ length: raw.length / 3 }, (_, i) => [...raw.subarray(i * 3, i * 3 + 3)]);
}

/** A sine bends smoothly; a click shows up as a sample far off the line through its neighbours. */
function clicks(file) {
  const raw = ff("-i", file, "-ac", "1", "-ar", "48000", "-f", "f32le", "-");
  const x = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  const bend = [];
  for (let i = 4800; i < x.length - 14400; i++) bend.push(Math.abs(x[i + 1] - 2 * x[i] + x[i - 1]));
  const usual = [...bend].sort((a, b) => a - b)[bend.length >> 1];
  return { bad: bend.filter(v => v > Math.max(usual * 4, 0.002)).length, loud: x.reduce((m, v) => Math.max(m, Math.abs(v)), 0) };
}

export default async function ({ page }) {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  makeMedia();
  await page.waitForSelector(".home");
  const open = async (...names) => {
    await page.evaluate(async paths => window.__or.newProject(await window.openroll.qa.allow(paths)), names.map(n => join(M, n)));
    await page.waitForSelector(".clip");
    await page.waitForTimeout(1000);
  };
  let jobs = 0;
  const save = async (name, ...picks) => {
    const before = new Set(readdirSync(OUT));
    await page.keyboard.press(`${mod}+e`);
    await page.waitForSelector(".modal");
    for (const p of picks) await page.click(`.modal [role=radio]:has-text("${p}")`);
    await page.click(".modal .export");
    jobs++;
    await page.waitForFunction(n => document.querySelectorAll(".job .modal-done").length >= n || document.querySelector(".job .modal-warn"), jobs, { timeout: 240000 });
    const made = readdirSync(OUT).find(f => !before.has(f) && !f.endsWith("-part"));
    if (!made) throw new Error(`${name} was not written: ${await page.locator(".job .modal-warn").allTextContents()}`);
    renameSync(join(OUT, made), join(OUT, name));
    await page.click(".modal .iconbtn[aria-label=Close]");
    return join(OUT, name);
  };
  const middle = () =>
    page.evaluate(async () => {
      const img = await window.__or.editor.player.snapshot(1_000_000, undefined, { settle: true, width: 320 });
      const o = (img.width * (img.height >> 1) + (img.width >> 1)) * 4;
      return [...img.data.slice(o, o + 3)];
    });

  await open("green.mp4");
  const mp4 = frames(await save("green.mp4", "Video", "MP4"));
  check("152 frames in, 152 frames out", mp4.length === 152, String(mp4.length));
  check("the last frame has a picture", mp4.at(-1)[1] > 100, mp4.at(-1).join());
  const prores = frames(await save("green.mov", "Video", "ProRes 422"));
  check("ProRes has the same frames", prores.length === 152, String(prores.length));
  check("ProRes keeps the green it was given", Math.abs(prores[40][1] - 190) <= 4 && prores[40][0] <= 6, prores[40].join());

  await open("tone.wav");
  const plain = clicks(await save("tone.wav", "Audio", "WAV"));
  check("a 44.1 kHz tone exports without clicks", plain.bad === 0 && plain.loud > 0.2, JSON.stringify(plain));
  await page.evaluate(() =>
    window.__or.editor.apply("Speed", p => ({ ...p, tracks: p.tracks.map(t => ({ ...t, items: t.items.map(i => ({ ...i, speed: 1.5, duration: Math.round(i.duration / 1.5) })) })) })),
  );
  const fast = clicks(await save("fast.wav", "Audio", "WAV"));
  check("the same tone at 1.5 times has no clicks either", fast.bad === 0 && fast.loud > 0.2, JSON.stringify(fast));

  await open("half.png");
  const grey = await middle();
  check("half transparent white over black is mid grey in the preview", Math.abs(grey[0] - 128) <= 4, grey.join());
  const still = frames(await save("half.png", "Still frame"))[0];
  check("and in the export", Math.abs(still[0] - 128) <= 4, still.join());

  copyFileSync(join(M, "red.png"), join(M, "gone.png"));
  await open("gone.png");
  rmSync(join(M, "gone.png"));
  // A new media id stands in for reopening the project with the file away.
  await page.evaluate(() =>
    window.__or.editor.apply("Fresh", p => {
      const m = Object.values(p.media)[0];
      return { ...p, media: { x: { ...m, id: "x" } }, tracks: p.tracks.map(t => ({ ...t, items: t.items.map(i => ({ ...i, mediaId: "x" })) })) };
    }),
  );
  await page.waitForTimeout(500);
  const away = await middle();
  await page.evaluate(async path => {
    await window.openroll.qa.allow([path]);
    window.__or.editor.apply("Relink media", p => ({ ...p, media: { x: { ...p.media.x, path } } }));
  }, join(M, "red.png"));
  await page.waitForTimeout(500);
  await middle();
  await page.waitForTimeout(500);
  const back = await middle();
  check("a relinked picture comes back", away[0] < 40 && back[0] > 200, `${away.join()} then ${back.join()}`);
  rmSync(M, { recursive: true, force: true });
}
