/** Copy the database for the first move to the server: npm run export-db. Contains guest data. */
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { paths } from "../src/config.js";

const out = path.resolve(paths.root, "..", "deploy", "out", "pms.sqlite");
mkdirSync(path.dirname(out), { recursive: true });
rmSync(out, { force: true });
const db = new DatabaseSync(paths.database, { readOnly: true });
db.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`);
db.close();
console.log(`${out}\nIt has guest data: delete it once it is on the server.`);
