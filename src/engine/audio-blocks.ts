// Decoders hand out sound in pieces of about 20 ms. Played one by one at any speed but the
// original, every piece ends on a fraction of a sample, so neighbours overlap or leave a hole
// and each join clicks. Here pieces become longer blocks, and neighbouring blocks share a
// short stretch they crossfade over, which hides whatever rounding is left.

import type { WrappedAudioBuffer } from "mediabunny";
import type { MediaItem } from "../core/project";
import { localAtPlayed, playedOffset } from "../core/speed";
import { setRate } from "./audio-graph";

export interface Sound {
  planes: Float32Array[];
  sampleRate: number;
  /** Source seconds of the first sample. */
  timestamp: number;
}

export interface Block extends Sound {
  frames: number;
  /** Seconds at the start that the block before holds too. */
  lead: number;
  /** Seconds at the end that the next block holds too. */
  tail: number;
}

export interface BlockSizes {
  /** Seconds in the first block. Playback keeps it short so sound starts at once. */
  first: number;
  rest: number;
  /** Seconds two neighbours share. */
  shared: number;
}

/** A jump in the timestamps bigger than this is a real gap in the file. */
const GAP = 0.005;

interface Open {
  parts: Float32Array[][];
  sampleRate: number;
  timestamp: number;
  frames: number;
  lead: number;
}

export async function* joinSound(pieces: AsyncIterable<Sound>, sizes: BlockSizes): AsyncGenerator<Block> {
  let open: Open | null = null;
  let size = sizes.first;
  for await (const piece of pieces) {
    if (!piece.planes[0]?.length) continue;
    if (open && !follows(open, piece)) {
      yield close(open, 0);
      open = null;
    }
    if (open && open.frames >= size * open.sampleRate) {
      const shared = Math.min(Math.round(sizes.shared * open.sampleRate), open.frames >> 1);
      const block = close(open, shared / open.sampleRate);
      open = {
        parts: [block.planes.map(p => p.slice(block.frames - shared))],
        sampleRate: block.sampleRate,
        timestamp: block.timestamp + (block.frames - shared) / block.sampleRate,
        frames: shared,
        lead: block.tail,
      };
      size = sizes.rest;
      yield block;
    }
    open ??= { parts: [], sampleRate: piece.sampleRate, timestamp: piece.timestamp, frames: 0, lead: 0 };
    open.parts.push(piece.planes);
    open.frames += piece.planes[0].length;
  }
  if (open) yield close(open, 0);
}

function follows(open: Open, piece: Sound): boolean {
  const end = open.timestamp + open.frames / open.sampleRate;
  return piece.sampleRate === open.sampleRate && piece.planes.length === open.parts[0].length && Math.abs(piece.timestamp - end) < GAP;
}

function close(open: Open, tail: number): Block {
  const planes = open.parts[0].map((_, channel) => {
    const out = new Float32Array(open.frames);
    let at = 0;
    for (const part of open.parts) {
      out.set(part[channel], at);
      at += part[channel].length;
    }
    return out;
  });
  return { planes, frames: open.frames, sampleRate: open.sampleRate, timestamp: open.timestamp, lead: open.lead, tail };
}

export async function* decoded(buffers: AsyncIterable<WrappedAudioBuffer>): AsyncGenerator<Sound> {
  for await (const { buffer, timestamp } of buffers) {
    yield { planes: Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c)), sampleRate: buffer.sampleRate, timestamp };
  }
}

export interface PlayWindow {
  /** Source seconds to play. */
  from: number;
  to: number;
  /** Context time at which a source second is heard. */
  toCtx(source: number): number;
  /** Nothing can start before this context time; what should have is skipped. */
  earliest: number;
}

/** Schedule one block of a clip. Returns nothing when the block is over before it could start. */
export function playBlock(ctx: BaseAudioContext, out: AudioNode, item: MediaItem, block: Block, w: PlayWindow): { node: AudioBufferSourceNode; when: number } | null {
  const end = block.timestamp + block.frames / block.sampleRate;
  const to = Math.min(w.to, end);
  let from = Math.max(w.from, block.timestamp);
  let when = w.toCtx(from);
  if (when < w.earliest) {
    from += sourceDuring(item, from, w.earliest - when);
    when = w.earliest;
  }
  if (from >= to) return null;

  const buffer = ctx.createBuffer(block.planes.length, block.frames, block.sampleRate);
  block.planes.forEach((p, c) => buffer.copyToChannel(p as Float32Array<ArrayBuffer>, c));
  const node = ctx.createBufferSource();
  node.buffer = buffer;
  setRate(node, item, when, from, to);

  const fade = ctx.createGain();
  const leadEnd = block.timestamp + block.lead;
  if (from < leadEnd) {
    fade.gain.setValueAtTime((from - block.timestamp) / block.lead, when);
    fade.gain.linearRampToValueAtTime(1, w.toCtx(leadEnd));
  }
  if (block.tail > 0) {
    const start = Math.max(from, end - block.tail);
    fade.gain.setValueAtTime((end - start) / block.tail, Math.max(when, w.toCtx(start)));
    fade.gain.linearRampToValueAtTime(0, w.toCtx(end));
  }
  node.connect(fade).connect(out);
  node.addEventListener("ended", () => fade.disconnect());
  node.start(when, from - block.timestamp, to - from);
  return { node, when };
}

/** Source seconds a clip gets through in `seconds` of timeline, starting from source second `from`. */
function sourceDuring(item: MediaItem, from: number, seconds: number): number {
  const local = localAtPlayed(item, from * 1e6 - item.in);
  return (playedOffset(item, local + seconds * 1e6) - playedOffset(item, local)) / 1e6;
}
