import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

import {
  ALLOWED_REDIRECT_HOSTS,
  MAX_REDIRECT_HOPS,
  evaluateRedirectHop,
  getHeadersForUrl,
} from "../../src/download-policy";

/**
 * #838: docs/download-policy.md must state the same redirect hosts, hop
 * limit and Authorization rules that the code and its tests enforce.
 */
const DOC = fs.readFileSync(path.join(__dirname, "..", "..", "docs", "download-policy.md"), "utf8");
const GH = "https://github.com/StellarCanary/Protocol-Canary/releases/download/v0.2.0/stellar-canary-linux-x86_64";
const CDN = "https://release-assets.githubusercontent.com/some/path";
const API = "https://api.github.com/repos/StellarCanary/Protocol-Canary/releases/tags/v0.2.0";

const glance = DOC.slice(DOC.indexOf("## Redirect rules at a glance"), DOC.indexOf("## Runtime behavior today"));

describe("download-policy.md matches the redirect implementation (#838)", () => {
  it("has a rules-at-a-glance section before the runtime description", () => {
    expect(glance.length).toBeGreaterThan(0);
  });

  it("names exactly the allow-listed hosts and the constant", () => {
    for (const host of ALLOWED_REDIRECT_HOSTS) {
      expect(glance).toContain(`\`${host}\``);
    }
    expect(glance).toContain("ALLOWED_REDIRECT_HOSTS");
    expect(ALLOWED_REDIRECT_HOSTS).toHaveLength(2);
  });

  it("states the hop limit the code enforces, with its boundary", () => {
    expect(glance).toContain(`MAX_REDIRECT_HOPS = ${MAX_REDIRECT_HOPS}`);
    expect(evaluateRedirectHop(GH, CDN, MAX_REDIRECT_HOPS - 1).allowed).toBe(true);
    expect(evaluateRedirectHop(GH, CDN, MAX_REDIRECT_HOPS).allowed).toBe(false);
    expect(glance).toContain(`index \`${MAX_REDIRECT_HOPS}\` or more is rejected`);
  });

  it("documents the single directed edge the code allows", () => {
    expect(glance).toContain("`github.com` → `release-assets.githubusercontent.com`");
    expect(evaluateRedirectHop(CDN, GH, 0).allowed).toBe(false);
    expect(evaluateRedirectHop(GH, GH, 0).allowed).toBe(false);
    expect(glance).toContain("reverse direction and same-host hops are rejected");
  });

  it("describes Authorization as exact api.github.com only, never to github.com or the CDN", () => {
    expect(glance).toContain("exactly `api.github.com`");
    expect(getHeadersForUrl(API, { token: "t" }).Authorization).toBe("Bearer t");
    expect(getHeadersForUrl(GH, { token: "t" }).Authorization).toBeUndefined();
    expect(getHeadersForUrl(CDN, { token: "t" }).Authorization).toBeUndefined();
    expect(getHeadersForUrl(API, { token: "  " }).Authorization).toBeUndefined();
  });

  it("does not claim any request is redirected or that redirected requests drop credentials", () => {
    expect(DOC).not.toMatch(/requests redirected to asset storage/i);
    expect(DOC).toContain("No request in this sequence follows a redirect");
    expect(DOC).toMatch(/browser_download_url` on `github\.com`, so it is sent \*\*without\*\* credentials/);
  });
});
