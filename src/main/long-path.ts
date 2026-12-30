import { realpath } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

/**
 * Windows knows many folders by a short name as well, C:\PROGRA~1 for Program Files, and hands them out
 * itself: the temp folder of anyone with a long user name has one. Rules about folders need the real name.
 */
export async function longPath(path: string, platform: string = process.platform): Promise<string> {
  // Looking at a share would sign in to its server.
  if (platform !== "win32" || !/~\d/.test(path) || /^[\\/]{2}/.test(path)) return path;
  let rest = basename(path);
  for (let dir = dirname(path); ; dir = dirname(dir)) {
    const real = await realpath(dir).catch(() => null);
    // A mapped drive resolves to its share.
    if (real) return real.startsWith("\\\\") ? path : join(real, rest);
    if (dir === dirname(dir)) return path;
    rest = join(basename(dir), rest);
  }
}
