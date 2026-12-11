/**
 * What OpenKara and a phone browser exchange over the Phone Remote socket
 * (ADR 0054). Both the desktop bridge and the phone page import these.
 */

export interface PhoneSource {
  id: string;
  name: string;
  /** The account allows searching now. */
  search: boolean;
  liked: boolean;
  playlists: boolean;
  /** Songs from this source can be downloaded now. */
  canImport: boolean;
}

export interface PhoneTrack {
  /** Same key the request list uses for this song. */
  key: string;
  sourceId: string;
  remoteId: string;
  title: string;
  artist: string;
  album: string | null;
  durationMs: number | null;
  /** Artwork key, served at `/art/<key>`. */
  cover: string | null;
  librarySongId: string | null;
  /** Can be put in the queue (already in the library, or downloadable). */
  available: boolean;
}

export interface PhoneTrackPage {
  tracks: PhoneTrack[];
  cursor: string | null;
}

export interface PhonePlaylist {
  id: string;
  name: string;
  count: number | null;
  cover: string | null;
}

export interface PhonePlaylistPage {
  items: PhonePlaylist[];
  cursor: string | null;
}

export interface PhonePlaylistDetail extends PhoneTrackPage {
  name: string;
  cover: string | null;
  creator: string | null;
  count: number | null;
}

export interface PhoneLibrarySong {
  id: string;
  title: string;
  artist: string;
  separated: boolean;
  /** Artwork key, served at `/art/<key>`. */
  cover: string | null;
}

export interface PhoneSong {
  id: string;
  title: string;
  artist: string;
}

export interface PhoneNowPlaying {
  songId: string;
  title: string;
  artist: string;
  playing: boolean;
  positionMs: number;
  durationMs: number;
  tempo: number;
  volume: number;
  stems: boolean;
  vocals: number;
  accompaniment: number;
  pitch: number;
  /** Cover-art ambience behind lyrics; off when settings hide it or the song is CDG. */
  backdrop: boolean;
}

export interface PhoneQueueSong extends PhoneSong {
  separated: boolean;
}

export type PhoneRequestStatus =
  | "waiting"
  | "downloading"
  | "waitingSeparation"
  | "separating"
  | "failed";

export interface PhoneRequest {
  key: string;
  title: string;
  artist: string;
  status: PhoneRequestStatus;
  percent: number | null;
  /** Artwork key, served at `/art/<key>`. */
  cover: string | null;
}

export interface PhoneMicrophone {
  enabled: boolean;
  source: "device" | "phone";
  gain: number;
  reverb: number;
  maxGain: number;
  phoneConnected: boolean;
  /** The computer input device in use, null for the system default. */
  deviceId: string | null;
  devices: { id: string; name: string }[];
  exclusive: boolean;
  exclusiveSupported: boolean;
  popFilter: boolean;
}

export interface PhoneRemoteState {
  version: number;
  /** The computer app's language; the phone page follows it. */
  language: string;
  now: PhoneNowPlaying | null;
  lyrics: {
    songId: string;
    offsetMs: number;
    /** `[time_ms, text]` or `[time_ms, text, words]`; omit/null words if untimed. */
    lines: (
      | readonly [number, string]
      | readonly [
          number,
          string,
          readonly (readonly [number, number, string, string?])[] | null,
        ]
    )[];
    showRomanized: boolean;
    romanizing: boolean;
    /** One entry per line while romanization is shown, else empty. */
    roman: (string | null)[];
    /** Desktop lyrics size, -2 to 2. */
    fontStep: number;
  } | null;
  queue: PhoneQueueSong[];
  requests: PhoneRequest[];
  separateAfterDownload: boolean;
  microphone: PhoneMicrophone | null;
}
