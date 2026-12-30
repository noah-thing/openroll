import { describe, expect, it } from "vitest";
import { joinSound, type Block, type Sound } from "../../src/engine/audio-blocks";

const RATE = 48_000;
const SIZES = { first: 0.05, rest: 0.2, shared: 0.01 };

/** Stereo pieces of a counting signal, so every sample says where it came from. */
async function* pieces(count: number, frames = 1024, at = (n: number) => (n * frames) / RATE): AsyncGenerator<Sound> {
  for (let n = 0; n < count; n++) {
    const plane = Float32Array.from({ length: frames }, (_, i) => n * frames + i);
    yield { planes: [plane, plane.map(v => -v)], sampleRate: RATE, timestamp: at(n) };
  }
}

async function collect(source: AsyncIterable<Sound>): Promise<Block[]> {
  const out: Block[] = [];
  for await (const b of joinSound(source, SIZES)) out.push(b);
  return out;
}

describe("joinSound", () => {
  it("covers the whole source, with neighbours sharing what they crossfade over", async () => {
    const blocks = await collect(pieces(100));
    expect(blocks.length).toBeGreaterThan(5);
    let end = 0;
    for (const [n, b] of blocks.entries()) {
      const first = Math.round(b.timestamp * RATE);
      expect(b.planes[0][0]).toBe(first);
      expect(b.planes[1][b.frames - 1]).toBe(-(first + b.frames - 1));
      expect(first).toBe(n ? end - Math.round(b.lead * RATE) : 0);
      expect(b.lead).toBe(n ? blocks[n - 1].tail : 0);
      end = first + b.frames;
    }
    expect(end).toBe(100 * 1024);
    expect(blocks.at(-1)!.tail).toBe(0);
  });

  it("puts sound after a hole in the file where its timestamp says", async () => {
    const blocks = await collect(pieces(4, 1024, n => (n * 1024) / RATE + (n > 1 ? 1 : 0)));
    expect(blocks.map(b => [b.frames, b.lead, b.tail])).toEqual([[2048, 0, 0], [2048, 0, 0]]);
    expect(blocks[1].timestamp).toBeCloseTo(1 + 2048 / RATE, 6);
  });

  it("ignores timestamps that are only rounded", async () => {
    const blocks = await collect(pieces(2, 1024, n => Math.round((n * 1024 * 1000) / RATE) / 1000));
    expect(blocks).toHaveLength(1);
  });

  it("starts over when the sound changes shape", async () => {
    async function* mixed(): AsyncGenerator<Sound> {
      yield { planes: [new Float32Array(100)], sampleRate: RATE, timestamp: 0 };
      yield { planes: [new Float32Array(100), new Float32Array(100)], sampleRate: RATE, timestamp: 100 / RATE };
    }
    expect((await collect(mixed())).map(b => b.planes.length)).toEqual([1, 2]);
  });
});
