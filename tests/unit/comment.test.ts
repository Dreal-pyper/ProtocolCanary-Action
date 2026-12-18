import { describe, expect, it, vi } from "vitest";
import { COMMENT_REQUEST_TIMEOUT_MS, buildCommentBody, postPullRequestComment } from "../../src/comment";

const context = {
  eventName: "pull_request",
  repository: "example/project",
  pullRequest: 42,
  fork: false,
  workflow: "Canary",
  job: "check",
};

describe("PR comments", () => {
  it("bounds oversized comments and describes omitted content", () => {
    const body = buildCommentBody("x".repeat(100_000), "Canary", "check");
    expect(body.length).toBeLessThanOrEqual(60_000);
    expect(body).toContain("omitted");
  });

  it("neutralizes forged marker text", () => {
    const body = buildCommentBody("<!-- protocol-canary-pr-comment:v1 -->", "Canary", "check");
    expect(body.match(/<!-- protocol-canary-pr-comment:v1 -->/g)).toHaveLength(1);
  });

  it("skips fork pull requests", async () => {
    const request = vi.fn();
    await postPullRequestComment("summary", "token", { ...context, fork: true }, request);
    expect(request).not.toHaveBeenCalled();
  });

  it("creates a comment when no existing bot comment matches", async () => {
    const request = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => [] })
      .mockResolvedValueOnce({ ok: true });
    await postPullRequestComment("summary", "token", context, request);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1]![1]!.method).toBe("POST");
  });

  it("updates an existing bot comment", async () => {
    const request = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [{ id: 7, user: { type: "Bot" }, body: buildCommentBody("old", "Canary", "check") }],
      })
      .mockResolvedValueOnce({ ok: true });
    await postPullRequestComment("new", "token", context, request);
    expect(request.mock.calls[1]![1]!.method).toBe("PATCH");
    expect(request.mock.calls[1]![0]).toContain("/issues/comments/7");
  });

  it("does not fail when permission is denied", async () => {
    const request = vi.fn().mockResolvedValue({ ok: false, status: 403 });
    await expect(postPullRequestComment("summary", "token", context, request)).resolves.toBeUndefined();
  });

  it("skips cleanly outside a pull_request event", async () => {
    const request = vi.fn();
    await expect(
      postPullRequestComment("summary", "token", { ...context, eventName: "push", pullRequest: undefined }, request),
    ).resolves.toBeUndefined();
    expect(request).not.toHaveBeenCalled();
  });

  it("skips cleanly when a pull_request event carries no number", async () => {
    const request = vi.fn();
    await expect(
      postPullRequestComment("summary", "token", { ...context, pullRequest: undefined }, request),
    ).resolves.toBeUndefined();
    expect(request).not.toHaveBeenCalled();
  });

  it("skips malformed repository slugs without calling the API", async () => {
    for (const repository of [
      "",
      "no-slash",
      "/missing-owner",
      "missing-repo/",
      "owner/repo/extra",
      "owner//repo",
      "owner/repo/",
      "/owner/repo",
      " /repo",
      "owner/ ",
    ]) {
      const request = vi.fn();
      await expect(
        postPullRequestComment("summary", "token", { ...context, repository }, request),
      ).resolves.toBeUndefined();
      expect(request, `repository ${JSON.stringify(repository)} must not be queried`).not.toHaveBeenCalled();
    }
  });

  it("finds an existing bot comment on a later page and updates it", async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) => ({
      id: index + 1,
      user: { type: "User" },
      body: "unrelated comment",
    }));
    const request = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => firstPage })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [{ id: 99, user: { type: "Bot" }, body: buildCommentBody("old", "Canary", "check") }],
      })
      .mockResolvedValueOnce({ ok: true });

    await postPullRequestComment("new", "token", context, request);

    expect(request).toHaveBeenCalledTimes(3);
    expect(request.mock.calls[1]![0]).toContain("page=2");
    expect(request.mock.calls[2]![0]).toContain("/issues/comments/99");
    expect(request.mock.calls[2]![1]!.method).toBe("PATCH");
  });

  it("creates a comment after scanning the bounded page window", async () => {
    const fullPage = () =>
      Array.from({ length: 100 }, (_, index) => ({
        id: index + 1,
        user: { type: "User" },
        body: "unrelated comment",
      }));
    const request = vi.fn();
    for (let page = 1; page <= 10; page++) {
      request.mockResolvedValueOnce({ ok: true, json: async () => fullPage() });
    }
    request.mockResolvedValueOnce({ ok: true });

    await postPullRequestComment("summary", "token", context, request);

    expect(request).toHaveBeenCalledTimes(11);
    expect(request.mock.calls[9]![0]).toContain("page=10");
    expect(request.mock.calls[10]![0]).toContain("/issues/42/comments");
    expect(request.mock.calls[10]![1]!.method).toBe("POST");
  });

  it("reports a non-OK lookup on a later page without throwing", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () =>
          Array.from({ length: 100 }, (_, index) => ({ id: index + 1, user: { type: "User" }, body: "x" })),
      })
      .mockResolvedValueOnce({ ok: false, status: 502 });

    await expect(postPullRequestComment("summary", "token", context, request)).resolves.toBeUndefined();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("attaches an AbortSignal.timeout signal to lookup and write requests", async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    try {
      const request = vi
        .fn()
        .mockResolvedValueOnce({ ok: true, json: async () => [] })
        .mockResolvedValueOnce({ ok: true });

      await postPullRequestComment("summary", "token", context, request);

      expect(timeoutSpy).toHaveBeenCalledTimes(2);
      expect(timeoutSpy).toHaveBeenNthCalledWith(1, COMMENT_REQUEST_TIMEOUT_MS);
      expect(timeoutSpy).toHaveBeenNthCalledWith(2, COMMENT_REQUEST_TIMEOUT_MS);
      expect(request.mock.calls[0]![1]?.signal).toBeInstanceOf(AbortSignal);
      expect(request.mock.calls[1]![1]?.signal).toBeInstanceOf(AbortSignal);
    } finally {
      timeoutSpy.mockRestore();
    }
  });

  it("aborts stalled GitHub API requests after the per-request timeout without throwing", async () => {
    const request = vi.fn((_url: string | URL | Request, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (signal?.aborted) {
          reject(signal.reason);
          return;
        }
        signal?.addEventListener("abort", () => {
          reject(signal.reason);
        });
      });
    });

    await expect(postPullRequestComment("summary", "token", context, request as unknown as typeof fetch, 15)).resolves.toBeUndefined();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]![1]?.signal?.aborted).toBe(true);
  });

  it("truncates without splitting a UTF-16 surrogate pair at the boundary", () => {
    const workflow = "Canary";
    const job = "check";
    const prefix = `<!-- protocol-canary-pr-comment:v1 -->\n<!-- workflow-job: ${workflow} / ${job} -->\n`;
    const suffix = "\n\n_Additional report details omitted to fit the comment limit. See the job summary._";
    const maxContentLength = 60_000 - prefix.length - suffix.length;

    // Place a 2-code-unit emoji ("🚀") right across index (maxContentLength - 1, maxContentLength)
    const summaryAtBoundary = `${"a".repeat(maxContentLength - 1)}🚀${"b".repeat(100)}`;
    const bodyAtBoundary = buildCommentBody(summaryAtBoundary, workflow, job);

    expect(bodyAtBoundary.length).toBeLessThanOrEqual(60_000);
    expect(bodyAtBoundary.endsWith(suffix)).toBe(true);
    expect(Buffer.from(bodyAtBoundary, "utf8").toString("utf8")).toBe(bodyAtBoundary);
    expect(bodyAtBoundary).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
    const keptContent = bodyAtBoundary.slice(prefix.length, bodyAtBoundary.length - suffix.length);
    expect(keptContent).toBe("a".repeat(maxContentLength - 1));

    // When the surrogate pair fits completely before the cut, it is preserved intact
    const summaryJustBefore = `${"a".repeat(maxContentLength - 2)}🚀${"b".repeat(100)}`;
    const bodyJustBefore = buildCommentBody(summaryJustBefore, workflow, job);
    expect(bodyJustBefore.length).toBe(60_000);
    expect(Buffer.from(bodyJustBefore, "utf8").toString("utf8")).toBe(bodyJustBefore);
    expect(bodyJustBefore).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
    expect(bodyJustBefore.slice(prefix.length, bodyJustBefore.length - suffix.length)).toBe(
      `${"a".repeat(maxContentLength - 2)}🚀`,
    );
  });
});

/** True when `text` contains a UTF-16 surrogate code unit without its partner. */
function hasLoneSurrogate(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i++;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return true;
    }
  }
  return false;
}

// Issue #860: truncation must not split a surrogate pair, and a prefix plus
// suffix that leave no room for the summary must not produce a negative slice.
describe("buildCommentBody truncation edge cases", () => {
  const suffix = "\n\n_Additional report details omitted to fit the comment limit. See the job summary._";

  it("does not split an emoji that straddles the truncation boundary", () => {
    // Find where the body is cut for this identity, then place an emoji so
    // its high surrogate is the last code unit that would survive.
    const cut = buildCommentBody("x".repeat(100_000), "Canary", "check").length - suffix.length;
    const prefixLength = buildCommentBody("", "Canary", "check").length;
    const keep = cut - prefixLength;
    const summary = "x".repeat(keep - 1) + "😀" + "y".repeat(1_000);

    const body = buildCommentBody(summary, "Canary", "check");

    expect(hasLoneSurrogate(body)).toBe(false);
    expect(body.length).toBeLessThanOrEqual(60_000);
    expect(body.endsWith(suffix)).toBe(true);
    // The emoji is dropped whole, one code unit short of the limit.
    expect(body).not.toContain("😀");
    expect(body.length).toBe(cut - 1 + suffix.length);
  });

  it("keeps an emoji that fits entirely before the boundary", () => {
    const cut = buildCommentBody("x".repeat(100_000), "Canary", "check").length - suffix.length;
    const keep = cut - buildCommentBody("", "Canary", "check").length;
    const summary = "x".repeat(keep - 2) + "😀" + "y".repeat(1_000);

    const body = buildCommentBody(summary, "Canary", "check");

    expect(hasLoneSurrogate(body)).toBe(false);
    expect(body).toContain("😀");
    expect(body.length).toBe(60_000);
  });

  const prefixFor = (workflow: string): string =>
    `<!-- protocol-canary-pr-comment:v1 -->\n<!-- workflow-job: ${workflow} / check -->\n`;

  it("leaves no body when the identity prefix and suffix fill the limit", () => {
    // The prefix fits under the limit, but prefix + suffix does not.
    const longWorkflow = "W".repeat(59_900);
    const prefix = prefixFor(longWorkflow);
    expect(prefix.length).toBeLessThan(60_000);
    expect(prefix.length + suffix.length).toBeGreaterThan(60_000);

    const body = buildCommentBody("summary text that cannot fit ".repeat(20), longWorkflow, "check");

    expect(body).toBe(prefix + suffix);
  });

  it("leaves no body when the prefix alone exceeds the limit", () => {
    const longWorkflow = "W".repeat(70_000);

    const body = buildCommentBody("abc", longWorkflow, "check");

    expect(body).toBe(prefixFor(longWorkflow) + suffix);
  });

  it("returns short summaries untouched", () => {
    const body = buildCommentBody("short 😀 report", "Canary", "check");

    expect(body.endsWith("short 😀 report")).toBe(true);
    expect(body).not.toContain("omitted to fit");
  });
});

describe("comment hardening (#858, #859)", () => {
  it.each(["owner/repo/extra", " owner/repo", "owner/repo ", "owner /repo", "owner/repo\t", "/repo", "owner/"])(
    "rejects malformed repository slug %j",
    async (repository) => {
      const request = vi.fn();
      await postPullRequestComment("summary", "token", { ...context, repository }, request);
      expect(request).not.toHaveBeenCalled();
    },
  );

  it("passes an abort timeout signal to both comment requests", async () => {
    const request = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => [] }).mockResolvedValueOnce({ ok: true });
    await postPullRequestComment("summary", "token", context, request);
    expect(request.mock.calls[0]![1]!.signal).toBeInstanceOf(AbortSignal);
    expect(request.mock.calls[1]![1]!.signal).toBeInstanceOf(AbortSignal);
  });
});
