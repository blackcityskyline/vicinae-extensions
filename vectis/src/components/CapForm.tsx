import { Action, ActionPanel, Form, Icon } from "@vicinae/api";
import { useState } from "react";

import { setFreqCap } from "~/api/vectis";
import { reportResult } from "~/components/feedback";
import { MAX_U32, POWER_PROFILES } from "~/utils/vectis";
import type { FreqCaps, PowerProfileValue } from "~/utils/vectis";

type Props = {
  onSaved?: () => void;
  activeProfile?: PowerProfileValue | null;
  caps?: FreqCaps | null;
};

/**
 * A per-profile CPU frequency ceiling.
 *
 * The cap is stored in vectis' text config and re-applied whenever the profile
 * is selected, so it survives a reboot. 0 means "no cap" (full turbo).
 */
export default function CapForm({ onSaved, activeProfile, caps }: Props) {
  const [profile, setProfile] = useState<PowerProfileValue>(activeProfile ?? "balanced");
  const [mhz, setMhz] = useState("");
  const [error, setError] = useState<string | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(false);

  async function submit() {
    const trimmed = mhz.trim();
    if (trimmed.length === 0) {
      setError("Enter a cap in MHz, or 0 for no cap.");
      return;
    }
    const value = Number(trimmed);
    if (!Number.isInteger(value) || value < 0) {
      setError("Whole MHz, not a decimal.");
      return;
    }
    if (value > MAX_U32) {
      setError("Too large; the daemon takes a 32-bit value.");
      return;
    }

    setError(undefined);
    setIsLoading(true);
    try {
      const result = await setFreqCap(profile, value);
      const label = value === 0 ? "no cap" : `${value} MHz`;
      if (await reportResult(result, `Cap for ${profile} set to ${label}`)) onSaved?.();
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <Form
      isLoading={isLoading}
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title="Set Cap"
            shortcut={{ modifiers: ["ctrl"], key: "a" }}
            icon={Icon.Check}
            onSubmit={submit}
          />
        </ActionPanel>
      }
    >
      {error ? <Form.Description text={error} /> : null}

      <Form.Dropdown
        id="profile"
        title="Profile"
        value={profile}
        onChange={(value) => setProfile(value as PowerProfileValue)}
      >
        {POWER_PROFILES.map((p) => (
          <Form.Dropdown.Item key={p.value} value={p.value} title={p.title} />
        ))}
      </Form.Dropdown>
      <Form.TextField
        id="mhz"
        title="Frequency Cap (MHz)"
        placeholder="1500"
        info="0 = no cap (full turbo). Above the base clock is clamped by the hardware."
        value={mhz}
        onChange={setMhz}
      />

      {caps ? (
        <Form.Description
          title="Current caps"
          text={
            `powersave ${caps.powersave === 0 ? "no cap" : caps.powersave + " MHz"}  ·  ` +
            `balanced ${caps.balanced === 0 ? "no cap" : caps.balanced + " MHz"}  ·  ` +
            `performance ${caps.performance === 0 ? "no cap" : caps.performance + " MHz"}`
          }
        />
      ) : null}

      <Form.Description
        title="Frequency cap"
        text="Stored in /etc/vectis/config.toml and re-applied every time the profile is selected (including via the PPD D-Bus API). Edit the file directly to change caps by hand."
      />
    </Form>
  );
}