import { useCallback, useRef } from "react";

import { call } from "../bridge";
import type { SettingChange, SettingValues, WritableSettingKey } from "../ipc";
import { useCommand } from "../use-command";

/**
 * Sends one setting to the app and keeps the line for why it was refused. The control shows what the app says the
 * setting is, so a refused change leaves the control where it was. Ignores duplicate in-flight submissions of the
 * same value (such as Enter followed immediately by blur on a text input).
 */
export function useSetting<K extends WritableSettingKey>(
  key: K
): {
  set: (value: SettingValues[K]) => Promise<boolean>;
  error: string | null;
} {
  const { run, error } = useCommand();
  const inFlightRef = useRef<{ active: boolean; value: unknown }>({
    active: false,
    value: undefined,
  });

  const set = useCallback(
    async (value: SettingValues[K]): Promise<boolean> => {
      if (
        inFlightRef.current.active &&
        Object.is(inFlightRef.current.value, value)
      ) {
        return false;
      }
      inFlightRef.current = { active: true, value };
      try {
        return await run(() =>
          call("set_setting", { key, value } as SettingChange)
        );
      } finally {
        if (Object.is(inFlightRef.current.value, value)) {
          inFlightRef.current = { active: false, value: undefined };
        }
      }
    },
    [run, key]
  );

  return { set, error };
}
