import { expect, it } from "bun:test";
import { extractDevices } from "./track-studio-devices";

it("names a plugin's maker and format as the Plugins page does, never an id", () => {
  const { thirdParty } = extractDevices({
    tracks: [{ name: "Bass", type: "midi", devices: ["Serum", "Gate One"] }],
    plugins: {
      Serum: { manufacturer: "Xfer Records", host: "vst3" },
      "Gate One": { manufacturer: "1483109208", host: "au" },
    },
  } as unknown as Parameters<typeof extractDevices>[0]);
  expect(
    Object.fromEntries(thirdParty.map(({ name, meta }) => [name, meta]))
  ).toEqual({ Serum: "Xfer Records · VST3", "Gate One": "AU" });
});
