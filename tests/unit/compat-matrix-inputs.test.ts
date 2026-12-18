import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import {
  buildMatrix,
  DEFAULT_ENGINE_REFS,
  DEFAULT_PACK_REFS,
  matrixForEvent,
  MAX_MATRIX_CELLS,
  MAX_REFERENCE_LENGTH,
  parseProtocol,
  parseReferenceList,
} from "../../scripts/compat-matrix-inputs.mjs";

describe("compatibility matrix inputs", () => {
  it("uses the documented defaults for scheduled runs", () => {
    const matrix = matrixForEvent("schedule", "", "");
    expect(matrix.include).toHaveLength(6);
    expect(matrix.include.map((cell) => cell.engine_ref)).toEqual([
      "v0.1.1",
      "v0.1.1",
      "v0.2.0",
      "v0.2.0",
      "v0.3.0",
      "v0.3.0",
    ]);
    expect(matrix.include.map((cell) => cell.pack_ref)).toEqual([
      "protocol-28",
      "main",
      "protocol-28",
      "main",
      "protocol-28",
      "main",
    ]);
  });

  it("keeps default engine refs frozen and in ascending version order", () => {
    expect(Object.isFrozen(DEFAULT_ENGINE_REFS)).toBe(true);
    expect([...DEFAULT_ENGINE_REFS]).toEqual(["v0.1.1", "v0.2.0", "v0.3.0"]);
  });

  it("covers v0.3.0 across every default fixture pack on schedule", () => {
    const matrix = matrixForEvent("schedule", "", "");
    const cells = matrix.include.filter((cell) => cell.engine_ref === "v0.3.0");
    expect(cells).toHaveLength(DEFAULT_PACK_REFS.length);
    expect(cells.map((cell) => cell.pack_ref)).toEqual([...DEFAULT_PACK_REFS]);
    expect(matrix.include).toHaveLength(DEFAULT_ENGINE_REFS.length * DEFAULT_PACK_REFS.length);
  });

  it("splits dispatch inputs into independent matrix values", () => {
    const matrix = matrixForEvent("workflow_dispatch", "v0.1.1,v0.2.0,v0.3.0", "protocol-28,main");
    expect(matrix.include).toHaveLength(6);
    expect(matrix.include[0]).toMatchObject({ engine_ref: "v0.1.1", pack_ref: "protocol-28" });
    expect(matrix.include[1]).toMatchObject({ engine_ref: "v0.1.1", pack_ref: "main" });
    expect(matrix.include[2]).toMatchObject({ engine_ref: "v0.2.0", pack_ref: "protocol-28" });
    expect(matrix.include[3]).toMatchObject({ engine_ref: "v0.2.0", pack_ref: "main" });
    expect(matrix.include[4]).toMatchObject({ engine_ref: "v0.3.0", pack_ref: "protocol-28" });
    expect(matrix.include[5]).toMatchObject({ engine_ref: "v0.3.0", pack_ref: "main" });
  });

  it("trims surrounding whitespace from each reference", () => {
    expect(parseReferenceList("  v0.1.1 , main  ", "engine-refs")).toEqual(["v0.1.1", "main"]);
  });

  it("rejects blank lists and empty comma-separated values", () => {
    expect(() => parseReferenceList("   ", "engine-refs")).toThrow("at least one reference");
    expect(() => parseReferenceList("main, ,v0.2.0", "engine-refs")).toThrow("empty reference");
    expect(() => parseReferenceList("main,", "pack-refs")).toThrow("empty reference");
  });

  it("rejects malformed Git references", () => {
    expect(() => parseReferenceList("main,not a ref", "engine-refs")).toThrow("malformed Git reference");
    expect(() => parseReferenceList("bad..ref", "pack-refs")).toThrow("malformed Git reference");
  });

  it("rejects option-like references that start with a hyphen (#812)", () => {
    for (const reference of ["-n", "--upload-pack=touch /tmp/pwned", "-", "--", "-v0.3.0"]) {
      for (const label of ["engine-refs", "pack-refs"]) {
        let message = "";
        try {
          parseReferenceList(`main,${reference}`, label);
        } catch (error) {
          message = error instanceof Error ? error.message : String(error);
        }
        expect(message, `${label} accepted ${JSON.stringify(reference)}`).toContain(`${label} reference 2 starts with "-"`);
        // The offending value is identified by position, never echoed.
        if (reference.length > 2) expect(message).not.toContain(reference);
      }
    }
    expect(() => matrixForEvent("workflow_dispatch", "--upload-pack=x", "main")).toThrow('engine-refs reference 1 starts with "-"');
    expect(() => matrixForEvent("workflow_dispatch", "v0.3.0", "-n")).toThrow('pack-refs reference 1 starts with "-"');
  });

  it("keeps accepting branch, tag and commit references that merely contain a hyphen (#812)", () => {
    expect(parseReferenceList("feat/some-branch,v0.3.0-rc.1,protocol-28", "engine-refs")).toEqual([
      "feat/some-branch",
      "v0.3.0-rc.1",
      "protocol-28",
    ]);
    expect(parseReferenceList("75ec2c293a44f09d9c8c1f76722a24a2334ac20a", "pack-refs")).toEqual([
      "75ec2c293a44f09d9c8c1f76722a24a2334ac20a",
    ]);
  });

  it("rejects excessively long references before matrix generation", () => {
    const reference = `a${"b".repeat(MAX_REFERENCE_LENGTH)}`;
    expect(() => parseReferenceList(reference, "engine-refs")).toThrow("longer than");
  });

  it("rejects duplicate references", () => {
    expect(() => parseReferenceList("main, main", "pack-refs")).toThrow("duplicate reference");
  });

  it("rejects empty dispatch values instead of silently substituting defaults", () => {
    expect(() => matrixForEvent("workflow_dispatch", "", "main")).toThrow("engine-refs");
    expect(() => matrixForEvent("workflow_dispatch", "main", " ")).toThrow("pack-refs");
  });

  it("creates deterministic unique artifact identities", () => {
    const first = buildMatrix(DEFAULT_ENGINE_REFS, DEFAULT_PACK_REFS);
    const second = buildMatrix(DEFAULT_ENGINE_REFS, DEFAULT_PACK_REFS);
    expect(first).toEqual(second);
    expect(first.include).toHaveLength(DEFAULT_ENGINE_REFS.length * DEFAULT_PACK_REFS.length);
    expect(new Set(first.include.map((cell) => cell.cell_id)).size).toBe(first.include.length);
    expect(first.include.every((cell) => /^[a-z0-9-]+$/.test(cell.cell_id))).toBe(true);
  });

  it("rejects a matrix exceeding the GitHub Actions cell limit", () => {
    const refs = Array.from({ length: MAX_MATRIX_CELLS + 1 }, (_, index) => `ref-${index}`);
    expect(() => buildMatrix(refs, ["main"])).toThrow("limit is 256");
  });

  it("keeps compat-matrix.yml workflow_dispatch engine-refs default aligned with DEFAULT_ENGINE_REFS (#805)", () => {
    const workflowPath = path.resolve(__dirname, "../../.github/workflows/compat-matrix.yml");
    const workflow = parse(readFileSync(workflowPath, "utf8")) as {
      on?: {
        workflow_dispatch?: {
          inputs?: {
            "engine-refs"?: { default?: string };
            "pack-refs"?: { default?: string };
          };
        };
      };
    };
    expect(workflow.on?.workflow_dispatch?.inputs?.["engine-refs"]?.default).toBe(
      DEFAULT_ENGINE_REFS.join(","),
    );
    expect(workflow.on?.workflow_dispatch?.inputs?.["pack-refs"]?.default).toBe(
      DEFAULT_PACK_REFS.join(","),
    );
  });
});

describe("protocol 30 compatibility matrix inputs (#784)", () => {
  it("defaults schedule and empty dispatch protocol to 28", () => {
    expect(matrixForEvent("schedule", "", "", "30").include.every((cell) => cell.protocol === 28)).toBe(true);
    expect(matrixForEvent("workflow_dispatch", "v0.3.0", "protocol-28", "").include[0]?.protocol).toBe(28);
  });

  it("selects Protocol 30 explicitly and validates other protocol values", () => {
    const matrix = matrixForEvent("workflow_dispatch", "v0.3.0", "protocol-30", "30");
    expect(matrix.include).toHaveLength(1);
    expect(matrix.include[0]).toMatchObject({ protocol: 30, pack_ref: "protocol-30" });
    expect(parseProtocol("30")).toBe(30);
    expect(() => parseProtocol("29")).toThrow(/not supported/);
    expect(() => parseProtocol("abc")).toThrow(/Protocol/);
  });

  it("produces distinct cells for Protocol 28 and Protocol 30", () => {
    const p28 = buildMatrix(["v0.3.0"], ["protocol-30"], 28).include[0]!;
    const p30 = buildMatrix(["v0.3.0"], ["protocol-30"], 30).include[0]!;
    expect(p28.protocol).toBe(28);
    expect(p30.protocol).toBe(30);
    expect(p28.cell_id).not.toBe(p30.cell_id);
  });
});
