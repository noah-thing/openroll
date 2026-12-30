import { useEffect, useMemo, useState } from "react";
import type { Editor } from "../state/editor";
import { MediaCache } from "../state/media-cache";
import { derived } from "../state/derived-media";
import { checkMissing } from "../state/relink";
import { useSettings } from "../state/settings";
import { useAutoAnalysis } from "../state/auto-analyze";
import { useCaptionOffer } from "../state/caption-offer";
import { closeCaptions } from "../state/captions";
import { useAiBackground } from "../state/ai";
import { useShortcuts } from "../state/shortcuts";
import { startTemplateDrops } from "../state/templates";
import { Inspector } from "./Inspector";
import { Library } from "./Library";
import { Timeline } from "./timeline/Timeline";
import { Toasts } from "./Toasts";
import { TopBar } from "./TopBar";
import { Viewer } from "./Viewer";
import { ExportDialog } from "./ExportDialog";
import { ShortcutSheet } from "./ShortcutSheet";
import { CommandBar } from "./CommandBar";
import { HistoryPanel } from "./HistoryPanel";
import { VersionsDialog } from "./VersionsDialog";
import { agentContext } from "../agent/host";

export function EditorView({ editor, onClose }: { editor: Editor; onClose(): void }) {
  const cache = useMemo(() => new MediaCache(m => derived.decodeUrl(m)), []);
  const [exporting, setExporting] = useState(false);
  const proxyMode = useSettings().proxyMode;
  useEffect(() => {
    agentContext.cache = cache;
    return () => {
      if (agentContext.cache === cache) agentContext.cache = null;
      cache.dispose();
    };
  }, [cache]);
  useEffect(() => {
    const stop = derived.subscribe(() => cache.refresh());
    return () => void stop();
  }, [cache]);
  // On open: find missing files, pick up copies made earlier, and start any a reopened project still needs.
  useEffect(() => {
    derived.start();
    void checkMissing(editor).then(() => derived.restore(Object.values(editor.project.media)));
  }, [editor, proxyMode]);
  useEffect(() => startTemplateDrops(editor), [editor]);
  useEffect(() => () => closeCaptions(editor), [editor]);
  useAutoAnalysis(editor, cache);
  useCaptionOffer(editor);
  useAiBackground(editor);
  useShortcuts(editor, { onExport: () => setExporting(true), onHome: onClose });

  return (
    <div className="editor">
      <TopBar editor={editor} onHome={onClose} onExport={() => setExporting(true)} />
      <Library editor={editor} cache={cache} />
      <Viewer editor={editor} />
      <Inspector editor={editor} />
      <Timeline editor={editor} cache={cache} />
      <Toasts editor={editor} />
      <ShortcutSheet />
      <CommandBar editor={editor} hooks={{ onExport: () => setExporting(true) }} />
      <HistoryPanel editor={editor} />
      <VersionsDialog editor={editor} />
      {exporting && <ExportDialog editor={editor} onClose={() => setExporting(false)} />}
    </div>
  );
}
