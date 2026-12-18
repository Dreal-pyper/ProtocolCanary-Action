// Bundles src/main.ts into a single dist/index.js the Action runs from
// directly, so consumers never run `npm install`/`npm run build` inside
// their own workflow (see CONTRIBUTING.md).
//
// esbuild, not @vercel/ncc: the pinned @actions/* packages (core 3.x,
// artifact 6.x) ship as ESM-only. ncc's webpack-based bundler cannot
// bundle an ESM-only dependency into a CommonJS `runs.using: node24`
// action (it emits a "Cannot find Module" stub at runtime); esbuild
// handles ESM-into-CJS interop correctly.
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

import { BUILD_OPTIONS } from "./build-options.mjs";
import { isDirectExecution } from "./is-direct-execution.mjs";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(SCRIPT_DIR, "..");
export const DEFAULT_GUARD_PATH = path.resolve(REPO_ROOT, "tests/fixtures/bundle-guard.json");

/** A build failure with a clear, actionable message. */
export class BuildError extends Error {
  constructor(message) {
    super(message);
    this.name = "BuildError";
  }
}

const fmtKB = (n) => `${(n / 1024).toFixed(1)} KiB`;

/**
 * Validates the bundle-guard configuration before a build. A missing file,
 * invalid JSON, or a non-positive/non-finite budget is a hard failure rather
 * than an unhandled TypeError.
 */
export function readSizeBudget(guardPath = DEFAULT_GUARD_PATH) {
  if (!fs.existsSync(guardPath)) {
    throw new BuildError(
      `bundle-guard.json not found: ${guardPath}. Cannot verify the bundle size budget.`,
    );
  }
  let guard;
  try {
    guard = JSON.parse(fs.readFileSync(guardPath, "utf8"));
  } catch (error) {
    throw new BuildError(
      `invalid bundle-guard.json at ${guardPath}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const budgetBytes = guard?.sizeBudgetBytes;
  if (typeof budgetBytes !== "number" || !Number.isFinite(budgetBytes) || budgetBytes <= 0) {
    throw new BuildError(
      `invalid bundle-guard.json at ${guardPath}: sizeBudgetBytes must be a positive finite number (got ${JSON.stringify(budgetBytes)}).`,
    );
  }
  return budgetBytes;
}

/** Normalises a path to the forward-slash, cwd-relative form esbuild uses as metafile keys. */
function metafileKey(relativePath) {
  return relativePath.split(path.sep).join("/").replace(/\\/g, "/").replace(/^(?:\.\/)+/, "");
}

/**
 * #807: checks the parts of esbuild's metafile this build relies on, so a
 * "successful" esbuild call that produced the wrong artifact fails loudly.
 * Only the documented `outputs` map and each output's `entryPoint` are read;
 * key order and unrelated fields are ignored, so the check is deterministic.
 *
 * Required: exactly one JavaScript output, at `outfile`, whose entry point is
 * the single configured entry point; a source map next to it when
 * `sourcemap` is enabled; every other output is a sidecar of `outfile`
 * (`.map`, `.LEGAL.txt`); and `outfile` exists on disk and is non-empty.
 *
 * @returns {{ outfile: string, entryPoint: string, outputs: string[] }}
 */
export function validateBuildMetafile(metafile, buildOptions, cwd = REPO_ROOT) {
  const fail = (reason) => {
    throw new BuildError(`esbuild output does not match the build configuration: ${reason}`);
  };
  const entryPoints = buildOptions?.entryPoints;
  if (!Array.isArray(entryPoints) || entryPoints.length !== 1 || typeof entryPoints[0] !== "string") {
    fail(`expected exactly one string entry point in the build options, got ${JSON.stringify(entryPoints)}.`);
  }
  if (typeof buildOptions.outfile !== "string" || buildOptions.outfile === "") {
    fail(`expected a non-empty "outfile" in the build options, got ${JSON.stringify(buildOptions.outfile)}.`);
  }
  const outfile = metafileKey(buildOptions.outfile);
  const entryPoint = metafileKey(entryPoints[0]);

  if (typeof metafile !== "object" || metafile === null) {
    fail("esbuild returned no metafile; the build must run with `metafile: true`.");
  }
  const outputs = metafile.outputs;
  if (typeof outputs !== "object" || outputs === null || Array.isArray(outputs)) {
    fail('the metafile has no "outputs" map.');
  }
  const keys = Object.keys(outputs).map(metafileKey).sort();
  const jsOutputs = keys.filter((key) => /\.(?:c|m)?js$/.test(key));
  if (jsOutputs.length !== 1 || jsOutputs[0] !== outfile) {
    fail(`expected exactly one JavaScript output "${outfile}", got ${JSON.stringify(jsOutputs)}.`);
  }
  const unexpected = keys.filter((key) => key !== outfile && !key.startsWith(`${outfile}.`));
  if (unexpected.length > 0) {
    fail(`unexpected output file(s) ${JSON.stringify(unexpected)}; only "${outfile}" and its sidecars are expected.`);
  }
  if (buildOptions.sourcemap && !keys.includes(`${outfile}.map`)) {
    fail(`sourcemap is enabled but the metafile lists no "${outfile}.map".`);
  }
  const outputMeta = Object.entries(outputs).find(([key]) => metafileKey(key) === outfile)[1];
  const actualEntry = typeof outputMeta?.entryPoint === "string" ? metafileKey(outputMeta.entryPoint) : undefined;
  if (actualEntry !== entryPoint) {
    fail(`"${outfile}" was built from ${JSON.stringify(actualEntry)}, expected entry point "${entryPoint}".`);
  }
  const onDisk = path.resolve(cwd, buildOptions.outfile);
  const stat = fs.statSync(onDisk, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size === 0) {
    fail(`the metafile lists "${outfile}" but ${onDisk} is ${stat === undefined ? "missing" : "empty or not a regular file"}.`);
  }
  return { outfile, entryPoint, outputs: keys };
}

/**
 * Runs the build and enforces the bundle-size budget. Importable by tests and
 * other scripts; importing this module never runs a build by itself.
 */
export async function runBuild({
  buildOptions = BUILD_OPTIONS,
  guardPath = DEFAULT_GUARD_PATH,
  cwd = REPO_ROOT,
  log = console,
  esbuild = build,
} = {}) {
  const budgetBytes = readSizeBudget(guardPath);
  const result = await esbuild({ ...buildOptions, absWorkingDir: cwd, metafile: true });
  validateBuildMetafile(result?.metafile, buildOptions, cwd);

  const bundlePath = path.resolve(cwd, buildOptions.outfile);
  const bundleBytes = fs.statSync(bundlePath).size;
  log.log(
    `Built ${buildOptions.outfile} — ${bundleBytes.toLocaleString()} bytes (${fmtKB(bundleBytes)}) / budget ${budgetBytes.toLocaleString()} bytes (${fmtKB(budgetBytes)})`,
  );

  if (bundleBytes > budgetBytes) {
    log.error(
      `\nBundle size budget exceeded: ${bundleBytes.toLocaleString()} bytes is ${(bundleBytes - budgetBytes).toLocaleString()} bytes over the ${budgetBytes.toLocaleString()}-byte budget.`,
    );
    log.error(
      `Raise bundle-guard.json sizeBudgetBytes deliberately, with a reason, when the bundle legitimately grows.`,
    );
    throw new BuildError(
      `Bundle size budget exceeded: ${bundleBytes} bytes is over the ${budgetBytes}-byte budget.`,
    );
  }
  return { bundlePath, bundleBytes, budgetBytes };
}

if (isDirectExecution(import.meta.url)) {
  runBuild().catch((error) => {
    console.error(`error: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
