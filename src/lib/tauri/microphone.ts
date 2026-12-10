import type { InvokeCommand, MicrophoneBackend } from "@/lib/backend/types";
import type { MicrophoneState } from "@/types/ipc";

export function createMicrophoneCommands(
  invoke: InvokeCommand,
): MicrophoneBackend {
  return {
    getState: () => invoke<MicrophoneState>("get_microphone_state"),
    setEnabled: (enabled) =>
      invoke<MicrophoneState>("set_microphone_enabled", { enabled }),
    setDevice: (deviceId) =>
      invoke<MicrophoneState>("set_microphone_device", { deviceId }),
    setLevels: (gain, reverb) =>
      invoke<MicrophoneState>("set_microphone_levels", { gain, reverb }),
    setSource: (source) =>
      invoke<MicrophoneState>("set_microphone_source", { source }),
    setPopFilter: (enabled) =>
      invoke<MicrophoneState>("set_microphone_pop_filter", { enabled }),
    setExclusive: (exclusive) =>
      invoke<MicrophoneState>("set_microphone_exclusive", { exclusive }),
    renewPhoneLink: () =>
      invoke<MicrophoneState>("renew_phone_microphone_link"),
  };
}
