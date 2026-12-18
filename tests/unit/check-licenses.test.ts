import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  ALLOWLIST_FILE,
  auditDependencyTree,
  checkLicenses,
  findPackageJson,
  formatAuditSummary,
  formatViolationReport,
  getDependencyTree,
  loadAllowlist,
  resolveInstalledPackage,
} from "../../scripts/check-licenses.mjs";

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const SCRIPT_PATH = path.join(REPO_ROOT, "scripts", "check-licenses.mjs");
const tempDirs: string[] = [];

type FakeManifest = { version?: string; license?: string; licenses?: string[] };

function resolverFrom(manifests: Record<string, FakeManifest>) {
  return (name: string): { pkgJsonPath: string; pkg: FakeManifest } | null => {
    const pkg = manifests[name];
    if (!pkg) return null;
    return { pkgJsonPath: path.join("/fake/node_modules", name, "package.json"), pkg };
  };
}

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "check-licenses-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  tempDirs.length = 0;
});

describe("loadAllowlist", () => {
  it("loads the repository allow-list", () => {
    const allowlist = loadAllowlist(REPO_ROOT);
    expect(allowlist.allowedLicenses).toContain("MIT");
    expect(allowlist.packageExceptions).toHaveProperty("buffers@0.1.1");
  });

  it("throws a descriptive error when the allow-list is missing", () => {
    expect(() => loadAllowlist(tempDir())).toThrow(/Allowlist file not found/);
  });
});

describe("findPackageJson", () => {
  it("walks up from nested directories to the installed manifest", () => {
    const dir = tempDir();
    const nested = path.join(dir, "src", "deep");
    fs.mkdirSync(nested, { recursive: true });
    const manifest = path.join(dir, "node_modules", "demo", "package.json");
    fs.mkdirSync(path.dirname(manifest), { recursive: true });
    fs.writeFileSync(manifest, JSON.stringify({ name: "demo", version: "1.0.0" }));

    expect(findPackageJson("demo", nested)).toBe(manifest);
    expect(findPackageJson("absent", nested)).toBeNull();
  });
});

describe("auditDependencyTree", () => {
  it("accepts dependencies whose licenses are on the allow-list", () => {
    const audit = auditDependencyTree(
      {
        name: "root",
        dependencies: {
          alpha: { version: "1.0.0" },
          beta: { version: "2.0.0" },
        },
      },
      loadAllowlist(REPO_ROOT),
      {
        resolvePackage: resolverFrom({
          alpha: { version: "1.0.0", license: "MIT" },
          beta: { version: "2.0.0", license: "Apache-2.0" },
        }),
      },
    );

    expect(audit.violations).toEqual([]);
    expect(audit.checked.size).toBe(2);
    expect(audit.checked.get("alpha@1.0.0")).toMatchObject({ license: "MIT", allowed: true });
    expect(audit.licenseCounts.get("MIT")).toBe(1);
    expect(audit.licenseCounts.get("Apache-2.0")).toBe(1);
  });

  it("reports a disallowed license with its dependency chain context", () => {
    const audit = auditDependencyTree(
      {
        name: "root",
        dependencies: {
          parent: {
            version: "1.2.0",
            dependencies: { child: { version: "3.4.5" } },
          },
        },
      },
      loadAllowlist(REPO_ROOT),
      {
        resolvePackage: resolverFrom({
          parent: { version: "1.2.0", license: "MIT" },
          child: { version: "3.4.5", license: "GPL-3.0" },
        }),
      },
    );

    expect(audit.violations).toHaveLength(1);
    expect(audit.violations[0]).toMatchObject({
      package: "child",
      version: "3.4.5",
      license: "GPL-3.0",
      chain: "root -> parent@1.2.0 -> child@3.4.5",
      reason: `License "GPL-3.0" is not in ${ALLOWLIST_FILE}`,
    });
    expect(audit.checked.get("parent@1.2.0")).toMatchObject({ allowed: true });
    expect(audit.checked.get("child@3.4.5")).toMatchObject({ allowed: false });
  });

  it("respects package exceptions from the allow-list", () => {
    const audit = auditDependencyTree(
      {
        name: "root",
        dependencies: { buffers: { version: "0.1.1" } },
      },
      loadAllowlist(REPO_ROOT),
      { resolvePackage: resolverFrom({ buffers: { version: "0.1.1" } }) },
    );

    expect(audit.violations).toEqual([]);
    expect(audit.checked.get("buffers@0.1.1")).toMatchObject({ license: "MIT", allowed: true });
  });

  it("flags missing manifests as NOT_FOUND with chain context", () => {
    const audit = auditDependencyTree(
      { name: "root", dependencies: { missing: { version: "9.9.9" } } },
      loadAllowlist(REPO_ROOT),
      { resolvePackage: () => null },
    );

    expect(audit.violations).toMatchObject([
      {
        package: "missing",
        version: "9.9.9",
        license: "NOT_FOUND",
        chain: "root -> missing@9.9.9",
        reason: "package.json could not be located in node_modules",
      },
    ]);
  });

  it("ignores uninstalled optional and peer-like dependencies", () => {
    const audit = auditDependencyTree(
      {
        name: "root",
        dependencies: {
          uninstalled: {},
          optionalMissing: { version: "1.0.0", optional: true },
        },
      },
      loadAllowlist(REPO_ROOT),
      { resolvePackage: () => null },
    );

    expect(audit.violations).toEqual([]);
    expect(audit.checked.size).toBe(0);
  });

  it("excludes development-only and dev-optional transitive packages", () => {
    const optionalPeer = { version: "1.33.0", devOptional: true };
    const audit = auditDependencyTree(
      {
        name: "root",
        dependencies: {
          testRunner: {
            version: "4.1.12",
            dev: true,
            dependencies: {
              bundler: {
                version: "7.3.8",
                dev: true,
                dependencies: { optionalPeer },
              },
            },
          },
        },
      },
      loadAllowlist(REPO_ROOT),
      {
        resolvePackage: resolverFrom({
          testRunner: { version: "4.1.12", license: "MIT" },
          bundler: { version: "7.3.8", license: "MIT" },
          optionalPeer: { version: "1.33.0", license: "MPL-2.0" },
        }),
      },
    );

    expect(audit.violations).toEqual([]);
    expect(audit.checked.size).toBe(0);
  });

  it("supports the licenses array manifest form", () => {
    const audit = auditDependencyTree(
      { name: "root", dependencies: { multi: { version: "1.0.0" } } },
      loadAllowlist(REPO_ROOT),
      { resolvePackage: resolverFrom({ multi: { version: "1.0.0", licenses: ["MIT"] } }) },
    );

    expect(audit.violations).toEqual([]);
    expect(audit.checked.get("multi@1.0.0")).toMatchObject({ license: "MIT", allowed: true });
  });
});

describe("audit reporting", () => {
  it("formats the summary and violation report without mutating the audit", () => {
    const audit = auditDependencyTree(
      { name: "root", dependencies: { bad: { version: "1.0.0" } } },
      loadAllowlist(REPO_ROOT),
      { resolvePackage: resolverFrom({ bad: { version: "1.0.0", license: "GPL-3.0" } }) },
    );

    expect(formatAuditSummary(audit)).toContain("Audited licenses across 1 production dependencies:");
    expect(formatViolationReport(audit)).toContain("❌ Found 1 license violation(s)");
    expect(formatViolationReport(audit)).toContain("Chain: root -> bad@1.0.0");
    expect(audit.violations).toHaveLength(1);
  });
});

describe("CLI entry point", () => {
  it("direct invocation still audits production dependencies with exit code 0", () => {
    const stdout = execFileSync(process.execPath, [SCRIPT_PATH], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });

    expect(stdout).toContain("Audited licenses across");
    expect(stdout).toContain("✅ All production dependencies comply with the license allow-list.");
    expect(checkLicenses({ cwd: REPO_ROOT })).toBe(0);
  });
});

describe("check-licenses negative inputs (#908)", () => {
  it("rejects malformed allowlist JSON with a descriptive error", () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, ALLOWLIST_FILE), "{ not json");
    expect(() => loadAllowlist(dir)).toThrow(/Failed to parse allowlist/);
  });

  it("rejects invalid allowlist shapes", () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, ALLOWLIST_FILE), JSON.stringify({}));
    expect(() => loadAllowlist(dir)).toThrow(/allowedLicenses must be an array/);
    fs.writeFileSync(path.join(dir, ALLOWLIST_FILE), JSON.stringify({ allowedLicenses: "MIT" }));
    expect(() => loadAllowlist(dir)).toThrow(/allowedLicenses must be an array/);
    fs.writeFileSync(path.join(dir, ALLOWLIST_FILE), JSON.stringify({ allowedLicenses: [1] }));
    expect(() => loadAllowlist(dir)).toThrow(/must be strings/);
    fs.writeFileSync(path.join(dir, ALLOWLIST_FILE), JSON.stringify({ allowedLicenses: ["  "] }));
    expect(() => loadAllowlist(dir)).toThrow(/must not be empty/);
    fs.writeFileSync(path.join(dir, ALLOWLIST_FILE), JSON.stringify([]));
    expect(() => loadAllowlist(dir)).toThrow(/expected a JSON object/);
    fs.writeFileSync(
      path.join(dir, ALLOWLIST_FILE),
      JSON.stringify({ allowedLicenses: ["MIT"], packageExceptions: [] }),
    );
    expect(() => loadAllowlist(dir)).toThrow(/packageExceptions must be an object/);
    fs.writeFileSync(
      path.join(dir, ALLOWLIST_FILE),
      JSON.stringify({ allowedLicenses: ["MIT"], packageExceptions: { "foo@1.0.0": "MIT" } }),
    );
    expect(() => loadAllowlist(dir)).toThrow(/packageExceptions\.foo@1\.0\.0 must be an object/);
    fs.writeFileSync(
      path.join(dir, ALLOWLIST_FILE),
      JSON.stringify({ allowedLicenses: ["MIT"], packageExceptions: { "foo@1.0.0": {} } }),
    );
    expect(() => loadAllowlist(dir)).toThrow(/packageExceptions\.foo@1\.0\.0\.license must be a string/);
    fs.writeFileSync(
      path.join(dir, ALLOWLIST_FILE),
      JSON.stringify({ allowedLicenses: ["MIT"], packageExceptions: { "foo@1.0.0": { license: "" } } }),
    );
    expect(() => loadAllowlist(dir)).toThrow(/packageExceptions\.foo@1\.0\.0\.license must not be empty/);
    fs.writeFileSync(
      path.join(dir, ALLOWLIST_FILE),
      JSON.stringify({
        allowedLicenses: ["MIT"],
        packageExceptions: { "foo@1.0.0": { license: "MIT", reason: 42 } },
      }),
    );
    expect(() => loadAllowlist(dir)).toThrow(/packageExceptions\.foo@1\.0\.0\.reason must be a string/);
  });

  it("exits non-zero via CLI when the allowlist has an invalid shape", () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, ALLOWLIST_FILE), "{ not json");
    const malformedResult = spawnSync(process.execPath, [SCRIPT_PATH], {
      cwd: dir,
      encoding: "utf8",
    });
    expect(malformedResult.status).toBe(1);
    expect(malformedResult.stderr).toContain("Failed to parse allowlist");

    fs.writeFileSync(
      path.join(dir, ALLOWLIST_FILE),
      JSON.stringify({ allowedLicenses: ["MIT"], packageExceptions: { "bad@1.0.0": { license: 123 } } }),
    );
    const badShapeResult = spawnSync(process.execPath, [SCRIPT_PATH], {
      cwd: dir,
      encoding: "utf8",
    });
    expect(badShapeResult.status).toBe(1);
    expect(badShapeResult.stderr).toContain("packageExceptions.bad@1.0.0.license must be a string");
  });

  it("reports npm ls failures with structured diagnostics and exits non-zero", () => {
    const dir = tempDir();
    fs.writeFileSync(
      path.join(dir, ALLOWLIST_FILE),
      JSON.stringify({ allowedLicenses: ["MIT"], packageExceptions: {} }),
    );

    expect(() => getDependencyTree(dir)).toThrow(/Failed to collect production dependency tree via npm ls/);
    expect(checkLicenses({ cwd: dir })).toBe(1);

    const cliResult = spawnSync(process.execPath, [SCRIPT_PATH], {
      cwd: dir,
      encoding: "utf8",
    });
    expect(cliResult.status).toBe(1);
    expect(cliResult.stderr).toContain("Failed to collect production dependency tree via npm ls");
  });

  it.skipIf(process.platform === "win32")(
    "preserves npm ls exit code and stderr without dumping environment, and rejects invalid JSON",
    () => {
      const dir = tempDir();
      const binDir = path.join(dir, "bin");
      fs.mkdirSync(binDir, { recursive: true });
      const fakeNpm = path.join(binDir, "npm");
      const originalPath = process.env.PATH ?? "";
      const secretEnv = "SUPER_SECRET_SHOULD_NOT_APPEAR_IN_ERROR";
      process.env.TEST_SECRET_TOKEN_MARKER = secretEnv;
      process.env.PATH = `${binDir}${path.delimiter}${originalPath}`;
      try {
        fs.writeFileSync(fakeNpm, '#!/bin/sh\necho "npm ls failed: lockfile missing" >&2\nexit 2\n', {
          mode: 0o755,
        });
        let caught: unknown;
        try {
          getDependencyTree(dir);
        } catch (error) {
          caught = error;
        }
        expect(caught).toBeInstanceOf(Error);
        const message = (caught as Error).message;
        expect(message).toContain("exit code 2");
        expect(message).toContain("npm ls failed: lockfile missing");
        expect(message).not.toContain(secretEnv);

        fs.writeFileSync(fakeNpm, '#!/bin/sh\nprintf "{not-json"\n', { mode: 0o755 });
        expect(() => getDependencyTree(dir)).toThrow(/Failed to parse npm ls output as JSON/);

        fs.writeFileSync(fakeNpm, '#!/bin/sh\nprintf "[]"\n', { mode: 0o755 });
        expect(() => getDependencyTree(dir)).toThrow(/expected a JSON object/);
      } finally {
        process.env.PATH = originalPath;
        delete process.env.TEST_SECRET_TOKEN_MARKER;
      }
    },
  );

  it("terminates on cyclic dependency objects and reports a cycle violation", () => {
    type CyclicNode = { version: string; dependencies: Record<string, CyclicNode> };
    const cyclic: CyclicNode = { version: "1.0.0", dependencies: {} };
    cyclic.dependencies.self = cyclic;
    const root = { name: "root", dependencies: { cyclic } };
    const audit = auditDependencyTree(root, loadAllowlist(REPO_ROOT), {
      resolvePackage: resolverFrom({ cyclic: { version: "1.0.0", license: "MIT" } }),
    });
    expect(audit.violations.some((v: { reason: string }) => /Cyclic dependency graph/.test(v.reason))).toBe(true);
  });

  it("reports unreadable and malformed installed package manifests deterministically", () => {
    const dir = tempDir();
    const badPkgDir = path.join(dir, "node_modules", "broken");
    fs.mkdirSync(badPkgDir, { recursive: true });
    fs.writeFileSync(path.join(badPkgDir, "package.json"), "{ broken");
    expect(() => resolveInstalledPackage("broken", dir)).toThrow(/Could not read installed package manifest/);

    const tree = { name: "root", dependencies: { broken: { version: "1.0.0" } } };
    const audit = auditDependencyTree(tree, loadAllowlist(REPO_ROOT), {
      fromDir: dir,
      resolvePackage: () => ({ pkgJsonPath: path.join(badPkgDir, "package.json"), pkg: null as never }),
    });
    expect(audit.violations).toEqual([
      expect.objectContaining({ package: "broken", license: "INVALID_MANIFEST" }),
    ]);
    const caught = auditDependencyTree(tree, loadAllowlist(REPO_ROOT), {
      fromDir: dir,
      resolvePackage: () => {
        throw new Error("EACCES permission denied");
      },
    });
    expect(caught.violations[0]).toMatchObject({ package: "broken", license: "INVALID_MANIFEST" });
    expect(caught.violations[0]?.reason).toMatch(/EACCES/);
  });
});
