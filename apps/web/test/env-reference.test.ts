import { describe, expect, it } from "bun:test";
import { join } from "node:path";

import {
  composeUse,
  inlineCode,
  parseEnvExample,
} from "../src/components/docs/env-reference";

const root = join(import.meta.dir, "..", "..", "..");
const read = (file: string) => Bun.file(join(root, file)).text();

describe("env-reference parsers", () => {
  it("parseEnvExample groups variables, handles commented/multi-paragraph blocks, drops orphan headers, and rejects invalid lines", () => {
    const entries = parseEnvExample(
      [
        "# Header dropped by blank line.",
        "",
        "# One.",
        "#",
        "# Two.",
        "DB_USER=a",
        "DB_PASSWORD=b",
        "# Mail.",
        "# SMTP_URL=smtps://host:465",
        "",
        "BARE=1",
      ].join("\n")
    );
    expect(entries).toEqual([
      {
        variables: [
          { name: "DB_USER", value: "a", commented: false },
          { name: "DB_PASSWORD", value: "b", commented: false },
        ],
        paragraphs: ["One.", "Two."],
      },
      {
        variables: [
          { name: "SMTP_URL", value: "smtps://host:465", commented: true },
        ],
        paragraphs: ["Mail."],
      },
      {
        variables: [{ name: "BARE", value: "1", commented: false }],
        paragraphs: [],
      },
    ]);

    expect(() => parseEnvExample("# Fine.\nnot an assignment")).toThrow(
      "neither a comment nor an assignment"
    );
  });

  it("composeUse distinguishes required, default, passed-through, unread vars, and rejects invalid names", () => {
    const compose = [
      "services:",
      "  api:",
      "    environment:",
      "      SECRET: ${SECRET:?set SECRET in .env}",
      "      HOST: https://${HOST:-localhost}",
      "      ORIGINS: ${ORIGINS:-}",
      "      TUNING:",
      "      FIXED: http://api:8080",
      "      # MENTIONED: ${MENTIONED:?only in a comment}",
      "    command: echo $${ESCAPED}",
    ].join("\n");

    expect(composeUse(compose, "SECRET")).toEqual({ kind: "required" });
    expect(composeUse(compose, "HOST")).toEqual({
      kind: "default",
      value: "localhost",
    });
    expect(composeUse(compose, "ORIGINS")).toEqual({ kind: "passed" });
    expect(composeUse(compose, "TUNING")).toEqual({ kind: "passed" });
    expect(composeUse(compose, "FIXED")).toEqual({ kind: "unread" });
    expect(composeUse(compose, "MENTIONED")).toEqual({ kind: "unread" });
    expect(composeUse(compose, "ESCAPED")).toEqual({ kind: "unread" });
    expect(composeUse(compose, "SECRE")).toEqual({ kind: "unread" });
    expect(() => composeUse(compose, "A.*")).toThrow();
  });

  it("inlineCode marks paired backticked runs and leaves an unpaired backtick plain", () => {
    expect(inlineCode("a `b` c `d")).toEqual([
      { text: "a ", code: false },
      { text: "b", code: true },
      { text: " c `d", code: false },
    ]);
  });
});

describe("the repository's own .env.example", () => {
  it("documents every variable once with no duplicates or undocumented entries", async () => {
    const entries = parseEnvExample(await read(".env.example"));
    const undocumented = entries
      .filter((entry) => entry.paragraphs.length === 0)
      .flatMap((entry) => entry.variables.map((variable) => variable.name));
    expect(undocumented).toEqual([]);

    const names = entries.flatMap((entry) =>
      entry.variables.map((variable) => variable.name)
    );
    expect(new Set(names).size).toBe(names.length);
  });

  it("agrees with docker-compose files on required secrets, Tailscale auth key, and PUBLIC_HOST", async () => {
    const base = await read("docker-compose.yml");
    const combined = [base, await read("docker-compose.tailscale.yml")].join(
      "\n"
    );
    expect(composeUse(base, "BETTER_AUTH_SECRET")).toEqual({
      kind: "required",
    });
    expect(composeUse(base, "NOTES_MASTER_KEY")).toEqual({ kind: "required" });
    expect(composeUse(combined, "TS_AUTHKEY")).toEqual({ kind: "passed" });
    expect(composeUse(combined, "PUBLIC_HOST")).toEqual({
      kind: "default",
      value: "localhost",
    });
  });
});
