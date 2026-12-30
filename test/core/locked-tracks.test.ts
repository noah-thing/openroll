import { beforeEach, describe, expect, it } from "vitest";
import { applyOps, type Op } from "../../src/core/agent/ops";
import { detachAudio } from "../../src/core/audio-edit";
import { insertItems, mediaItem, moveItem, rippleDeleteRange, setSpeed, setSpeedRamp, setTrack, setTransition, trim, updateItem } from "../../src/core/edit";
import { addEffectTo, setFilter } from "../../src/core/look/edit";
import { createProject, findItem, mainTrack, type MediaItem, type MediaRef, type Project } from "../../src/core/project";
import { pasteStyle, setFreeze, setItemColor } from "../../src/core/timeline-edit";

const S = 1_000_000;
const ref = (id: string): MediaRef => ({ id, kind: "video", path: `/m/${id}`, name: id, size: 1, mtime: 1, duration: 10 * S, hasAudio: true, hasVideo: true, width: 1920, height: 1080 });

let p: Project;
let a: MediaItem, b: MediaItem, free: MediaItem;

beforeEach(() => {
  p = createProject("t");
  p.media.a = ref("a");
  p = applyOps(p, [
    { op: "add_clip", media: "a", duration: 4 },
    { op: "add_clip", media: "a", in: 2, duration: 4 },
    { op: "add_track", kind: "video", as: "o" },
    { op: "add_clip", media: "a", track: "$o", at: 0, duration: 3 },
  ]).project;
  p = setTrack(p, mainTrack(p).id, { locked: true });
  [a, b] = mainTrack(p).items as MediaItem[];
  free = p.tracks.find(t => t.kind === "video" && !t.main)!.items[0] as MediaItem;
});

describe("a locked track", () => {
  it("refuses every edit to its clips", () => {
    const main = mainTrack(p).id;
    const edits: Record<string, Project> = {
      move: moveItem(p, a.id, { trackId: main, start: 6 * S }),
      trim: trim(p, a.id, "end", -S),
      update: updateItem(p, a.id, { volume: 0 }),
      speed: setSpeed(p, a.id, 2),
      ramp: setSpeedRamp(p, a.id, [{ x: 0, v: 1 }, { x: 1, v: 3 }]),
      transition: setTransition(p, b.id, "dissolve", S / 2),
      filter: setFilter(p, a.id, "film", 1),
      effect: addEffectTo(p, a.id, "glow").project,
      style: pasteStyle(p, free, [a.id]),
      label: setItemColor(p, [a.id], "teal"),
      freeze: setFreeze(p, a.id, true),
      detach: detachAudio(p, a.id),
    };
    for (const [name, next] of Object.entries(edits)) expect(next, name).toBe(p);
  });

  it("takes no new clip, which lands on a lane above", () => {
    const next = insertItems(p, [mediaItem(p.media.a, 0)]);
    expect(mainTrack(next).items).toEqual(mainTrack(p).items);
  });

  it("stays put when a range is removed elsewhere", () => {
    const next = rippleDeleteRange(p, S, 2 * S);
    expect(mainTrack(next).items).toEqual(mainTrack(p).items);
    expect((findItem(next, free.id)!.item as MediaItem).duration).toBe(S);
  });

  it("tells an AI why it was refused", () => {
    const ops: Op[] = [
      { op: "trim", id: a.id, duration: 1 },
      { op: "move", id: a.id, at: 3 },
      { op: "set", id: a.id, props: { volume: 0 } },
      { op: "delete", ids: [a.id] },
    ];
    for (const op of ops) expect(() => applyOps(p, [op]), op.op).toThrow(/locked/);
  });
});
