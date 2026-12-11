import { visibleRomanizedText } from "@/lib/lyrics-roman-visibility";
import { isOnlinePreviewQueueId, selectCurrentPositionMs } from "@/playback";
import i18next from "@/lib/i18n";
import { songDisplayTitle } from "@/lib/song-display";
import { songHasCdgMedia } from "@/lib/song-media";
import { useCatalogStore } from "@/stores/catalog-store";
import { useCdgStore } from "@/stores/cdg-store";
import { useLibraryStore } from "@/stores/library-store";
import { useLyricsStore } from "@/stores/lyrics-store";
import { usePlayerStore } from "@/stores/player-store";
import { useQueueStore } from "@/stores/queue-store";
import { useSettingsStore } from "@/stores/settings-store";
import { type SongInfo, usePhoneRemoteStore } from "./phone-remote-store";

/** Bump with the phone page when the snapshot shape changes. */
export const REMOTE_STATE_VERSION = 5;

export function songInfo(id: string): SongInfo {
  const song = useLibraryStore
    .getState()
    .songs.find((item) => item.hash === id);
  if (song) {
    return { title: songDisplayTitle(song), artist: song.artist ?? "" };
  }
  const catalog = useCatalogStore.getState();
  const preview = catalog.previewItems[id];
  if (preview) return { title: preview.title, artist: preview.artist };
  const video = catalog.videoItems[id];
  if (video) return { title: video.title, artist: "" };
  return usePhoneRemoteStore.getState().known[id] ?? { title: id, artist: "" };
}

function separated(id: string): boolean {
  return (
    useLibraryStore.getState().separationStatuses[id]?.state === "completed"
  );
}

function nowPlaying() {
  const { snapshot, positionMs, playingSinceMs } = usePlayerStore.getState();
  const songId = snapshot?.song_id ?? null;
  if (!snapshot || !songId) return null;
  const stems = snapshot.stem_volumes;
  const song = useLibraryStore
    .getState()
    .songs.find((item) => item.hash === songId);
  const backdrop =
    useSettingsStore.getState().coverArtBackdrop &&
    !useCdgStore.getState().hasCdg &&
    !songHasCdgMedia(song);
  return {
    songId,
    ...songInfo(songId),
    playing: snapshot.is_playing,
    positionMs: Math.round(
      selectCurrentPositionMs({ snapshot, positionMs, playingSinceMs }),
    ),
    durationMs: snapshot.duration_ms,
    tempo: snapshot.tempo_rate,
    volume: snapshot.volume,
    stems: snapshot.has_stems && !isOnlinePreviewQueueId(songId),
    vocals: stems.vocals,
    accompaniment: Math.max(stems.drums, stems.bass, stems.other),
    pitch: snapshot.pitch_semitones,
    backdrop,
  };
}

function lyrics(songId: string | null) {
  const state = useLyricsStore.getState();
  if (!songId || state.songId !== songId) return null;
  return {
    songId,
    offsetMs: state.offsetMs,
    lines: state.lines.map((line) => {
      const words = line.words;
      if (!words || words.length === 0) {
        return [line.time_ms, line.text] as const;
      }
      return [
        line.time_ms,
        line.text,
        words.map((word) =>
          word.roman
            ? ([word.time_ms, word.end_ms, word.text, word.roman] as const)
            : ([word.time_ms, word.end_ms, word.text] as const),
        ),
      ] as const;
    }),
    showRomanized: state.showRomanized,
    romanizing: state.isRomanizing,
    roman: state.showRomanized
      ? state.lines.map(
          (line, index) =>
            visibleRomanizedText(
              line.text,
              state.romanizedLines[index] || line.roman || undefined,
            ) ?? null,
        )
      : [],
    fontStep: useSettingsStore.getState().lyricsFontStep,
  };
}

function microphone() {
  const mic = usePhoneRemoteStore.getState().microphone;
  if (!mic) return null;
  return {
    enabled: mic.enabled,
    source: mic.source,
    gain: mic.gain,
    reverb: mic.reverb,
    maxGain: mic.max_gain,
    phoneConnected: mic.phone?.connected ?? false,
    deviceId: mic.device_id,
    devices: mic.devices.map(({ id, name }) => ({ id, name })),
    exclusive: mic.exclusive,
    exclusiveSupported: mic.exclusive_supported,
    popFilter: mic.pop_filter,
  };
}

/** Everything a phone shows. Lyrics travel with it; a LAN carries them easily. */
export function buildRemoteState() {
  const now = nowPlaying();
  const remote = usePhoneRemoteStore.getState();
  return {
    version: REMOTE_STATE_VERSION,
    language: i18next.language,
    now,
    lyrics: lyrics(now?.songId ?? null),
    queue: useQueueStore.getState().queue.map((id) => ({
      id,
      ...songInfo(id),
      separated: separated(id),
    })),
    requests: remote.requests.map(
      ({ key, title, artist, status, percent, cover }) => ({
        key,
        title,
        artist,
        status,
        percent,
        cover: cover ?? null,
      }),
    ),
    separateAfterDownload: remote.separateAfterDownload,
    microphone: microphone(),
  };
}
