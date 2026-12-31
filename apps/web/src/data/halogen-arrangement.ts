import type {
  Arrangement,
  ArrangementTrack,
} from "@workspace/session-diff/arrangement";

import { HALOGEN_TRACKS } from "@/data/halogen-saves";

const BEATS_PER_BAR = 4;

/** Where each section starts, in bars. */
const SECTIONS: [bar: number, name: string][] = [
  [1, "Intro"],
  [17, "Verse"],
  [33, "Lift"],
  [41, "Drop"],
  [57, "Break"],
  [73, "Verse 2"],
  [89, "Lift"],
  [97, "Drop 2"],
  [113, "Outro"],
];

const LAST_BAR = 132;

/** Each track's clips as the bars they cover, both ends included. */
const CLIPS: Record<string, string> = {
  Kick: "9-16 17-32 41-56 73-88 97-112 113-124",
  "Kick Sub": "41-56 97-112",
  Snare: "17-32 41-56 73-88 97-112",
  Clap: "41-56 97-112",
  "Closed Hat": "17-32 41-56 73-88 97-124",
  "Open Hat": "41-56 97-112",
  Ride: "49-56 97-112",
  Perc: "9-16 17-24 25-32 41-48 49-56 73-88 97-104 105-112",
  Shaker: "25-32 41-56 97-112",
  "Tom Fill": "39-40 95-96 112-112",
  Sub: "17-32 41-48 49-56 73-88 97-104 105-112",
  "Sub Layer": "41-56 97-112",
  Reese: "41-48 49-56 97-104 105-112",
  "Reese Top": "41-56 97-112",
  "Pluck Bass": "17-24 25-32 73-80 81-88",
  "808": "57-64 65-72",
  "Bass FX": "40-41 96-97",
  Slide: "47-48 55-56 111-112",
  "Bass Resample": "49-56 105-112",
  Pad: "1-8 9-16 33-40 57-64 65-72 89-96 113-120 121-132",
  Arp: "1-16 17-32 41-56 57-72 73-88 97-112 113-128",
  Lead: "41-48 49-56 97-104 105-112",
  "Riser 1": "33-40 89-96",
  Stab: "45-48 53-56 101-104 109-112",
  "Lead Vox": "17-32 73-88",
  "Lead Dbl L": "25-32 81-88",
  "Lead Dbl R": "25-32 81-88",
  "Harmony Hi": "81-88",
  "Harmony Lo": "81-88",
  "Ad-libs": "61-68 105-112",
  "Vox Chops": "5-16 41-56 61-72 117-128",
  "Vox FX": "32-33 112-116",
  Breath: "16-17",
};

const clipsOf = (name: string): ArrangementTrack["clips"] =>
  (CLIPS[name]?.split(" ") ?? []).map((bars) => {
    const [first, last] = bars.split("-").map(Number) as [number, number];
    return {
      start: (first - 1) * BEATS_PER_BAR,
      end: last * BEATS_PER_BAR,
    };
  });

/** The Arrangement of Halogen's newest save, as dit reads one for the map on a
 * set's page. The tracks, their colours, the tempo and the number of clips of
 * each kind (44 audio, 61 MIDI) are that save's own; where the clips sit is
 * invented here, like the tracks. */
export const HALOGEN_ARRANGEMENT: Arrangement = {
  lengthBeats: LAST_BAR * BEATS_PER_BAR,
  beatsPerBar: BEATS_PER_BAR,
  timeSignature: "4/4",
  tempo: "128",
  tempoChanges: false,
  locators: SECTIONS.map(([bar, name]) => ({
    beat: (bar - 1) * BEATS_PER_BAR,
    name,
  })),
  tracks: HALOGEN_TRACKS.map(({ id, name, kind, color, groupId }) => ({
    id,
    name,
    kind,
    color,
    groupId,
    clips: clipsOf(name),
  })),
  truncated: false,
};
