import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";
import { parse } from "yaml";

/**
 * #825: every job in these workflows declares an explicit, workload-sized
 * `timeout-minutes`, so a stalled command cannot hold a runner for GitHub's
 * 6-hour default.
 */
const WORKFLOWS = path.join(__dirname, "..", "..", ".github", "workflows");

const EXPECTED: Record<string, Record<string, number>> = {
  "report-schema-sync.yml": { "schema-sync": 5 },
  // Must sit above the Action's default `timeout-minutes` (15), which bounds
  // both the cargo install and the check.
  "reusable-canary-check.yml": { canary: 45 },
  "weekly-live.yml": { "live-check": 15, "track-failure": 5 },
};

describe("explicit job timeouts (#825)", () => {
  for (const [file, expected] of Object.entries(EXPECTED)) {
    const doc = parse(fs.readFileSync(path.join(WORKFLOWS, file), "utf8")) as {
      jobs: Record<string, { "timeout-minutes"?: unknown; needs?: unknown; if?: unknown }>;
    };

    it(`${file}: every job declares a positive integer timeout`, () => {
      for (const [jobId, job] of Object.entries(doc.jobs)) {
        const timeout = job["timeout-minutes"];
        expect(Number.isInteger(timeout) && (timeout as number) > 0, `${file} job "${jobId}" has no timeout`).toBe(true);
      }
    });

    it(`${file}: uses the documented workload-sized values`, () => {
      const actual = Object.fromEntries(Object.entries(doc.jobs).map(([id, job]) => [id, job["timeout-minutes"]]));
      expect(actual).toEqual(expected);
    });
  }

  it("keeps the reusable canary job above the Action's own default check timeout", () => {
    const action = fs.readFileSync(path.join(WORKFLOWS, "..", "..", "action.yml"), "utf8");
    const actionDefault = Number(/^  timeout-minutes:\r?\n(?:    .*\r?\n|\r?\n)*?    default: "(\d+)"\r?$/m.exec(action)?.[1]);
    expect(actionDefault).toBe(15);
    expect(EXPECTED["reusable-canary-check.yml"]!.canary).toBeGreaterThan(2 * actionDefault);
  });

  it("does not change track-failure's dependency or main-only condition", () => {
    const doc = parse(fs.readFileSync(path.join(WORKFLOWS, "weekly-live.yml"), "utf8")) as {
      jobs: Record<string, { needs?: unknown; if?: unknown }>;
    };
    expect(doc.jobs["track-failure"]?.needs).toBe("live-check");
    expect(doc.jobs["track-failure"]?.if).toBe("always() && github.ref == 'refs/heads/main'");
  });
});
