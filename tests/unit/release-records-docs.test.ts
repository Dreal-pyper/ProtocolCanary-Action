import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * #837: the release record states only what linked evidence supports, with
 * no stale placeholders.
 */
const ROOT = path.join(__dirname, "..", "..");
const read = (file: string): string => fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n/g, "\n");

const releases = read("docs/releases.md");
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
