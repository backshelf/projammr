import { expect, expectNoSeriousViolations, seedTrack, test } from "./fixtures";

test("closing the Track Studio drawer leaves browser Back cleanly navigating to the previous page", async ({
  page,
  request,
}) => {
  const { projectId, trackId } = await seedTrack(request, {
    project: "Overlay Back Project",
    track: "Back Navigation Track",
  });

  const tracksListPath = `/project/${projectId}/track/all`;
  const trackPath = `/project/${projectId}/track/${trackId}`;

  // Start on the tracks list so there is a prior history entry before the track page.
  await page.goto(tracksListPath);
  await page
    .getByRole("main")
    .getByRole("link", { name: "Back Navigation Track" })
    .click();
  await expect(page).toHaveURL(new RegExp(`${trackPath}(?:\\?|$)`));

  // Open Track Studio drawer, verify it renders and updates the URL.
  await page.getByRole("button", { name: "Add Set" }).click();
  const drawer = page.getByRole("dialog", { name: "No set" });
  await expect(drawer).toBeVisible();
  await expect(page).toHaveURL(/\?studio=overview/);

  // Close with the Close button: drawer hides and `?studio=` is removed.
  await drawer.getByRole("button", { name: "Close" }).click();
  await expect(drawer).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`${trackPath}$`));

  // Pressing Back must leave the track page rather than reopening Track Studio.
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${tracksListPath}(?:\\?|$)`));
  await expect(drawer).toBeHidden();

  // On browsers without CloseWatcher (WebKit/Safari, Firefox), Back while open
  // dismisses the drawer in place, and the next Back leaves the track page.
  const hasCloseWatcher = await page.evaluate(
    () =>
      typeof (window as { CloseWatcher?: unknown }).CloseWatcher === "function"
  );
  if (!hasCloseWatcher) {
    await page
      .getByRole("main")
      .getByRole("link", { name: "Back Navigation Track" })
      .click();
    await expect(page).toHaveURL(new RegExp(`${trackPath}(?:\\?|$)`));
    await page.getByRole("button", { name: "Add Set" }).click();
    await expect(drawer).toBeVisible();

    await page.goBack();
    await expect(drawer).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`${trackPath}$`));

    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${tracksListPath}(?:\\?|$)`));
  }

  await expectNoSeriousViolations(page);
});
