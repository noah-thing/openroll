import { History, type Entry } from "../../core/history";
import { sameProject } from "../../core/same";
import { deleteItems, duplicateItems, split } from "../../core/edit";
import { createProject, findEditable, findItem, itemEnd, type MediaRef, type Micros, type Project } from "../../core/project";
import { Player } from "../../engine/player";
import { derived } from "./derived-media";
import { LOCKED } from "./timeline-actions";

export type Listener = () => void;

export interface Toast {
  id: number;
  message: string;
  undo?: boolean;
  /** The step the undo button takes back. The button goes away once that is no longer the latest one. */
  step?: Entry | null;
  tone?: "error";
  /** A button on the toast, e.g. offering to reframe clips. */
  action?: { label: string; run(): void };
  /** A second button that only dismisses, for questions with a no. */
  decline?: string;
  /** Runs once when the toast goes away for any reason. */
  onClose?(): void;
}

const SAVE_DELAY = 400;

/**
 * Everything the editor screen works on. Components read it through useEditor() and
 * change it only through methods here, so every edit lands in undo history and gets
 * saved, and nothing writes to the project behind the history's back.
 */
export class Editor {
  /** Who opened each project file last. */
  private static opened = new Map<string, Editor>();
  project: Project;
  path: string | null;
  selection: string[] = [];
  history = new History();
  player: Player | null = null;
  toasts: Toast[] = [];
  saveState: "saved" | "saving" | "unsaved" | "error" = "saved";
  /** In and out points shown on the ruler. Kept for the session, not saved in the project. */
  range: { in: Micros | null; out: Micros | null } = { in: null, out: null };
  /** Shuttle speed while J or L is stepping the playhead, 0 otherwise. */
  shuttle = 0;
  /** Set while a range or the stretch around the playhead is looping. */
  looping = false;
  private listeners = new Set<Listener>();
  private saveTimer = 0;
  private writing: Promise<void> | null = null;
  private toastId = 0;
  private stopDerived: (() => void) | null = null;
  private closed = false;
  private closers = new Set<() => Promise<unknown>>();

  constructor(project?: Project, path: string | null = null) {
    this.project = project ?? createProject();
    this.path = path;
    if (path) Editor.opened.set(path, this);
  }

  /**
   * An import or a take that ends after its project closed still lands in the file. Once that file
   * was opened again this copy is old, and saving it would undo what was done since.
   */
  private get stale(): boolean {
    return this.closed && this.path !== null && Editor.opened.get(this.path) !== this;
  }

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  attachPlayer(player: Player): void {
    this.player = player;
    player.setProject(this.project, this.urls());
    player.onSlowDecode = mediaId => {
      const m = this.project.media[mediaId];
      if (m) void derived.maybeProxy(m, true);
    };
    // A finished proxy or prepared copy changes which file the preview reads.
    this.stopDerived?.();
    const stopUrls = derived.subscribe(() => this.player?.setProject(this.project, this.urls()));
    // Background conversions back off to one at a time while the timeline plays.
    let wasPlaying = false;
    const stopPlay = player.subscribe(() => {
      if (player.playing === wasPlaying) return;
      wasPlaying = player.playing;
      window.openroll.convert.setPlayback(wasPlaying);
    });
    this.stopDerived = () => {
      stopUrls();
      stopPlay();
      if (wasPlaying) window.openroll.convert.setPlayback(false);
    };
  }

  /** What the preview reads: a proxy or prepared copy when there is one. */
  urls(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const m of Object.values(this.project.media)) out[m.id] = derived.previewUrl(m);
    return out;
  }

  /** What an export reads: the original, or the prepared copy where the original cannot be decoded. Never a proxy. */
  exportUrls(project: Project = this.project): Record<string, string> {
    const out: Record<string, string> = {};
    for (const m of Object.values(project.media)) out[m.id] = derived.decodeUrl(m);
    return out;
  }

  /**
   * Apply an edit. `group` coalesces a run of edits (a drag, a slider) into one undo step;
   * call `endGroup()` when the gesture ends.
   */
  apply(label: string, fn: (p: Project) => Project, group?: string): boolean {
    if (this.stale) return false;
    const before = this.project;
    const next = fn(before);
    // A trim against the end of the footage or a slider let go where it was is not a step to undo.
    if (sameProject(before, next)) return false;
    this.history.push(before, label, group);
    this.commit(next);
    return true;
  }

  /**
   * Record facts measured from a file (loudness, beats). Not an edit, so it adds no undo
   * step, but it is saved and the player sees it.
   */
  annotateMedia(id: string, patch: Partial<MediaRef>): void {
    const m = this.project.media[id];
    if (!m || this.stale) return;
    this.commit({ ...this.project, media: { ...this.project.media, [id]: { ...m, ...patch } } });
  }

  endGroup(): void {
    this.history.seal();
  }

  private commit(next: Project): void {
    this.project = next;
    this.selection = this.selection.filter(id => findItem(next, id));
    this.player?.setProject(next, this.urls());
    this.scheduleSave();
    this.emit();
  }

  undo(): void {
    const e = this.history.undo(this.project);
    if (!e) return;
    this.commit(e.project);
    this.toast(`Undid ${e.label.toLowerCase()}`);
  }

  redo(): void {
    const e = this.history.redo(this.project);
    if (!e) return;
    this.commit(e.project);
    this.toast(`Redid ${e.label.toLowerCase()}`);
  }

  /** Jump to the state after `applied` steps, walking undo or redo as far as needed in one commit. */
  travelTo(applied: number): void {
    const now = this.history.timeline.applied;
    let project = this.project;
    for (let n = now; n > applied; n--) project = this.history.undo(project)?.project ?? project;
    for (let n = now; n < applied; n++) project = this.history.redo(project)?.project ?? project;
    if (project === this.project) return;
    this.commit(project);
  }

  select(ids: string[]): void {
    if (ids.length === this.selection.length && ids.every((id, i) => id === this.selection[i])) return;
    this.selection = ids;
    this.emit();
  }

  setRange(range: { in: Micros | null; out: Micros | null }): void {
    this.range = range;
    this.emit();
  }

  setShuttle(rate: number, looping = this.looping): void {
    if (rate === this.shuttle && looping === this.looping) return;
    this.shuttle = rate;
    this.looping = looping;
    this.emit();
  }

  /** Seek while dragging the playhead: moves the frame and plays a short grain of sound. */
  scrub(t: Micros): void {
    this.player?.scrub(t);
  }

  get time(): Micros {
    return this.player?.time ?? 0;
  }

  seek(t: Micros): void {
    this.player?.seek(t);
  }

  /** Edit points on the main track, plus every clip edge when there is no main track content. */
  jumpEdit(dir: -1 | 1): void {
    const t = this.time;
    const points = new Set<number>([0]);
    for (const track of this.project.tracks) for (const i of track.items) {
      points.add(i.start);
      points.add(itemEnd(i));
    }
    const sorted = [...points].sort((a, b) => a - b);
    const target = dir > 0 ? sorted.find(p => p > t + 1000) : sorted.reverse().find(p => p < t - 1000);
    if (target !== undefined) this.seek(target);
  }

  splitAtPlayhead(): void {
    const t = this.time;
    const ids = this.selection.length ? this.selection : undefined;
    const ok = this.apply("Split", p => split(p, t, ids));
    if (!ok && ids) this.apply("Split", p => split(p, t));
    else if (!ok) this.toast("Move the playhead over a clip to split it");
  }

  deleteSelection(): void {
    if (!this.selection.length) return;
    const ids = this.selection.filter(id => findEditable(this.project, id));
    const n = ids.length;
    if (n && this.apply(n === 1 ? "Delete clip" : `Delete ${n} clips`, p => deleteItems(p, ids))) {
      this.selection = [];
      this.toast(n === 1 ? "Clip deleted" : `${n} clips deleted`, { undo: true });
    } else this.toast(LOCKED);
  }

  duplicateSelection(): void {
    if (this.selection.length) this.apply("Duplicate", p => duplicateItems(p, this.selection));
  }

  selectAll(): void {
    this.select(this.project.tracks.flatMap(t => t.items.map(i => i.id)));
  }

  toast(message: string, opts: Omit<Toast, "id" | "message"> = {}): void {
    const t: Toast = { id: ++this.toastId, message, ...opts, ...(opts.undo ? { step: this.history.last } : {}) };
    const crowded = this.toasts.slice(0, -2);
    this.toasts = [...this.toasts.slice(-2), t];
    this.emit();
    for (const old of crowded) old.onClose?.();
    setTimeout(() => this.dismissToast(t.id), opts.action ? 10_000 : opts.tone === "error" ? 6000 : 3200);
  }

  dismissToast(id: number): void {
    const t = this.toasts.find(x => x.id === id);
    if (!t) return;
    this.toasts = this.toasts.filter(x => x !== t);
    this.emit();
    t.onClose?.();
  }

  private scheduleSave(): void {
    this.saveState = "unsaved";
    window.openroll.setDirty(true);
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void this.save(), SAVE_DELAY);
  }

  /** Resolves once the project on screen is on disk or the write failed. Writes never overlap. */
  save(): Promise<void> {
    clearTimeout(this.saveTimer);
    const run = (this.writing ?? Promise.resolve()).then(() => this.write());
    const tracked = run.finally(() => {
      if (this.writing === tracked) this.writing = null;
    });
    this.writing = tracked;
    return tracked;
  }

  /** Something that has to end before the project closes, such as a take being recorded. */
  beforeClose(end: () => Promise<unknown>): () => void {
    this.closers.add(end);
    return () => void this.closers.delete(end);
  }

  /** Save for the last time: ends what is still running first. */
  async finish(): Promise<void> {
    await Promise.allSettled([...this.closers].map(end => end()));
    await this.save();
  }

  private async write(): Promise<void> {
    if (this.saveState === "saved" || this.stale) return;
    this.saveState = "saving";
    this.emit();
    const snapshot = this.project;
    const r = await window.openroll.projects.save(this.path, snapshot.name, JSON.stringify(snapshot)).catch((err: Error) => ({ ok: false as const, error: err.message, path: undefined }));
    if (!r.ok) {
      this.saveState = "error";
      this.toast(`Could not save: ${r.error}`, { tone: "error" });
      this.emit();
      return;
    }
    if (r.path && r.path !== this.path) Editor.opened.set(r.path, this);
    this.path = r.path ?? this.path;
    void this.saveThumb();
    // An edit may have landed while we were writing; that one saves on its own timer.
    if (this.project === snapshot) {
      this.saveState = "saved";
      window.openroll.setDirty(false);
    }
    this.emit();
  }

  private thumbAt = 0;

  /** A small picture of the edit for the home screen, refreshed at most every 20 s. */
  async saveThumb(force = false): Promise<void> {
    const player = this.player;
    if (!player || !this.path || (!force && Date.now() - this.thumbAt < 20_000)) return;
    if (!this.project.tracks.some(t => t.items.length)) return;
    this.thumbAt = Date.now();
    try {
      const img = await player.snapshot(player.time);
      const w = Math.min(480, img.width), h = Math.round((img.height * w) / img.width);
      const src = new OffscreenCanvas(img.width, img.height);
      src.getContext("2d")!.putImageData(img, 0, 0);
      const out = new OffscreenCanvas(w, h);
      out.getContext("2d")!.drawImage(src, 0, 0, w, h);
      const blob = await out.convertToBlob({ type: "image/jpeg", quality: 0.8 });
      await window.openroll.projects.saveThumb(this.path, new Uint8Array(await blob.arrayBuffer()));
    } catch {
      // A missing thumbnail only costs a blank card.
    }
  }

  dispose(): void {
    this.stopDerived?.();
    void this.save();
    this.closed = true;
    this.player = null;
    this.listeners.clear();
  }
}
