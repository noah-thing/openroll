// Takes an installed, published OpenRoll to a new build with its own updater, the way it happens for people:
// find, download, verify, quit, replace, reopen. Run it on the draft before publishing.
// usage: node qa/update-release.mjs <installed app> <folder with the new release's files> <new version> [--quit]
// With --quit the app is quit and nothing should open again.
import { chromium } from "playwright-core";
import { execFileSync, spawn } from "node:child_process";
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { check } from "./lib.mjs";

const [target, folder, version] = [resolve(process.argv[2]), resolve(process.argv[3]), process.argv[4]];
const quitOnly = process.argv.includes("--quit");
const exe = target.endsWith(".app") ? join(target, "Contents/MacOS/OpenRoll") : target;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const server = createServer((req, res) => {
  const base = `http://127.0.0.1:${server.address().port}`;
  if (req.url === "/latest") {
    res.setHeader("content-type", "application/json");
    const assets = readdirSync(folder).map(name => ({ name, size: statSync(join(folder, name)).size, browser_download_url: `${base}/${name}` }));
    return res.end(JSON.stringify({ tag_name: `v${version}`, html_url: base, draft: false, prerelease: false, body: "## Notes\n\nFrom the test.", assets }));
  }
  const file = join(folder, basename(req.url));
  if (!existsSync(file)) return (res.statusCode = 404), res.end();
  createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(0, "127.0.0.1", r));

const profile = await mkdtemp(join(tmpdir(), "openroll-upgrade-"));
const extra = process.platform === "linux" ? ["--no-sandbox"] : process.platform === "darwin" ? ["--use-mock-keychain"] : [];

async function start() {
  const child = spawn(exe, ["--remote-debugging-port=9335", `--user-data-dir=${profile}`, ...extra], {
    env: { ...process.env, OPENROLL_UPDATE_FEED: `http://127.0.0.1:${server.address().port}/latest` },
    stdio: "ignore",
  });
  let browser = null;
  for (let i = 0; i < 120 && !browser; i++) {
    browser = await chromium.connectOverCDP("http://127.0.0.1:9335").catch(() => null);
    if (!browser?.contexts()[0]?.pages().length) {
      await browser?.close().catch(() => {});
      browser = null;
      await sleep(500);
    }
  }
  if (!browser) throw new Error("the app did not start");
  const page = browser.contexts()[0].pages()[0];
  await page.waitForSelector(".home", { timeout: 30_000 });
  return { child, page };
}

/** What is on disk now, without starting it. */
function installed() {
  if (process.platform === "darwin") return execFileSync("/usr/bin/defaults", ["read", join(target, "Contents/Info.plist"), "CFBundleShortVersionString"], { encoding: "utf8" }).trim();
  // Between the old files going and the new ones landing there is nothing to read.
  if (process.platform === "win32") return execFileSync("powershell", ["-NoProfile", "-Command", `if (Test-Path '${target}') { (Get-Item '${target}').VersionInfo.ProductVersion } else { 'missing' }`], { encoding: "utf8" }).trim().replace(/\.0$/, "");
  const fresh = readdirSync(folder).find(n => n.endsWith(".AppImage"));
  return readFileSync(target).equals(readFileSync(join(folder, fresh))) ? version : "old";
}

/** Processes started from the app's own files. The updater reopens it without our debugging port. */
function running() {
  try {
    if (process.platform === "win32") return execFileSync("tasklist", ["/FI", "IMAGENAME eq OpenRoll.exe", "/NH"], { encoding: "utf8" }).includes("OpenRoll.exe");
    return !!execFileSync("pgrep", ["-f", process.platform === "darwin" ? exe : "openroll"], { encoding: "utf8" }).trim();
  } catch {
    return false;
  }
}

function stop() {
  try {
    if (process.platform === "win32") execFileSync("taskkill", ["/F", "/T", "/IM", "OpenRoll.exe"], { stdio: "ignore" });
    else execFileSync("pkill", ["-f", process.platform === "darwin" ? exe : "/tmp/.mount_"], { stdio: "ignore" });
  } catch {
    // Nothing left to stop.
  }
}

try {
  const old = await start();
  const from = await old.page.evaluate(() => window.openroll.versions.app);
  console.log("started", from);
  await old.page.evaluate(() => void window.openroll.updates.check());
  const state = () => old.page.evaluate(() => window.openroll.updates.state());
  let s = await state();
  for (let i = 0; i < 240 && !["ready", "current", "unreachable", "manual"].includes(s.status); i++) {
    await sleep(500);
    s = await state();
  }
  check(`${from} downloads and verifies ${version}`, s.status === "ready" && s.version === version, JSON.stringify({ ...s, notes: undefined }));
  check("it asks to restart", (await old.page.locator(".update-notice").innerText()).includes("Update ready"));
  const ended = new Promise(r => old.child.once("exit", r));
  // A Mac app stays open without windows, so there it takes the signal that quits it like Cmd Q.
  if (quitOnly && process.platform === "darwin") old.child.kill("SIGTERM");
  else await old.page.evaluate(quit => (quit ? window.close() : void window.openroll.updates.installNow()), quitOnly).catch(() => {});
  await Promise.race([ended, sleep(20_000)]);
  for (let i = 0; i < 120 && installed() !== version; i++) await sleep(1000);
  check("the new version is installed", installed() === version, installed());
  if (quitOnly) {
    await sleep(8000);
    check("it stays closed", !running());
  } else {
    for (let i = 0; i < 60 && !running(); i++) await sleep(1000);
    check("it opens again by itself", running());
    await sleep(4000);
    check("and stays open", running());
  }
  stop();
  await sleep(2000);

  const now = await start();
  check("it runs as the new version", (await now.page.evaluate(() => window.openroll.versions.app)) === version);
  check("what's new shows once", await now.page.locator(".whats-new").isVisible());
  await now.page.locator(".whats-new .export").click();
  await now.page.click('button[aria-label="Settings"]');
  check("the settings button opens settings", await now.page.locator('[role="dialog"][aria-label="Settings"]').isVisible());
  await now.page.screenshot({ path: `qa/shots/upgraded-${process.platform}.png` }).catch(() => {});
} catch (err) {
  check("upgrade", false, err.stack);
} finally {
  stop();
  server.close();
  setTimeout(() => process.exit(), 1000).unref();
}
