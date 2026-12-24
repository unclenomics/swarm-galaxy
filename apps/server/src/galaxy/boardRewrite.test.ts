import { describe, expect, it } from "@effect/vitest";

import { boardRewriter, rewriteBoardCode, rewriteBoardPage } from "./boardRewrite.ts";

const BASE = "/galaxy-board/token";

describe("board rewrite", () => {
  it("moves the board's root addresses under the prefix, however they are written", () => {
    const code = [
      `fetch('/api/models')`,
      `fetch(\`/api/film-log?id=\${id}\`)`,
      `fetch(\`\${API}/api/launch\`)`,
      `fetch("/galaxy-live.json?ts=1")`,
      `<a href="/review">`,
      `<a href="/?full">`,
    ].join("\n");

    const rewritten = rewriteBoardCode(code, BASE);

    expect(rewritten).toContain(`fetch('${BASE}/api/models')`);
    expect(rewritten).toContain(`fetch(\`${BASE}/api/film-log?id=\${id}\`)`);
    expect(rewritten).toContain(`fetch(\`\${API}${BASE}/api/launch\`)`);
    expect(rewritten).toContain(`fetch("${BASE}/galaxy-live.json?ts=1")`);
    expect(rewritten).toContain(`href="${BASE}/review"`);
    expect(rewritten).toContain(`href="${BASE}/?full"`);
  });

  it("leaves other slashes alone", () => {
    const code = `model.split('/'); "9/10"; url("data:image/svg+xml,x"); "/apis"; "/reviews"`;
    expect(rewriteBoardCode(code, BASE)).toBe(code);
  });

  it("keeps ticket text in the inline data and rewrites only its links", () => {
    const data = JSON.stringify({
      title: "Add `/api/decide` to the board",
      attachments: [{ name: "shot.png", url: "/api/attach/GE-1/shot.png" }],
    });
    const page = `<html><head></head><body><script>window.GALAXY_DATA = ${data};</script><script>fetch("/api/pulse")</script></body></html>`;

    const rewritten = rewriteBoardPage(page, BASE);

    expect(rewritten).toContain("Add `/api/decide` to the board");
    expect(rewritten).toContain(`"url":"${BASE}/api/attach/GE-1/shot.png"`);
    expect(rewritten).toContain(`fetch("${BASE}/api/pulse")`);
    expect(rewritten.indexOf(`const base = "${BASE}"`)).toBeLessThan(rewritten.indexOf("<body>"));
  });

  it("picks a rewriter by content type and streams everything else", () => {
    expect(boardRewriter("application/json; charset=utf-8")?.(`{"url":"/api/a"}`, BASE)).toBe(
      `{"url":"${BASE}/api/a"}`,
    );
    expect(boardRewriter("video/mp4")).toBeUndefined();
  });
});
