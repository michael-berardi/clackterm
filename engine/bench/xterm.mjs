// The same files in stock @xterm/headless: node xterm.mjs DIR [RUNS]. Needs `npm install @xterm/headless@6.0.0` here
// or in a folder named by XTERM_DIR.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const require = createRequire(join(resolve(process.env.XTERM_DIR ?? import.meta.dirname), "x.js"));
const { Terminal } = require("@xterm/headless");
const [dir, runs = "11"] = process.argv.slice(2);

for (const name of ["plain", "mixed", "dense", "wide"]) {
  const data = readFileSync(join(dir, `${name}.bin`));
  const times = [];
  for (let run = 0; run < Number(runs); run++) {
    const start = performance.now();
    const term = new Terminal({ cols: 120, rows: 40 });
    // Waiting for each part would time its timers: it is given everything, and the last part says when all is read.
    await new Promise((done) => {
      for (let at = 0; at < data.length; at += 65536) {
        term.write(data.subarray(at, at + 65536), at + 65536 >= data.length ? done : undefined);
      }
    });
    times.push((performance.now() - start) / 1000);
    term.dispose();
  }
  times.sort((a, b) => a - b);
  const speed = (t) => (data.length / 1e6 / t).toFixed(1);
  console.log(`${name.padEnd(14)} median ${speed(times[times.length >> 1])} MB/s  (min ${speed(times.at(-1))}, max ${speed(times[0])})`);
}
