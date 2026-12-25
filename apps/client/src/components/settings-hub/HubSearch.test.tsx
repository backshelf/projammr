import type { HubSearchPage } from "./layout";
import { HUB_PANES } from "./panes/catalogue";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { SETTINGS } from "@workspace/settings";
import { useState, type ComponentProps } from "react";

type Result = { data?: unknown; error?: unknown; response: Response };
const GET = mock<(path: string, init: unknown) => Promise<Result>>();
mock.module("@/lib/browser-api", () => ({ browserApi: { GET } }));

// Next's link prefetches as it mounts, which only adds noise here.
mock.module("next/link", () => ({
  __esModule: true,
  default: ({ href, className, children }: ComponentProps<"a">) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
  // Not a real hook, just a stub matching the shape `next/link` exports.
  useLinkStatus: () => ({ pending: false }),
}));

const { SettingsProvider } = await import("@/lib/settings/provider");
const { effectiveSettings } = await import("@/lib/settings/effective");
const { HubRowsProvider } = await import("./hub-rows");
const { HubSearchField, HubSearchResults } = await import("./HubSearch");
const { hubLayout } = await import("./layout");
const { searchSettings } = await import("./search");

const everyKey = new Set(Object.keys(SETTINGS));

/** A member's index: Personal only. */
const memberIndex = hubLayout({
  visible: everyKey,
  isAdmin: false,
  project: null,
  panes: [],
}).index;

/** An instance admin's index: Personal, then Instance with its member defaults. */
const adminIndex = hubLayout({
  visible: everyKey,
  isAdmin: true,
  project: null,
  panes: [],
}).index;

const rows = Object.fromEntries(
  Object.values(SETTINGS).map((definition) => [
    definition.key,
    {
      effective: definition.default,
      source: "default",
      writable: { user: true, instance: true },
      lockable: { user: false, instance: true },
      values: {},
    },
  ])
);

function results(
  query: string,
  index = memberIndex,
  onClear = () => {},
  pages: readonly HubSearchPage[] = []
) {
  return render(
    <SettingsProvider initial={effectiveSettings({}, "v1")}>
      <HubRowsProvider initial={rows} projectId={null} userId="u1">
        <HubSearchResults
          index={index}
          pages={pages}
          query={query}
          onClear={onClear}
        />
      </HubRowsProvider>
    </SettingsProvider>
  );
}

/** The line that counts the matches (each row has a status of its own). */
const summary = () =>
  document.querySelector('p[role="status"]')?.textContent ?? "";

const shownLabels = () =>
  screen
    .queryAllByRole("textbox")
    .map((input) => input.getAttribute("id"))
    .map((id) => document.querySelector(`label[for="${id}"]`)?.textContent);

afterEach(cleanup);

describe("HubSearchResults", () => {
  it("finds settings by label, description, or keyword", () => {
    results("rhyme");
    expect(shownLabels()).toEqual(["Rhyme prefix"]);
    expect(summary()).toBe("3 settings match “rhyme”");
    cleanup();

    results("list of synonyms");
    expect(shownLabels()).toEqual(["Synonym prefix"]);
    cleanup();

    results("THESAURUS");
    expect(shownLabels()).toEqual(["Synonym prefix"]);
  });

  it("requires every query word to match and ignores blank queries", () => {
    results("lyrics trigger");
    expect(shownLabels()).toEqual(["Rhyme prefix", "Synonym prefix"]);
    cleanup();

    results("rhyme thesaurus");
    expect(shownLabels()).toEqual([]);

    expect(searchSettings(memberIndex, "   ")).toEqual([]);
  });

  it("ranks exact label matches ahead of settings that only mention the term in their description", () => {
    const ranked = searchSettings(memberIndex, "rhyme").map(({ key }) => key);
    expect(ranked[0]).toBe("editor.rhymePrefix");
  });

  it("shows a setting once as its reader's own, and folds the rows that set it for others", () => {
    results("rhyme prefix", adminIndex);

    const found = () =>
      screen
        .getAllByRole("region")
        .map((region) => region.getAttribute("aria-label"));
    expect(found()).toEqual(["Editor, Personal"]);
    expect(shownLabels()).toEqual(["Rhyme prefix"]);

    fireEvent.click(
      screen.getByRole("button", { name: /^Also as a default for others/ })
    );
    expect(found()).toEqual(["Editor, Personal", "Member defaults, Instance"]);
    expect(shownLabels()).toEqual(["Rhyme prefix", "Rhyme prefix"]);
    expect(
      screen.getByRole("link", { name: "Instance" }).getAttribute("href")
    ).toBe("/settings/instance/member-defaults");
  });

  it("finds pages, and the parts of a page, by name and by other words for them", () => {
    const { pages } = hubLayout({
      visible: everyKey,
      isAdmin: false,
      project: { id: 7, name: "Low Tide", role: "owner" },
      panes: HUB_PANES,
    });
    const hrefs = () =>
      within(screen.getByRole("region", { name: "Pages" }))
        .getAllByRole("link")
        .map((link) => link.getAttribute("href"));

    results("invite", [], undefined, pages);
    expect(hrefs()).toEqual(["/settings/project/7/members"]);
    expect(summary()).toBe("1 page matches “invite”");
    cleanup();

    results("change password", [], undefined, pages);
    expect(hrefs()[0]).toBe("/settings/personal/account#account-password");
  });

  it("says when nothing matches, and offers to clear the search", () => {
    const onClear = mock();
    // A query no real setting's label, description or keywords contain, so
    // the assertion holds regardless of what the registry grows to include.
    results("zzznonexistentzzz", memberIndex, onClear);

    expect(summary()).toBe("No settings match “zzznonexistentzzz”");
    expect(shownLabels()).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Clear the search" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});

describe("HubSearchField", () => {
  function Field() {
    const [value, setValue] = useState("rhyme");
    return <HubSearchField value={value} onChange={setValue} />;
  }

  it("clears on Escape", () => {
    render(<Field />);
    const box = screen.getByRole("searchbox", { name: "Search settings" });

    fireEvent.keyDown(box, { key: "Escape" });

    expect((box as HTMLInputElement).value).toBe("");
  });
});
