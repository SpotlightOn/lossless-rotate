#!/usr/bin/env node
/**
 * Coverage run: writes `coverage/lcov.info` using Node's own test runner instead of a coverage package.
 *
 * `bin/` stays out of the report: the CLI suites start it in a child process, and V8 coverage only
 * sees the test runner's own process.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** Repository root, resolved from this file so the script works from any working directory. */
const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

const lcovPath = join(packageRoot, "coverage", "lcov.info");

/** Minimum totals, a few points under the current values: a regression fails, a small test does not. */
const thresholds = { lines: 95, branches: 85, functions: 90 };

const percent = (hit, found) => (found === 0 ? 100 : (hit / found) * 100);

/** One decimal place, without a pointless `.0` on a round number. */
const formatPercent = (value) => `${value.toFixed(1).replace(/\.0$/, "")}%`;

/** Sums the `LF`/`LH`, `BRF`/`BRH` and `FNF`/`FNH` lines of every `SF:` record; the rest is ignored. */
function readTotals(lcov) {
  const total = {
    lines: { hit: 0, found: 0 },
    branches: { hit: 0, found: 0 },
    functions: { hit: 0, found: 0 },
  };
  for (const line of lcov.split("\n")) {
    const match = /^(LF|LH|BRF|BRH|FNF|FNH):(\d+)$/.exec(line);
    if (!match) continue;
    const [, key, value] = match;
    const counter = key.startsWith("BR") ? total.branches : key.startsWith("FN") ? total.functions : total.lines;
    counter[key.endsWith("H") ? "hit" : "found"] += Number(value);
  }

  return total;
}

/**
 * Every file under `src/` has to show up in the report. The runner only lists the files the suite
 * loaded (`--test-coverage-include-all` would add the rest, but it only exists from Node 26 on), so
 * without this check a new source file that no test imports would stay invisible to the thresholds.
 */
function unreportedSources(lcov) {
  const reported = new Set([...lcov.matchAll(/^SF:(.+)$/gm)].map(([, file]) => file.replaceAll("\\", "/")));

  return readdirSync(join(packageRoot, "src"), { recursive: true })
    .filter((entry) => entry.endsWith(".ts"))
    .map((entry) => `src/${entry.split(sep).join("/")}`)
    .filter((entry) => !reported.has(entry));
}

/** Markdown table for `$GITHUB_STEP_SUMMARY`, so the numbers show up on the job page. */
function summaryTable(total) {
  const rows = Object.entries(total).map(([name, { hit, found }]) => {
    const share = percent(hit, found).toFixed(2);
    return `| ${name[0].toUpperCase()}${name.slice(1)} | ${hit} | ${found} | ${share} % |`;
  });

  return ["### Coverage", "", "| | hit | total | % |", "| --- | ---: | ---: | ---: |", ...rows, ""].join("\n");
}

const summaryIndex = process.argv.indexOf("--summary");
const summaryPath = summaryIndex === -1 ? undefined : process.argv[summaryIndex + 1];

mkdirSync(dirname(lcovPath), { recursive: true });

const run = spawnSync(
  process.execPath,
  [
    "--test",
    "--experimental-test-coverage",
    "--test-coverage-include=src/**",
    `--test-coverage-lines=${thresholds.lines}`,
    `--test-coverage-branches=${thresholds.branches}`,
    `--test-coverage-functions=${thresholds.functions}`,
    "--test-reporter=spec",
    "--test-reporter-destination=stdout",
    "--test-reporter=lcov",
    `--test-reporter-destination=${lcovPath}`,
  ],
  { cwd: packageRoot, stdio: "inherit" },
);

if (run.error) {
  console.error(run.error.message);
  process.exit(1);
}

// A crashed run leaves no or a partial report; the exit code from the test runner says what happened.
if (!existsSync(lcovPath)) process.exit(run.status ?? 1);

const lcov = readFileSync(lcovPath, "utf8");
const missing = unreportedSources(lcov);

if (missing.length > 0) {
  console.error(`no coverage entry for ${missing.join(", ")} - no test imports them`);
  process.exit(1);
}

const total = readTotals(lcov);
const linePercent = percent(total.lines.hit, total.lines.found);

if (summaryPath) writeFileSync(summaryPath, summaryTable(total), { flag: "a" });

console.log(`\nline coverage ${formatPercent(linePercent)} (${total.lines.hit}/${total.lines.found})`);

process.exit(run.status ?? 1);
