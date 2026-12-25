import { describe, expect, it } from "bun:test";
import { linkReach } from "./link-reach";

describe("linkReach", () => {
  it.each([
    "http://localhost:3000",
    "https://localhost",
    "http://127.0.0.1:3000",
    "http://[::1]:3000",
  ])("keeps %s to this computer", (origin) => {
    expect(linkReach(origin)).toBe("computer");
  });

  it.each([
    "https://192.168.1.20",
    "https://10.0.0.4:8443",
    "https://172.16.0.9",
    "https://172.31.255.1",
    "https://100.101.102.103",
    "https://[fd12:3456::1]",
    "https://studio.local",
    "https://studio.lan",
    "https://studio",
  ])("keeps %s to its network", (origin) => {
    expect(linkReach(origin)).toBe("network");
  });

  it.each([
    "https://music.example.com",
    "https://studio.tail1234.ts.net",
    "https://172.32.0.1",
    "https://8.8.8.8",
    "https://100.128.0.1",
    "https://local.example.com",
    "",
  ])("says nothing about %s", (origin) => {
    expect(linkReach(origin)).toBeNull();
  });
});
