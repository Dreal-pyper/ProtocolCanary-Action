// @ts-check
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Resolves a path through symbolic links. A path that cannot be resolved
 * (missing, permission denied, too many links) falls back to its absolute
 * form, so the comparison below can only become stricter, never looser.
 *
 * @param {string} candidate
 * @returns {string}
 */
function realOrAbsolute(candidate) {
  const absolute = path.resolve(candidate);
  try {
    return fs.realpathSync.native(absolute);
  } catch {
    return absolute;
  }
}

/**
 * #810: true when the module at `importMetaUrl` is the script Node was asked
 * to run (`process.argv[1]`), including when either path reaches the file
 * through a symlink (macOS `/var` -> `/private/var`, a linked checkout, an
 * `npx`-style shim). Importing the module never counts as direct execution:
 * a missing, empty or unresolvable `argv1`, or a non-`file:` module URL,
 * returns `false`.
 *
 * @param {string} importMetaUrl
 * @param {string | undefined} [argv1]
 * @returns {boolean}
 */
export function isDirectExecution(importMetaUrl, argv1 = process.argv[1]) {
  if (typeof argv1 !== "string" || argv1.trim() === "") return false;
  let modulePath;
  try {
    modulePath = fileURLToPath(importMetaUrl);
  } catch {
    return false;
  }
  return realOrAbsolute(modulePath) === realOrAbsolute(argv1);
}
