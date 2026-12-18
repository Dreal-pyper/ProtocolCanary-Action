import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";
import { parse } from "yaml";

/**
 * #835 / #837: the release record and the 0.2.0 plan state only what linked
 * evidence supports, with no stale placeholders.
 */
const ROOT = path.join(__dirname, "..", "..");
const read = (file: string): string => fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n/g, "\n");

const releases = read("docs/releases.md");
const plan = read("docs/engine-0.2.0-compatibility-plan.md");
const CANONICAL_RUN = /https:\/\/github\.com\/StellarCanary\/ProtocolCanary-Action\/actions\/runs\/(\d+)/g;
const FORK_RUN = /https:\/\/github\.com\/([\w.-]+)\/ProtocolCanary-Action\/actions\/runs\/(\d+)/g;

/** Rows of the engine-compatibility table whose Engine cell names 0.3.0. */
const rows030 = releases
  .split("\n")
  .filter((line) => line.startsWith("|") && line.includes("0.3.0 (`v0.3.0`)"));

describe("docs/releases.md 0.3.0 record (#837)", () => {
  it("has no PENDING placeholder left anywhere", () => {
    expect(releases).not.toMatch(/PENDING/);
    expect(read("docs/compat-matrix.md")).not.toMatch(/still \*\*PENDING\*\*/);
  });

  it("records each 0.3.0 scenario with a canonical run URL or an explicit NOT RUN", () => {
    expect(rows030).toHaveLength(3);
    for (const row of rows030) {
      const canonical = [...row.matchAll(CANONICAL_RUN)];
      const notRun = row.includes("**NOT RUN**");
      expect(canonical.length > 0 !== notRun, `row must have exactly one of run URL / NOT RUN: ${row}`).toBe(true);
    }
    const runIds = rows030.flatMap((row) => [...row.matchAll(CANONICAL_RUN)].map((m) => m[1]));
    expect(runIds.sort()).toEqual(["49362089749", "49438459669"]);
  });

  it("never claims a 0.3.0 pass without a linked run", () => {
    for (const row of rows030.filter((r) => r.includes("**PASS**"))) {
      expect(row).toMatch(CANONICAL_RUN);
    }
  });

  it("keeps fork links only for the 2026-10-20 evidence, and explains why", () => {
    const forkRuns = [...releases.matchAll(FORK_RUN)].filter((m) => m[1] !== "StellarCanary");
    expect(forkRuns.length).toBeGreaterThan(0);
    for (const match of forkRuns) {
      expect(match[1]).toBe("nemeregiftbrown-byte");
      expect(["39407695231", "39406571511"]).toContain(match[2]);
    }
    expect(releases).toContain("About the 2026-10-20 links (#837)");
    expect(releases).toContain("no\n`StellarCanary/ProtocolCanary-Action` URL exists for that evidence");
  });

  it("does not certify 0.3.0 while the offline suites are unrun", () => {
    expect(releases).toContain("Scenario 1, the offline suites built from source, has\n**not been run**");
    expect(releases).toContain("`0.3.0` is not certified under these criteria");
  });
});

describe("engine-0.2.0-compatibility-plan.md progress record (#835)", () => {
  const table = plan
    .slice(plan.indexOf("## Progress record"), plan.indexOf("## Why this needs a plan"))
    .split("\n")
    .filter((line) => /^\| \d[a-z]?\. /.test(line));

  it("no longer claims nothing was applied or that the main default is 0.1.1", () => {
    expect(plan).not.toContain("Nothing in this plan has been applied");
    expect(plan).not.toContain("default stays `0.1.1`");
    expect(plan).toMatch(/^Status: \*\*partly applied, not complete\*\*/m);
  });

  it("matches main's actual action.yml default", () => {
    const action = parse(read("action.yml")) as { inputs: { version: { default: unknown } } };
    expect(String(action.inputs.version.default)).toBe("0.2.0");
    expect(plan).toContain("`action.yml` now defaults to `0.2.0`");
  });

  it("covers every proposed step, and links a merged PR for every done step", () => {
    const steps = table.map((row) => /^\| (\d[a-z]?)\./.exec(row)?.[1]);
    expect(steps).toEqual(["1", "2", "3a", "3b", "3c", "4", "5"]);
    for (const row of table.filter((r) => r.includes("**Done.**"))) {
      expect(row).toMatch(/\[#\d+\]\(https:\/\/github\.com\/StellarCanary\/ProtocolCanary-Action\/pull\/\d+\)/);
    }
  });

  it("keeps the install verification and the release decision open", () => {
    const row = (step: string): string => table.find((r) => r.startsWith(`| ${step}.`)) ?? "";
    expect(row("2")).toContain("**Open.**");
    expect(row("5")).toContain("**Open.**");
    expect(row("4")).toContain("the release decision is open");
    expect(row("4")).toContain("No `v2` tag has been published");
  });
});
