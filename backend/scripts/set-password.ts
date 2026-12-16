/** Set or change the app password: npm run set-password. Logs every device out. */
import { MIN_PASSWORD, setPassword } from "../src/auth.js";
import { askHidden } from "./prompt.js";

try {
  const first = await askHidden(`New password (at least ${MIN_PASSWORD} characters, hidden while you type): `);
  if (first !== (await askHidden("Type it again: "))) throw new Error("The two passwords don't match");
  await setPassword(first);
  console.log("Password saved. Every device has to log in again.");
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
}
