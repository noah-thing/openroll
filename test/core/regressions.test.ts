import { describe, expect, it } from "vitest";
import { applyOps, type Op } from "../../src/core/agent/ops";
import { sample, sliceKeys } from "../../src/core/animate";
import { cutToBeat } from "../../src/core/beat-edit";
import { captionText } from "../../src/core/captions";
import { deleteItems, insertItems, rippleDeleteRange, setSpeed, setSpeedRamp, split, trim } from "../../src/core/edit";
import { readProject } from "../../src/core/load";
import { createProject, findItem, frameCount, mainTrack, sourceSpan, type CaptionItem, type Item, type Keyframe, type MediaItem, type MediaRef, type Project } from "../../src/core/project";
import { same } from "../../src/core/same";
import { buildScene } from "../../src/core/scene";
import { planCuts } from "../../src/core/smartcut";
import { captureTemplate } from "../../src/core/template-capture";
import { copyItems, freezeFrame, pasteItems, pasteStyle, rippleTrim, rollTrim, setFreeze, setItemColor } from "../../src/core/timeline-edit";

const S = 1_000_000;
const ref = (id: string, seconds = 10, kind: MediaRef["kind"] = "video"): MediaRef => ({
  id, kind, path: `/m/${id}`, name: id, size: 1, mtime: 1, duration: seconds * S, hasAudio: kind !== "image", hasVideo: kind !== "audio", width: 1920, height: 1080,
});
const make = (media: MediaRef[], ops: Op[] = []): Project => {
  const p = createProject("t");
  for (const m of media) p.media[m.id] = m;
  return ops.length ? applyOps(p, ops).project : p;
};
const main = (p: Project) => mainTrack(p).items as MediaItem[];
const overlay = (p: Project) => p.tracks.find(t => t.kind === "video" && !t.main)!;
const visual = (p: Project, t: number) => {
  const n = buildScene(p, t)[0];
  if (n.kind !== "visual") throw new Error("expected one visual");
  return n.visual;
};

describe("clipboard", () => {
  it("pastes an overlay above the main track after its lane went away with it", () => {
    const p = make([ref("a"), ref("b")], [
      { op: "add_clip", media: "a" },
      { op: "add_track", kind: "video", as: "o" },
      { op: "add_clip", media: "b", track: "$o", at: 2, duration: 3 },
    ]);
    const lane = overlay(p);
    delete lane.pinned;
    const clip = copyItems(p, [lane.items[0].id])!;
    const pasted = pasteItems(deleteItems(p, [lane.items[0].id]), clip, 4 * S).project;
    expect(main(pasted).map(i => i.mediaId)).toEqual(["a"]);
    expect(overlay(pasted).items.map(i => [i.start / S, i.duration / S])).toEqual([[4, 3]]);
  });

  it("carries curves, colour mixer and fill with a pasted look", () => {
    const p = make([ref("a")], [{ op: "add_clip", media: "a" }, { op: "add_clip", media: "a" }]);
    const [a, b] = main(p);
    a.fill = { mode: "blur" };
    a.curves = { master: [{ x: 0, y: 0.2 }, { x: 1, y: 1 }] } as MediaItem["curves"];
    const pasted = findItem(pasteStyle(p, a, [b.id]), b.id)!.item as MediaItem;
    expect(pasted.fill).toEqual(a.fill);
    expect(pasted.curves).toEqual(a.curves);
  });
});

describe("cutting a clip with an entrance and an exit", () => {
  const p = make([ref("a")], [
    { op: "add_clip", media: "a", as: "a" },
    { op: "set", id: "$a", props: { animationIn: { kind: "fade", duration: 1 }, animationOut: { kind: "fade", duration: 1 } } },
  ]);

  it("plays straight through a split", () => {
    const cut = split(p, 5 * S);
    expect(visual(cut, 4.99 * S).place.opacity).toBe(1);
    expect(visual(cut, 5.01 * S).place.opacity).toBe(1);
    expect(main(cut).map(i => [!!i.animationIn, !!i.animationOut])).toEqual([[true, false], [false, true]]);
  });

  it("plays straight through a removed range", () => {
    expect(visual(rippleDeleteRange(p, 4 * S, 6 * S), 3.99 * S).place.opacity).toBe(1);
  });
});

describe("freeze", () => {
  const moving = make([ref("a")], [
    { op: "add_clip", media: "a", as: "a" },
    { op: "keyframe", id: "$a", prop: "transform.scale", at: 0, value: 1, ease: "linear" },
    { op: "keyframe", id: "$a", prop: "transform.scale", at: 10, value: 2 },
  ]);

  it("holds the framing the clip had at that moment", () => {
    const p = freezeFrame(moving, main(moving)[0].id, 5 * S);
    expect(visual(p, 5.5 * S).place.width).toBeCloseTo(1920 * 1.5, 0);
  });

  it("lets an AI make a still longer than the footage left behind it", () => {
    const p = freezeFrame(moving, main(moving)[0].id, 9 * S);
    const still = main(p).find(i => i.freeze)!;
    const longer = applyOps(p, [{ op: "trim", id: still.id, duration: 5 }]).project;
    expect(findItem(longer, still.id)!.item.duration).toBe(5 * S);
  });

  it("plays no further than the file when unfrozen", () => {
    const p = freezeFrame(moving, main(moving)[0].id, 9 * S);
    const still = main(p).find(i => i.freeze)!;
    const playing = setFreeze(trim(p, still.id, "end", 8 * S), still.id, false);
    const item = findItem(playing, still.id)!.item as MediaItem;
    expect(item.freeze).toBeUndefined();
    expect(item.in + sourceSpan(item)).toBeLessThanOrEqual(10 * S);
  });
});

describe("speed", () => {
  const p = make([ref("a")], [
    { op: "add_clip", media: "a", as: "a" },
    { op: "keyframe", id: "$a", prop: "transform.x", at: 0, value: 0 },
    { op: "keyframe", id: "$a", prop: "transform.x", at: 8, value: 500 },
  ]);
  const times = (q: Project) => main(q)[0].keyframes!["transform.x"].map(k => k.t / S);

  it("keeps keys on the footage they were set on", () => {
    expect(times(setSpeed(p, main(p)[0].id, 2))).toEqual([0, 4]);
  });

  it("does the same for a curve, and back again", () => {
    const id = main(p)[0].id;
    const curved = setSpeedRamp(p, id, [{ x: 0, v: 1 }, { x: 1, v: 4 }]);
    expect(times(curved)[1]).toBeLessThan(8);
    expect(times(setSpeed(curved, id, 1))[1]).toBeCloseTo(8, 3);
  });
});

describe("trims", () => {
  it("ripple trims a clip start outwards when it touches the one before", () => {
    const p = make([ref("a")], [
      { op: "add_track", kind: "video", as: "o" },
      { op: "add_clip", media: "a", track: "$o", at: 0, duration: 3 },
      { op: "add_clip", media: "a", track: "$o", at: 3, in: 4, duration: 3 },
      { op: "add_clip", media: "a", track: "$o", at: 6, duration: 2 },
    ]);
    const second = overlay(p).items[1].id;
    const items = overlay(rippleTrim(p, second, "start", -S)).items as MediaItem[];
    expect(items.map(i => [i.start / S, i.duration / S])).toEqual([[0, 3], [3, 4], [7, 2]]);
    expect(items[1].in).toBe(3 * S);
  });

  it("keeps the transition when a cut is rolled", () => {
    const p = make([ref("a"), ref("b")], [
      { op: "add_clip", media: "a", duration: 4, as: "a" },
      { op: "add_clip", media: "b", in: 2, duration: 4, as: "b" },
      { op: "transition", id: "$b", kind: "dissolve", duration: 0.5 },
    ]);
    const [a, b] = main(p);
    const rolled = rollTrim(p, a.id, b.id, S);
    expect(main(rolled)[1].start).toBe(5 * S);
    expect(main(rolled)[1].transitionIn?.kind).toBe("dissolve");
  });
});

it("a colour label leaves the picture of a colour clip alone", () => {
  const p = make([], [{ op: "add_color", color: "#ff0000", at: 0, duration: 2 }]);
  expect(setItemColor(p, [mainTrack(p).items[0].id], "teal")).toBe(p);
});

it("a transparent background survives saving and opening", () => {
  const p = createProject("t");
  p.settings.background = "none";
  const r = readProject(JSON.stringify(p));
  expect(r.ok && r.project.settings.background).toBe("none");
  expect(r.ok && r.repairs).toEqual([]);
});

describe("fillers", () => {
  const words = (line: string) => line.split(" ").map((text, i) => ({ text, start: i * 0.4 * S, end: (i * 0.4 + 0.35) * S }));
  const cuts = (line: string, language: string) => planCuts(words(line), { from: 0, to: line.split(" ").length * 0.4 * S }, { pauses: false, language }).fillers;

  it.each([["eu tenho um carro e um cachorro", "pt"], ["er is er een", "nl"], ["er kommt um acht", "de"]])("leaves %s alone", (line, language) => {
    expect(cuts(line, language)).toBe(0);
  });

  it("still finds them where the sound means nothing", () => {
    expect(cuts("so um we went", "en")).toBe(1);
    expect(cuts("eu uhm tenho", "pt")).toBe(1);
  });
});

it("cutting to the beat never runs a short clip past its file", () => {
  const p = make([ref("a", 1), { ...ref("m", 20, "audio"), beats: [0, 4, 8, 12].map(t => t * S) }], [
    { op: "add_clip", media: "a" },
    { op: "add_clip", media: "m", at: 0 },
  ]);
  const music = p.tracks.find(t => t.kind === "audio")!.items[0].id;
  const r = cutToBeat(p, [main(p)[0].id], music, 1);
  expect(r.pieces).toBeGreaterThan(2);
  for (const i of main(r.project)) expect(i.in + sourceSpan(i)).toBeLessThanOrEqual(1 * S);
});

describe("agent ops", () => {
  it("adds clips after each other with an automatic track", () => {
    const p = make([ref("a"), ref("b")], [{ op: "add_clip", media: "a" }, { op: "add_clip", media: "b", track: "auto" }]);
    expect(main(p).map(i => i.mediaId)).toEqual(["a", "b"]);
  });

  it("changes the words a caption shows, and keeps a style set in the same call", () => {
    const caption: CaptionItem = {
      id: "c", type: "caption", start: 0, duration: 2 * S, transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
      style: { text: "", font: "Inter", size: 50, weight: 700, color: "#ffffff", align: "center", lineHeight: 1, letterSpacing: 0 },
      words: [{ text: "helo", start: 0, end: S }],
    };
    const p = applyOps(insertItems(createProject("t"), [caption]), [{ op: "set", id: "c", props: { text: "hello there", style: { size: 80 } } }]).project;
    const item = findItem(p, "c")!.item as CaptionItem;
    expect(captionText(item)).toBe("hello there");
    expect(item.style.size).toBe(80);
  });
});

describe("keyframe windows", () => {
  const keys: Keyframe[] = [{ t: 0, v: 0, ease: "ease" }, { t: 4 * S, v: 100, ease: [0.2, 0.9, 0.4, 1] }, { t: 10 * S, v: -50, ease: "linear" }];

  it.each([[1, 9], [0, 10], [1, 3], [4, 8], [5, 6], [2, 20]])("reads the same from %i s to %i s", (from, to) => {
    const part = sliceKeys(keys, from * S, to * S);
    for (let t = from * S; t <= to * S; t += S / 4) expect(sample(part, t - from * S)).toBeCloseTo(sample(keys, t), 3);
    expect(part.every(k => k.t >= 0 && k.t <= (to - from) * S)).toBe(true);
  });

  it("holds the nearest value where there is no motion", () => {
    expect(sliceKeys(keys, 12 * S, 14 * S)).toEqual([{ t: 0, v: -50, ease: "linear" }]);
  });

  it("a template of a trimmed clip moves like the clip", () => {
    const p = make([ref("a")], [
      { op: "add_clip", media: "a", as: "a" },
      { op: "keyframe", id: "$a", prop: "transform.scale", at: 0, value: 1, ease: "ease" },
      { op: "keyframe", id: "$a", prop: "transform.scale", at: 10, value: 2 },
    ]);
    const half = trim(p, main(p)[0].id, "start", 5 * S);
    const r = captureTemplate(half, null, "x");
    if (!r.ok) throw new Error(r.error);
    const from = main(half)[0].keyframes!["transform.scale"], to = r.template.tracks[0].items[0].keyframes!["transform.scale"];
    for (let t = 0; t <= 5 * S; t += S / 2) expect(sample(to, t)).toBeCloseTo(sample(from, t), 3);
  });
});

describe("frames in an export", () => {
  it("adds no empty frame for a length rounded up to a whole microsecond", () => {
    for (const fps of [24, 25, 30, 50, 60, 29.97, 23.976]) {
      for (let n = 1; n <= 400; n++) expect(frameCount(Math.round((n / fps) * 1e6), fps), `${n} at ${fps}`).toBe(n);
    }
  });

  it("covers a part frame and never drops to nothing", () => {
    expect(frameCount(1_010_000, 30)).toBe(31);
    expect(frameCount(1, 30)).toBe(1);
  });
});

it("a reversed clip starts on the last frame inside its trim", () => {
  const p = make([ref("a")], [{ op: "add_clip", media: "a", in: 2, duration: 3, as: "a" }, { op: "set", id: "$a", props: { reversed: true } }]);
  const v = visual(p, 0);
  expect(v.kind === "media" && v.sourceTime).toBe(5 * S - 1);
});

describe("same", () => {
  it("compares by content and treats a missing field like undefined", () => {
    const a = { x: 1, list: [{ y: 2 }] };
    expect(same(a, { x: 1, list: [{ y: 2 }], z: undefined })).toBe(true);
    expect(same(a, { x: 1, list: [{ y: 3 }] })).toBe(false);
    expect(same([1, 2], [1])).toBe(false);
    expect(same(null as unknown as Item, {} as Item)).toBe(false);
  });
});

it("a freeze frame of a reversed clip holds the frame that was on screen", () => {
  const p = make([ref("a")], [{ op: "add_clip", media: "a", as: "a" }, { op: "set", id: "$a", props: { reversed: true } }]);
  const before = visual(p, 3 * S);
  const after = visual(freezeFrame(p, main(p)[0].id, 3 * S), 3.5 * S);
  expect(before.kind === "media" && after.kind === "media" && after.sourceTime === before.sourceTime).toBe(true);
});
