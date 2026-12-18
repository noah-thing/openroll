import { describe, expect, it } from "vitest";
import { COMMANDS, matches, parseKeys } from "../../src/renderer/state/commands";

type Stroke = { key: string; code: string; mod?: boolean; shift?: boolean; alt?: boolean; altGr?: boolean };

function commandsFor({ key, code, mod, shift, alt, altGr }: Stroke, mac = false): string[] {
  const e = {
    key,
    code,
    shiftKey: !!shift,
    altKey: !!alt || !!altGr,
    ctrlKey: (!mac && !!mod) || !!altGr,
    metaKey: mac && !!mod,
    getModifierState: (name: string) => name === "AltGraph" && !!altGr,
  } as unknown as KeyboardEvent;
  return COMMANDS.filter(c => c.keys.some(k => matches(parseKeys(k), e, mac))).map(c => c.id);
}

describe("shortcuts on other keyboard layouts", () => {
  it("does not take Swedish and German letters for the brackets that sit there on a US keyboard", () => {
    expect(commandsFor({ key: "å", code: "BracketLeft" })).toEqual([]);
    expect(commandsFor({ key: "Dead", code: "BracketRight" })).toEqual([]);
    expect(commandsFor({ key: "ü", code: "BracketLeft" })).toEqual([]);
  });

  it("zooms with the keys that type plus and minus", () => {
    expect(commandsFor({ key: "+", code: "Minus", mod: true })).toEqual(["zoom-in"]);
    expect(commandsFor({ key: "-", code: "Slash", mod: true })).toEqual(["zoom-out"]);
    expect(commandsFor({ key: "+", code: "BracketRight", mod: true })).toEqual(["zoom-in"]);
    expect(commandsFor({ key: "+", code: "NumpadAdd", mod: true })).toEqual(["zoom-in"]);
  });

  it("finds the slash behind shift", () => {
    expect(commandsFor({ key: "/", code: "Digit7", mod: true, shift: true })).toEqual(["shortcuts"]);
  });

  it("takes brackets typed with AltGr or Option", () => {
    expect(commandsFor({ key: "[", code: "Digit8", altGr: true })).toEqual(["select-backward"]);
    expect(commandsFor({ key: "]", code: "Digit9", alt: true }, true)).toEqual(["select-forward"]);
  });

  it("keeps a US keyboard as it was", () => {
    expect(commandsFor({ key: "[", code: "BracketLeft" })).toEqual(["select-backward"]);
    expect(commandsFor({ key: "=", code: "Equal", mod: true })).toEqual(["zoom-in"]);
    expect(commandsFor({ key: "+", code: "Equal", mod: true, shift: true })).toEqual(["zoom-in"]);
    expect(commandsFor({ key: "-", code: "Minus", mod: true })).toEqual(["zoom-out"]);
    expect(commandsFor({ key: "/", code: "Slash", mod: true })).toEqual(["shortcuts"]);
    expect(commandsFor({ key: "?", code: "Slash", shift: true })).toEqual(["play-around"]);
    expect(commandsFor({ key: "®", code: "KeyR", alt: true }, true)).toEqual(["reverse"]);
    expect(commandsFor({ key: " ", code: "Space" })).toEqual(["play"]);
  });

  it("follows the physical key on other scripts", () => {
    expect(commandsFor({ key: "ы", code: "KeyS" })).toEqual(["split"]);
    expect(commandsFor({ key: "х", code: "BracketLeft" })).toEqual(["select-backward"]);
  });
});
