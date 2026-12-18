import { keyLabel } from "../state/commands";
import { openDialog } from "../state/smart-events";
import { Icon } from "./kit/Icon";

/** Windows and Linux have no visible menu bar, so this is the only way in by mouse there. */
export function SettingsButton() {
  const key = keyLabel("mod+,", window.openroll.platform === "darwin");
  return (
    <button className="iconbtn no-drag" aria-label="Settings" title={`Settings (${key})`} onClick={() => openDialog("settings")}>
      <Icon name="gear" />
    </button>
  );
}
