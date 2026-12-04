import { enterCodes, expect, mapReady, PASSWORD, test } from "./support/fixtures";

// Anybody can sign up from the home page, as long as a code comes back from their email and another
// from their mobile. A tradesman also has to add two things to their profile before seeing jobs
// (tested in tests/unit/register.test.ts, to keep this suite's sign-ups under the limit).

test("a customer registers from the home page with an email code and a text code", async ({ admin, page }) => {
  await page.goto("/");
  await expect(page.getByTestId("account-door")).toHaveAttribute("data-ready", "true");
  await page.getByTestId("door-join-customer").click();
  const form = page.getByTestId("door-register-customer");
  await form.getByLabel("Your name").fill("Rhea Register");
  await form.getByLabel("Mobile").fill("07700 900483");
  await form.getByLabel("Email").fill("rhea@example.com");
  await form.getByLabel("Choose a password").fill(PASSWORD);
  await form.getByTestId("signup-submit").click();
  await enterCodes(page, admin, "rhea@example.com", "07700 900483");
  await page.waitForURL("**/account");
  await mapReady(page);
  expect(await (await page.context().request.get("/api/my/feed")).json()).toMatchObject({ jobs: [] });

  // The tradesman's side asks what they do and where from.
  await page.context().clearCookies();
  await page.goto("/");
  await page.getByTestId("door-join-tradesman").click();
  await expect(page.getByTestId("signup-trades")).toBeVisible();
  await expect(page.getByLabel("Postcode you work from")).toBeVisible();
});
