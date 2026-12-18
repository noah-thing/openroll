import { AgentConnect } from "./AgentSettings";
import { useEffect, useState } from "react";
import type { CacheInfo, UpdateState } from "../../shared/api";
import type { PreviewQuality } from "../../shared/settings";
import { agentContext } from "../agent/host";
import { bytes } from "../lib/format";
import { derived } from "../state/derived-media";
import { shortcutEvents } from "../state/commands";
import { updateSettings, useSettings } from "../state/settings";
import { openDialog } from "../state/smart-events";
import type { ProxyMode } from "../../engine/proxy-policy";
import { Segmented } from "./kit/Field";
import { Icon } from "./kit/Icon";

const QUALITIES: { value: PreviewQuality; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "full", label: "Full" },
  { value: "half", label: "Half" },
  { value: "quarter", label: "Quarter" },
];

const PROXIES: { value: ProxyMode; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "auto", label: "Auto" },
  { value: "always", label: "Always" },
];

export function SettingsDialog({ onClose }: { onClose(): void }) {
  const s = useSettings();
  const [cache, setCache] = useState<CacheInfo | null>(null);
  const [projectsDir, setProjectsDir] = useState("");
  const [clearing, setClearing] = useState(false);

  useEffect(() => {
    void window.openroll.cacheInfo().then(setCache);
  }, []);
  useEffect(() => {
    void window.openroll.projects.dir().then(setProjectsDir);
  }, [s.projectsDir]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function clear() {
    setClearing(true);
    await window.openroll.clearCache();
    derived.reset();
    const open = agentContext.editor;
    if (open) {
      open.player?.setProject(open.project, open.urls());
      void derived.restore(Object.values(open.project.media));
    }
    setCache(await window.openroll.cacheInfo());
    setClearing(false);
  }

  async function pickFolder() {
    const dir = await window.openroll.settings.pickProjectsDir();
    if (dir) updateSettings({ projectsDir: dir });
  }

  return (
    <div className="modal-back" onPointerDown={e => e.target === e.currentTarget && onClose()}>
      <div className="modal modal-wide" role="dialog" aria-label="Settings">
        <header className="modal-head">
          <h2>Settings</h2>
          <button className="iconbtn" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </header>
        <div className="modal-body settings">
          <section>
            <h3>Playback</h3>
            <div className="set-row">
              <div>
                <b>Preview quality</b>
                <small>Lower quality plays smoother on slower computers. Exports are never affected.</small>
              </div>
              <Segmented<PreviewQuality> options={QUALITIES} value={s.previewQuality} onChange={previewQuality => updateSettings({ previewQuality })} />
            </div>
            <div className="set-row">
              <div>
                <b>Proxies</b>
                <small>Small stand ins for heavy video, made in the background while you edit. Auto only does it for long GOP footage above 1080p and anything that plays choppily. Exports always use the originals.</small>
              </div>
              <Segmented<ProxyMode> options={PROXIES} value={s.proxyMode} onChange={proxyMode => updateSettings({ proxyMode })} />
            </div>
            <div className="set-row">
              <div>
                <b>Hardware decoding</b>
                <small>Uses the graphics card to read video. Turn it off if clips show glitches or the preview stops.</small>
              </div>
              <Switch label="Hardware decoding" value={s.hardwareDecoding} onChange={hardwareDecoding => updateSettings({ hardwareDecoding })} />
            </div>
          </section>

          <section>
            <h3>Storage</h3>
            <div className="set-row">
              <div>
                <b>Projects folder</b>
                <small className="set-path">{projectsDir}</small>
                <small>Projects already saved stay where they are.</small>
              </div>
              <div className="set-actions">
                <button className="textbtn" onClick={pickFolder}>
                  Change…
                </button>
                {s.projectsDir && (
                  <button className="textbtn" onClick={() => updateSettings({ projectsDir: null })}>
                    Use default
                  </button>
                )}
              </div>
            </div>
            <div className="set-row">
              <div>
                <b>Cache</b>
                <small className="set-path">{cache?.dir ?? ""}</small>
                <small>{cache ? `${bytes(cache.bytes)} used. Rebuilt when needed.` : "Measuring…"}</small>
              </div>
              <div className="set-actions">
                {cache && (
                  <button className="textbtn" onClick={() => void window.openroll.revealInFolder(cache.dir)}>
                    Show
                  </button>
                )}
                <button className="textbtn" disabled={clearing || !cache?.bytes} onClick={clear}>
                  Clear cache
                </button>
              </div>
            </div>
          </section>

          <section>
            <h3>AI tools</h3>
            <div className="set-row">
              <div>
                <b>Let AI tools edit with you</b>
                <small>Claude Code, Codex, Cursor and others on this computer can edit the open project. You see every change and can undo it. Nothing listens on the network.</small>
              </div>
              <Switch label="Let AI tools edit with you" value={s.aiControl} onChange={aiControl => updateSettings({ aiControl })} />
            </div>
            {s.aiControl && <AgentConnect />}
          </section>
          <section>
            <h3>General</h3>
            <div className="set-row">
              <div>
                <b>Messages from the OpenRoll team</b>
                <small>News and tips in the bell. The app reads one public file a few times a day and sends nothing about you.</small>
              </div>
              <Switch label="Messages from the OpenRoll team" value={s.news} onChange={news => updateSettings({ news })} />
            </div>
            <div className="set-row">
              <div>
                <b>Offer captions for speech</b>
                <small>After you bring in a clip with talking, a small message asks if you want captions. Each file is only asked about once.</small>
              </div>
              <Switch label="Offer captions for speech" value={s.offerCaptions} onChange={offerCaptions => updateSettings({ offerCaptions })} />
            </div>
            <div className="set-row">
              <div>
                <b>Community templates</b>
                <small>The Templates panel can list templates shared on GitHub. It reads one public file and sends nothing about you.</small>
              </div>
              <Switch label="Community templates" value={s.communityTemplates} onChange={communityTemplates => updateSettings({ communityTemplates })} />
            </div>
            <div className="set-row">
              <div>
                <b>Reduce motion</b>
                <small>Turns off interface animations.</small>
              </div>
              <Switch label="Reduce motion" value={s.reduceMotion} onChange={reduceMotion => updateSettings({ reduceMotion })} />
            </div>
          </section>

          <section>
            <h3>Updates and help</h3>
            <VersionRow />
            <div className="set-row">
              <div>
                <b>Install updates automatically</b>
                <small>New versions download in the background and install when you quit. When off, you get a message and choose when to install.</small>
              </div>
              <Switch label="Install updates automatically" value={s.autoUpdate} onChange={autoUpdate => updateSettings({ autoUpdate })} />
            </div>
            <div className="set-row">
              <div>
                <b>Something not working?</b>
                <small>Write down what happened and send it on GitHub. You see everything in the report first.</small>
              </div>
              <div className="set-actions">
                <button className="textbtn" onClick={() => openDialog("report")}>
                  Report a problem
                </button>
              </div>
            </div>
            {agentContext.editor && (
              <div className="set-row">
                <div>
                  <b>Keyboard shortcuts</b>
                  <small>Every key and mouse gesture in the editor.</small>
                </div>
                <div className="set-actions">
                  <button
                    className="textbtn"
                    onClick={() => {
                      onClose();
                      shortcutEvents.dispatchEvent(new Event("open"));
                    }}
                  >
                    Show
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function updateLine(u: UpdateState): string {
  switch (u.status) {
    case "checking": return "Checking for updates…";
    case "current": return "You have the latest version.";
    case "unreachable": return "Could not check for updates. Try again later.";
    case "downloading": return `Downloading ${u.version}, ${Math.round((u.progress ?? 0) * 100)}%`;
    case "ready": return `${u.version} is downloaded. Restart to finish.`;
    case "available":
    case "manual": return `${u.version} is available.`;
    default: return "Free and open source.";
  }
}

function VersionRow() {
  const [update, setUpdate] = useState<UpdateState>({ status: "idle" });
  useEffect(() => {
    void window.openroll.updates.state().then(setUpdate);
    return window.openroll.updates.onState(setUpdate);
  }, []);
  return (
    <div className="set-row">
      <div>
        <b>OpenRoll {window.openroll.versions.app}</b>
        <small role="status">{updateLine(update)}</small>
      </div>
      <div className="set-actions">
        {update.status === "ready" ? (
          <button className="export" onClick={() => void window.openroll.updates.installNow()}>
            Restart
          </button>
        ) : (
          <button className="textbtn" disabled={update.status === "checking" || update.status === "downloading"} onClick={() => void window.openroll.updates.check()}>
            Check for updates
          </button>
        )}
        <button className="textbtn" onClick={() => openDialog("about")}>
          About
        </button>
      </div>
    </div>
  );
}

function Switch({ label, value, onChange }: { label: string; value: boolean; onChange(v: boolean): void }) {
  return <button role="switch" aria-label={label} aria-checked={value} className={"switch" + (value ? " on" : "")} onClick={() => onChange(!value)} />;
}
