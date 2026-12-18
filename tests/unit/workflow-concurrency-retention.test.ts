import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const WORKFLOWS = path.join(__dirname, "..", "..", ".github", "workflows");

function workflow(name: string): Record<string, unknown> {
  return parse(fs.readFileSync(path.join(WORKFLOWS, name), "utf8")) as Record<string, unknown>;
}

interface Step {
  readonly uses?: string;
  readonly with?: Record<string, unknown>;
}

describe("mutation.yml concurrency and artifact retention (#831)", () => {
  const mutation = workflow("mutation.yml");

  it("groups runs by workflow and ref, and never cancels main", () => {
    expect(mutation.concurrency).toEqual({
      group: "${{ github.workflow }}-${{ github.ref }}",
      "cancel-in-progress": "${{ github.ref != 'refs/heads/main' }}",
    });
  });

  it("declares retention-days on every artifact upload", () => {
    const jobs = mutation.jobs as Record<string, { steps?: Step[] }>;
    const uploads = Object.values(jobs)
      .flatMap((job) => job.steps ?? [])
      .filter((step) => typeof step.uses === "string" && step.uses.startsWith("actions/upload-artifact@"));
    expect(uploads.length).toBeGreaterThan(0);
    for (const upload of uploads) {
      expect(upload.with?.["retention-days"], `${String(upload.with?.name)} has no retention-days`).toBe(14);
    }
  });

  it("keeps the existing mutation command and job timeout", () => {
    const text = fs.readFileSync(path.join(WORKFLOWS, "mutation.yml"), "utf8");
    expect(text).toContain("npx --yes @stryker-mutator/core@7.7.4 stryker run");
    const jobs = mutation.jobs as Record<string, { "timeout-minutes"?: number }>;
    expect(jobs.mutation?.["timeout-minutes"]).toBe(45);
  });
});

describe("test-fork-boundary.yml pull_request path filter (#832)", () => {
  const on = workflow("test-fork-boundary.yml").on as { pull_request: { paths: string[] }; workflow_dispatch: unknown };

  it("runs when ci.yml or test.yml changes", () => {
    expect(on.pull_request.paths).toContain(".github/workflows/ci.yml");
    expect(on.pull_request.paths).toContain(".github/workflows/test.yml");
  });

  it("keeps every existing path and the manual trigger", () => {
    for (const existing of [
      ".github/workflows/reusable-canary-check.yml",
      ".github/workflows/test-fork-boundary.yml",
      ".github/workflows/test-reusable-workflow.yml",
      "docs/security-model.md",
    ]) {
      expect(on.pull_request.paths).toContain(existing);
    }
    expect(on).toHaveProperty("workflow_dispatch");
  });
});
