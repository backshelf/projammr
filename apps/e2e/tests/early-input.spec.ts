import {
  expect,
  expectNoSeriousViolations,
  newVisitorContext,
  OWNER,
  test,
} from "./fixtures";

test("a sign-in typed before the page is ready is kept, and stays out of the address", async ({
  browser,
}) => {
  const visitor = await newVisitorContext(browser);
  try {
    // The web server remembers for some seconds that nobody had an account.
    // Read rather than opened: a visit installs the service worker, which
    // would then serve the scripts held back below.
    await expect
      .poll(async () => (await visitor.request.get("/sign-in")).text())
      .not.toContain("Create the first account");
    const page = await visitor.newPage();

    // The page's scripts wait until the form is filled in.
    const ready = Promise.withResolvers<void>();
    await page.route(/\/_next\/static\/chunks\/.*\.js/, async (route) => {
      await ready.promise;
      await route.continue();
    });
    await page.goto("/sign-in", { waitUntil: "commit" });

    const email = page.getByRole("textbox", { name: "Email" });
    const password = page.getByRole("textbox", { name: "Password" });
    const signIn = page.getByRole("button", { name: "Sign in", exact: true });
    await email.fill(OWNER.email);
    await password.fill(OWNER.password);
    await expect(signIn).toBeDisabled();
    await password.press("Enter");

    ready.resolve();
    await expect(signIn).toBeEnabled();
    expect(new URL(page.url()).search).toBe("");
    await expect(email).toHaveValue(OWNER.email);
    await expect(password).toHaveValue(OWNER.password);

    await signIn.click();
    await expect(page).not.toHaveURL(/\/sign-in/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expectNoSeriousViolations(page);
  } finally {
    await visitor.close();
  }
});
