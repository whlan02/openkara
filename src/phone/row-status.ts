import type { PhoneRequest, PhoneTrack } from "@/types/phone-remote";
import { useConnection } from "./connection";

export interface RowStatus {
  request: PhoneRequest | undefined;
  queued: boolean;
}

/** Whether tapping the row would put the song in the queue. */
export function canRequest(track: PhoneTrack, status: RowStatus): boolean {
  return (
    track.available &&
    !status.queued &&
    (!status.request || status.request.status === "failed")
  );
}

/** Request and queue state for each row, from the latest snapshot. */
export function useRowStatus(): (track: PhoneTrack) => RowStatus {
  const requests = useConnection((s) => s.state?.requests);
  const queue = useConnection((s) => s.state?.queue);
  const byKey = new Map((requests ?? []).map((item) => [item.key, item]));
  const queued = new Set((queue ?? []).map((item) => item.id));
  return (track) => ({
    request:
      byKey.get(track.key) ??
      (track.librarySongId ? byKey.get(track.librarySongId) : undefined),
    queued:
      queued.has(track.key) ||
      (!!track.librarySongId && queued.has(track.librarySongId)),
  });
}
