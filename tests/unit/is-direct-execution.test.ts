import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { isDirectExecution } from "../../scripts/is-direct-execution.mjs";

/**
 * #810: every script entrypoint guard goes through one symlink-safe helper.
 */
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const SCRIPTS = path.join(REPO_ROOT, "scripts");
const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "direct-exec-test-"));
  tempDirs.push(dir);
  return dir;
}

describe("isDirectExecution (#810)", () => {
  it("is true when argv[1] is the module's own path", () => {
    const file = path.join(tempDir(), "cli.mjs");
    fs.writeFileSync(file, "");
    expect(isDirectExecution(pathToFileURL(file).href, file)).toBe(true);
  });

  it("is true when argv[1] is relative to the working directory", () => {
    const file = path.join(SCRIPTS, "check-root-files.mjs");
    expect(isDirectExecution(pathToFileURL(file).href, path.relative(process.cwd(), file))).toBe(true);
  });

  it("is true when argv[1] reaches the module through a file symlink", () => {
    const dir = tempDir();
    const real = path.join(dir, "real.mjs");
    const link = path.join(dir, "link.mjs");
    fs.writeFileSync(real, "");
    fs.symlinkSync(real, link, "file");
    expect(isDirectExecution(pathToFileURL(real).href, link)).toBe(true);
    // ...and when the module URL is the symlinked one and argv[1] the real file.
    expect(isDirectExecution(pathToFileURL(link).href, real)).toBe(true);
  });

  it("is true when a parent directory is a symlink (e.g. macOS /var -> /private/var)", () => {
    const dir = tempDir();
    fs.mkdirSync(path.join(dir, "real"));
    fs.writeFileSync(path.join(dir, "real", "cli.mjs"), "");
    fs.symlinkSync(path.join(dir, "real"), path.join(dir, "alias"), process.platform === "win32" ? "junction" : "dir");
    const viaAlias = path.join(dir, "alias", "cli.mjs");
    const viaReal = fs.realpathSync.native(path.join(dir, "real", "cli.mjs"));
    expect(isDirectExecution(pathToFileURL(viaReal).href, viaAlias)).toBe(true);
  });

  it("is false for import-only use: argv[1] is another file, absent or empty", () => {
    const dir = tempDir();
    const file = path.join(dir, "cli.mjs");
    const other = path.join(dir, "other.mjs");
    fs.writeFileSync(file, "");
    fs.writeFileSync(other, "");
    const url = pathToFileURL(file).href;
    expect(isDirectExecution(url, other)).toBe(false);
    expect(isDirectExecution(url, undefined)).toBe(false);
    expect(isDirectExecution(url, "")).toBe(false);
    expect(isDirectExecution(url, "   ")).toBe(false);
  });

  it("falls back safely when a path cannot be resolved", () => {
    const dir = tempDir();
    const file = path.join(dir, "cli.mjs");
    fs.writeFileSync(file, "");
    // A missing argv[1] never matches an existing module.
    expect(isDirectExecution(pathToFileURL(file).href, path.join(dir, "missing.mjs"))).toBe(false);
    // A dangling symlink is compared by its own path, so it does not match either.
    const dangling = path.join(dir, "dangling.mjs");
    fs.symlinkSync(path.join(dir, "nowhere.mjs"), dangling, "file");
    expect(isDirectExecution(pathToFileURL(file).href, dangling)).toBe(false);
    // A non-file: module URL is never direct execution.
    expect(isDirectExecution("data:text/javascript,1", file)).toBe(false);
  });
});

describe("scripts use the shared helper for their entrypoint guard (#810)", () => {
  const guarded = ["check-root-files.mjs", "check-licenses.mjs", "verify-release-tag.mjs", "run-local.mjs", "build.mjs"];

  it.each(guarded)("%s imports isDirectExecution and has no inline argv[1] comparison", (name) => {
    const source = fs.readFileSync(path.join(SCRIPTS, name), "utf8");
    expect(source).toContain('import { isDirectExecution } from "./is-direct-execution.mjs";');
    expect(source).not.toMatch(/path\.resolve\(process\.argv\[1\]\)/);
  });

  it("runs check-root-files when invoked through a symlink", () => {
    const link = path.join(tempDir(), "check-root-files.mjs");
    fs.symlinkSync(path.join(SCRIPTS, "check-root-files.mjs"), link, "file");
    const result = spawnSync(process.execPath, [link], { cwd: REPO_ROOT, encoding: "utf8" });
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("All tracked root files match the allow-list.");
    expect(result.status).toBe(0);
  });

  it("runs verify-release-tag when invoked through a symlinked directory", () => {
    const alias = path.join(tempDir(), "scripts-alias");
    fs.symlinkSync(SCRIPTS, alias, process.platform === "win32" ? "junction" : "dir");
    const result = spawnSync(process.execPath, [path.join(alias, "verify-release-tag.mjs"), "not-a-tag"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    // The CLI ran (and rejected the tag) instead of silently doing nothing.
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Malformed release tag");
  });

  it.each(guarded)("importing %s does not run its CLI", (name) => {
    // A fresh Node process imports the module; argv[1] is not the script, so
    // nothing may be printed and the exit code must stay 0.
    const url = pathToFileURL(path.join(SCRIPTS, name)).href;
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", `await import(${JSON.stringify(url)});`], {
      cwd: tempDir(),
      encoding: "utf8",
    });
    expect(result.stderr).toBe("");
    expect(result.stdout).toBe("");
    expect(result.status).toBe(0);
  });
});
