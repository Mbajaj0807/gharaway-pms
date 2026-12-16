import { createInterface } from "node:readline";
import { Writable } from "node:stream";

/** Ask in the terminal without showing what is typed. */
export function askHidden(label: string): Promise<string> {
  if (!process.stdin.isTTY) throw new Error("Run this in a terminal.");
  const rl = createInterface({ input: process.stdin, output: new Writable({ write: (_c, _e, done) => done() }), terminal: true });
  rl.on("SIGINT", () => process.exit(1));
  return new Promise((resolve) => {
    process.stdout.write(label);
    rl.question("", (answer) => {
      process.stdout.write("\n");
      rl.close();
      resolve(answer);
    });
  });
}
