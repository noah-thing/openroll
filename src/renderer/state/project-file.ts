import { readProject, type LoadResult } from "../../core/load";
import { ipcReason } from "../../engine/exporter";

/** Read a project from disk. A file that cannot be opened says why: missing rights and a dead network drive are not a damaged project. */
export async function loadProjectFile(path: string): Promise<LoadResult> {
  try {
    return readProject((await window.openroll.projects.load(path)) ?? "");
  } catch (err) {
    return { ok: false, error: `The file could not be read (${ipcReason(err)}).` };
  }
}
