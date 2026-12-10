import type { InvokeCommand, PhoneRemoteBackend } from "@/lib/backend/types";
import type { PhoneRemoteState } from "@/types/ipc";

export function createPhoneRemoteCommands(
  invoke: InvokeCommand,
): PhoneRemoteBackend {
  return {
    getState: () => invoke<PhoneRemoteState>("get_phone_remote_state"),
    setEnabled: (enabled) =>
      invoke<PhoneRemoteState>("set_phone_remote_enabled", { enabled }),
    renewLink: () => invoke<PhoneRemoteState>("renew_phone_link"),
    publishState: (state) =>
      invoke<void>("publish_phone_remote_state", { state }),
    reply: (client, id, ok, result) =>
      invoke<void>("reply_phone_remote", { client, id, ok, result }),
  };
}
