import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import { PageSections } from "./PageSections";

afterEach(cleanup);

type Id = "new" | "continue" | "activity" | "links";
const sections = {
  new: <i>new</i>,
  continue: <i>continue</i>,
  activity: <i>activity</i>,
  links: <i>links</i>,
};
const draw = (ids: Id[], hidden: Id[] = []) => {
  const { container } = render(
    <PageSections<Id>
      order={ids.map((id) => ({ id, shown: !hidden.includes(id) }))}
      sections={sections}
      paired={["new", "continue", "activity"]}
    />
  );
  return {
    text: container.textContent,
    rows: [...container.querySelectorAll('[data-slot="paired-sections"]')].map(
      (row) => [...row.children].map((child) => child.textContent)
    ),
  };
};

describe("PageSections", () => {
  it("puts paired sections the list keeps together in one row", () => {
    expect(draw(["new", "continue", "activity", "links"]).rows).toEqual([
      ["new", "continue", "activity"],
    ]);
    expect(
      draw(["new", "links", "continue", "activity"], ["links"]).rows
    ).toEqual([["new", "continue", "activity"]]);
  });

  it("keeps the viewer's order, and leaves apart what the list does", () => {
    const { text, rows } = draw(["activity", "links", "new", "continue"]);
    expect(text).toBe("activitylinksnewcontinue");
    expect(rows).toEqual([["new", "continue"]]);
  });
});
