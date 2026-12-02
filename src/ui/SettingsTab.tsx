import { Button } from "@blueprintjs/core";
import React from "react";
import { LANGUAGE_SETTINGS } from "../core/i18n";
import type { SettingsStore } from "../core/settings-store";
import type { Settings } from "../settings";
import type { Strings } from "../strings";
import { ErrorBoundary } from "./error-boundary";
import { SettingsPanel } from "./settings-panel";

export function SettingsTab({ store, t, changePassphrase }: { store: SettingsStore<Settings>; t: () => Strings; changePassphrase: () => void }) {
  return (
    <ErrorBoundary name="Cipher Blocks settings">
      <SettingsPanel
        store={store}
        prefix="cph"
        intro={t().settingsIntro}
        fields={() => {
          const s = t();
          return [
            { kind: "number", name: "autoLockMinutes", label: s.autoLock, min: 1, max: 240 },
            { kind: "switch", name: "lockWhenHidden", label: s.lockHidden },
            { kind: "text", name: "hint", label: s.hintSetting, description: s.hint },
            { kind: "switch", name: "skipExistingWarning", label: s.warnSetting },
            { kind: "custom", label: s.changePassphrase, render: () => <Button small icon="key" text={s.changePassphrase} onClick={changePassphrase} /> },
            { kind: "select", name: "language", label: s.language, options: LANGUAGE_SETTINGS.map((v) => ({ value: v, label: v === "auto" ? s.langAuto : v === "en" ? "English" : "简体中文" })) },
          ];
        }}
      />
    </ErrorBoundary>
  );
}
