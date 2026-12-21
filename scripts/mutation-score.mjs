#!/usr/bin/env node
import { readFileSync } from "node:fs";
import path from "node:path";

const target = process.argv[2];
const reportPath =
  target === undefined
    ? path.join("reports", "mutation", "mutation.json")
    : target.endsWith(".json")
      ? target
      : path.join(target, "reports", "mutation", "mutation.json");

let report;
try {
  report = JSON.parse(readFileSync(reportPath, "utf8"));
} catch (error) {
  console.error(`Cannot read mutation report ${reportPath}: ${error.message}`);
  process.exit(2);
}

const counts = { Killed: 0, Timeout: 0, Survived: 0, NoCoverage: 0 };
for (const file of Object.values(report.files ?? {})) {
  for (const mutant of file.mutants ?? []) {
    if (mutant.status in counts) {
      counts[mutant.status]++;
    }
  }
}

const detected = counts.Killed + counts.Timeout;
const valid = detected + counts.Survived + counts.NoCoverage;
if (valid === 0) {
  console.error(`No valid mutants in ${reportPath} — nothing to score.`);
  process.exit(2);
}

const score = (detected / valid) * 100;
console.error(
  `${reportPath}: ${detected}/${valid} mutants detected ` +
    `(killed=${counts.Killed}, timeout=${counts.Timeout}, ` +
    `survived=${counts.Survived}, noCoverage=${counts.NoCoverage})`,
);
console.log(score.toFixed(2));
