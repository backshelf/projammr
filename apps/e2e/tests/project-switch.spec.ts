import { expect, expectNoSeriousViolations, seedTrack, test } from "./fixtures";

test("the sidebar follows the project across soft navigations", async ({
  page,
}) => {
  await seedTrack(page.request, { project: "Switch One", track: "First Song" });
  await seedTrack(page.request, {
    project: "Switch Two",
    track: "Second Song",
  });
  const sidebar = page.getByRole("navigation", { name: "Project" });

  // A load of /projects and links from there on: a reload would hide a shell
  // that keeps the project it was first rendered with.
  await page.goto("/projects");
  await page
    .getByRole("main")
    .getByRole("link", { name: /Switch One/ })
    .first()
    .click();
  await expect(sidebar.getByRole("link", { name: /First Song/ })).toBeVisible();

  await page
    .getByRole("button", { name: /Switch One/ })
    .first()
    .click();
  await page.getByRole("menuitem", { name: /Switch Two/ }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: /^Switch Two/ })
  ).toBeVisible();
  await expect(
    sidebar.getByRole("link", { name: /Second Song/ })
  ).toBeVisible();
  await expect(sidebar.getByRole("link", { name: /First Song/ })).toHaveCount(
    0
  );

  await expectNoSeriousViolations(page);
});
