// The board addresses itself from the site root ("/api/..."), which on this server means T3.
// Served under a prefix, the addresses in the board's own code are rewritten. Text the board
// stores (ticket titles and notes) must come back unchanged, so data is only rewritten in
// its link fields.

const CODE_URL = /(["'`}])\/(?=api\/|galaxy-live\.json|galaxy\.html|review["'`?#/]|\?full)/g;
const DATA_URL = /("url"\s*:\s*")\/(?=api\/)/g;
// The page inlines its data. "</" is escaped inside it, so the first closing tag ends it.
const INLINE_DATA = /<script>window\.GALAXY_DATA = [\s\S]*?<\/script>/;

export const rewriteBoardCode = (source: string, base: string) =>
  source.replace(CODE_URL, `$1${base}/`);

export const rewriteBoardData = (json: string, base: string) =>
  json.replace(DATA_URL, `$1${base}/`);

// Covers addresses the board assembles at run time, which no text rewrite can see.
const runtimeShim = (base: string) => `<script>(() => {
const base = "${base}";
const at = (url) => typeof url === "string" && url.startsWith("/") && !url.startsWith("//") && !url.startsWith(base + "/") ? base + url : url;
const request = window.fetch;
window.fetch = (url, options) => request(at(url), options);
const open = XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open = function (method, url, ...rest) { return open.call(this, method, at(url), ...rest); };
const popup = window.open;
window.open = (url, ...rest) => popup.call(window, at(url), ...rest);
})();</script>`;

export const rewriteBoardPage = (html: string, base: string) => {
  const data = INLINE_DATA.exec(html);
  const rewritten = data
    ? rewriteBoardCode(html.slice(0, data.index), base) +
      rewriteBoardData(data[0], base) +
      rewriteBoardCode(html.slice(data.index + data[0].length), base)
    : rewriteBoardCode(html, base);
  return rewritten.replace(/<head[^>]*>/i, (head) => head + runtimeShim(base));
};

export const boardRewriter = (contentType: string) => {
  switch (contentType.split(";")[0]?.trim().toLowerCase()) {
    case "text/html":
      return rewriteBoardPage;
    case "application/json":
      return rewriteBoardData;
    case "text/css":
    case "text/javascript":
    case "application/javascript":
      return rewriteBoardCode;
    default:
      return undefined;
  }
};
