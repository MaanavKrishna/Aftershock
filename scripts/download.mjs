// Puts the command line on the site as one file, so that trying it takes one download. Built with every deployment,
// so /aftershock.mjs is always the version the pages describe.
import { createHash } from "node:crypto";
import fs from "node:fs";

const file = fs.readFileSync("dist/aftershock.mjs");
fs.mkdirSync("public", { recursive: true });
fs.writeFileSync("public/aftershock.mjs", file);
fs.writeFileSync("public/aftershock.mjs.sha256", `${createHash("sha256").update(file).digest("hex")}  aftershock.mjs\n`);
