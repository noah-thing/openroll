import { useEffect, useRef } from "react";
import type { Editor } from "./editor";
import { COMMANDS, commandById, matches, parseKeys, type Hooks } from "./commands";
import { zoomEvents } from "./events";
import { copySelection, cutSelection, pasteAtPlayhead } from "./timeline-actions";
import { stopTransport } from "./transport";

export { zoomEvents };

export interface ShortcutHooks extends Hooks {
  onHome(): void;
}

function typing(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  if (el.tagName === "INPUT") return !/^(checkbox|radio|color|file)$/.test((el as HTMLInputElement).type);
  return el.isContentEditable || /^(TEXTAREA|SELECT)$/.test(el.tagName);
}

/** Whether the focus is somewhere with its own undo and select all. A slider or a menu also takes keys, but holds no text. */
function inText(el: Element | null): boolean {
  return typing(el) && el!.tagName !== "SELECT" && (el as HTMLInputElement).type !== "range";
}

/** Commands worth repeating while the key is held. Play would flicker, and duplicate would pile up clips. */
const REPEATS = new Set(["frame-back", "frame-forward", "second-back", "second-forward", "prev-edit", "next-edit", "undo", "redo", "zoom-in", "zoom-out"]);

/** Close the topmost dialog by pressing its own close button, so it runs its normal cleanup. */
function closeDialog(): boolean {
  const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"]');
  const top = dialogs[dialogs.length - 1];
  if (!top) return false;
  const close = top.querySelector<HTMLElement>('[aria-label="Close"], [data-close]');
  if (!close) return false;
  close.click();
  return true;
}

/** On a Mac the menu takes these keys before a text field can, so the menu command has to act on the text. */
const TEXT_COMMANDS: Record<string, string> = { undo: "undo", redo: "redo", "select-all": "selectAll" };

const bindings = COMMANDS.flatMap(c => c.keys.map(k => ({ parsed: parseKeys(k), command: c })));

export function useShortcuts(editor: Editor, hooks: ShortcutHooks): void {
  const hooksRef = useRef(hooks);
  hooksRef.current = hooks;
  useEffect(() => {
    const mac = window.openroll.platform === "darwin";
    const live = () => hooksRef.current;

    const run = (id: string): boolean => {
      if (id === "flush-and-close") {
        void editor.finish().then(() => {
          if (editor.saveState === "saved") window.openroll.setDirty(false);
          else if (editor.saveState === "error") window.openroll.saveFailed();
        });
        return true;
      }
      const c = commandById(id);
      if (!c?.run) return false;
      // Stepping or looping stops on any command that takes over the playhead.
      if (/^(split|delete|undo|redo|start|end)$/.test(c.id)) stopTransport(editor);
      c.run(editor, live());
      return true;
    };

    let keyHandledAt = 0;
    const onKey = (e: KeyboardEvent) => {
      // A focused control that used the key, such as a point on a speed curve, has dealt with it.
      if (e.isComposing || e.defaultPrevented) return;
      if (e.key === "Escape" && !typing(e.target) && closeDialog()) {
        e.preventDefault();
        return;
      }
      if (typing(e.target)) return;
      // Dialogs and menus own the keyboard while they are open.
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      const hit = bindings.find(b => matches(b.parsed, e, mac));
      if (hit && e.repeat && !REPEATS.has(hit.command.id)) return e.preventDefault();
      if (hit && run(hit.command.id)) {
        e.preventDefault();
        if (/^(copy|cut|paste)$/.test(hit.command.id)) keyHandledAt = performance.now();
      }
    };

    // Copy, cut and paste also arrive from the Edit menu; the menu item then fires the page event.
    const onClipboard = (e: ClipboardEvent) => {
      if (typing(e.target) || document.querySelector('[role="dialog"], [role="menu"]')) return;
      if (performance.now() - keyHandledAt < 200) return e.preventDefault();
      e.preventDefault();
      if (e.type === "copy") copySelection(editor);
      else if (e.type === "cut") cutSelection(editor);
      else pasteAtPlayhead(editor);
    };

    window.addEventListener("keydown", onKey);
    window.addEventListener("copy", onClipboard);
    window.addEventListener("cut", onClipboard);
    window.addEventListener("paste", onClipboard);
    const offMenu = window.openroll.onMenu(cmd => {
      if (cmd === "settings" || cmd === "report" || cmd === "about") return;
      if (cmd === "new" || cmd === "open") {
        live().onHome();
        return;
      }
      if (cmd in TEXT_COMMANDS && inText(document.activeElement)) return void document.execCommand(TEXT_COMMANDS[cmd]);
      // Other menu items arrive even while typing; route them anyway, the user clicked the menu.
      run(cmd);
    });
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("copy", onClipboard);
      window.removeEventListener("cut", onClipboard);
      window.removeEventListener("paste", onClipboard);
      offMenu();
    };
  }, [editor]);
}
