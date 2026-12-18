import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * #834: docs/compat-matrix.md is the human-readable view of the evidence in
 * docs/compat-expectations.json. These checks keep the two in agreement and
 * stop the document from describing an `--allow-empty` behaviour the Action
 * no longer has.
 */
const REPO_ROOT = path.join(__dirname, "..", "..");
const doc = fs.readFileSync(path.join(REPO_ROOT, "docs", "compat-matrix.md"), "utf8");

interface Expectation {
  readonly engineRef: string;
  readonly packRef: string;
  readonly failureSignature: string;
  readonly runUrl: string;
}
const expectations = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "docs", "compat-expectations.json"), "utf8"),
) as Expectation[];

function engineRow(version: string): string[] {
  const row = doc.split(/\r?\n/).find((line) => line.startsWith(`| \`${version}\` |`));
  expect(row, `docs/compat-matrix.md has no engine table row for ${version}`).toBeDefined();
  return row!.replace(/^\|/, "").replace(/\|\s*$/, "").split("|").map((cell) => cell.trim());
}

describe("docs/compat-matrix.md agrees with docs/compat-expectations.json (#834)", () => {
  it("has a v0.3.0 engine row backed by a recorded run and no untested claims", () => {
    const [, protocols, minimumAction, notes] = engineRow("v0.3.0");
    expect(protocols).toBe("28");
    expect(minimumAction).toBe("v1");
    expect(notes).toMatch(/https:\/\/github\.com\/StellarCanary\/ProtocolCanary-Action\/actions\/runs\/\d+/);
    expect(notes).toContain("Protocol 30, RPC and Soroban for `v0.3.0` are **not tested**");
    // A supported cell needs no expectation; an expectation for v0.3.0 would
    // contradict the row.
    expect(expectations.some((entry) => entry.engineRef === "v0.3.0")).toBe(false);
  });

  it("lists v0.3.0 in the scheduled matrix defaults the row cites", async () => {
    const inputs = (await import("../../scripts/compat-matrix-inputs.mjs")) as { DEFAULT_ENGINE_REFS: readonly string[] };
    expect(inputs.DEFAULT_ENGINE_REFS).toContain("v0.3.0");
  });

  it.each(expectations.map((entry) => [`${entry.engineRef}/${entry.packRef}`, entry] as const))(
    "documents the %s expectation with its diagnostic and run",
    (_label, entry) => {
      const typeName = /"([^"]+)"/.exec(entry.failureSignature)?.[1] ?? entry.failureSignature;
      const registry = doc.slice(doc.indexOf("The expectation registry is"));
      const sentence = registry.slice(0, registry.indexOf("\n"));
      expect(sentence).toContain(`\`${typeName}\` rejection for \`${entry.engineRef}\`/\`${entry.packRef}\``);
      expect(sentence).toContain(entry.runUrl);
    },
  );

  it("states how many expectation entries exist", () => {
    const words = ["zero", "one", "two", "three", "four", "five"];
    expect(doc).toContain(`Its ${words[expectations.length]} current entries`);
  });

  it("no longer says the Action does not forward --allow-empty", () => {
    expect(doc).not.toMatch(/does not forward `--allow-empty`/);
    expect(doc).toContain("the Action forwards `--allow-empty` to `v0.2.0` and newer");
  });
});
