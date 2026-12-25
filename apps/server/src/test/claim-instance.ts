/**
 * Signs up the administrator of the database a test run copies for each of its
 * files, and leaves registration open for the accounts those files make.
 */
import { app } from "../app.js";
import { setRegistration } from "../db/queries/settings.js";

const response = await app.request("/api/auth/sign-up/email", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    email: "administrator@example.com",
    password: crypto.randomUUID(),
    name: "Administrator",
  }),
});
if (response.status !== 200) {
  throw new Error(`the first sign-up answered ${response.status}`);
}
await setRegistration("open", null);
process.exit(0);
