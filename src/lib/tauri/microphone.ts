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
  };
}
