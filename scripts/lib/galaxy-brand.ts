// oxlint-disable effecttsgo/node-builtin-import -- A build plugin runs before any Effect runtime.
// Shows this fork's name where upstream's strings say "T3 Code", at build time, so the source
// stays close to upstream. T3's own phone app, GitHub App and hosted services keep their names.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

export const PRODUCT_NAME = "Swarm Galaxy";

/** Sentences, as regex sources, that mean T3's own apps or quote a name another program sets. */
const KEPT_SENTENCES = [
  "Install T3 Code on your phone",
  "T3 Code app for iPhone and Android",
  "Use T3 Code on your phone",
  "The next version of the T3 Code phone app",
  "T3 Code for GitHub",
  // The server names a linked environment's session "T3 Code · …", and this says to revoke it.
  'Revoke \\\\?"T3 Code',
];

const KEPT = new RegExp(KEPT_SENTENCES.join("|"));
const FULL_NAME = new RegExp(`(${KEPT_SENTENCES.join("|")})|T3([ \\u00a0-])Code`, "g");
// "T3 thread", "T3 server" and the like, where the bare name means this app. No leading word
// boundary: source text writes a line break before the name as the two characters "\n".
const BARE_NAME_IN_ENGLISH =
  /T3(?=[ -](?:threads?|[Ss]erver|home|desktop|tools?|process|system|operations|requests|could)\b)/g;
// Translations put the noun on either side, so there every bare name is this app, apart from
// T3's services.
const BARE_NAME = /\bT3\b(?![ \u00a0-]?(?:Code|Connect|Chat|Tools))/g;

const renameFullName = (text: string): string =>
  text.replace(
    FULL_NAME,
    (_match, kept: string | undefined, separator: string) => kept ?? `Swarm${separator}Galaxy`,
  );

export function renameSource(text: string): string {
  return renameFullName(text).replace(BARE_NAME_IN_ENGLISH, PRODUCT_NAME);
}

export function renameTranslation(text: string, english: string): string {
  if (KEPT.test(english)) return text;
  const renamed = renameFullName(text);
  // "Send this to the T3 team" is about T3 itself.
  if (english.includes("T3 team")) return renamed;
  return renamed.replace(BARE_NAME, (name, offset: number) =>
    renamed[offset + name.length] === "-" ? "Swarm-Galaxy" : PRODUCT_NAME,
  );
}

const mapStrings = (tree: unknown, change: (text: string) => string): unknown => {
  if (typeof tree === "string") return change(tree);
  if (Array.isArray(tree)) return tree.map((item) => mapStrings(item, change));
  if (typeof tree !== "object" || tree === null) return tree;
  return Object.fromEntries(
    Object.entries(tree).map(([key, value]) => [key, mapStrings(value, change)]),
  );
};

const plainText = (tree: unknown): string => {
  const parts: string[] = [];
  mapStrings(tree, (text) => {
    parts.push(text);
    return text;
  });
  return parts.join("");
};

type Catalog = Record<string, unknown>;
type HashSource = (input: { source: unknown; dataFormat: "MESSAGE_TREE" }) => string;

/**
 * Catalogs are keyed by a hash of the English source. A message whose key can be recomputed is
 * also filed under the renamed source's key, for code that hashes at run time.
 */
export function renameCatalog(catalog: Catalog, english: Catalog, hashSource: HashSource): Catalog {
  const renamed = { ...catalog };
  for (const [key, translation] of Object.entries(catalog)) {
    const source = english[key];
    if (source === undefined) continue;
    const sourceText = plainText(source);
    const renamedSource = mapStrings(source, renameSource);
    const sourceChanged = plainText(renamedSource) !== sourceText;
    const value = mapStrings(translation, (text) => renameTranslation(text, sourceText));
    const translationChanged = plainText(value) !== plainText(translation);
    if (!sourceChanged && !translationChanged) continue;
    renamed[key] = value;
    if (sourceChanged && hashSource({ source, dataFormat: "MESSAGE_TREE" }) === key) {
      renamed[hashSource({ source: renamedSource, dataFormat: "MESSAGE_TREE" })] = value;
    }
  }
  return renamed;
}

const CATALOG_MODULE = /[\\/]src[\\/]i18n[\\/]translations[\\/][^\\/]+\.json$/;
const TEXT_MODULE = /\.(?:[cm]?[jt]sx?|html)(?:\?.*)?$/;

/**
 * Build plugins for the app whose Vite config is `configUrl`. The object hooks work in both Vite
 * and `vp pack`.
 */
export function galaxyBrandPlugins(configUrl: string, i18nPackage: "gt-i18n" | "gt-react") {
  let hashSource: HashSource | undefined;
  const loadHashSource = (): HashSource => {
    // GT's own hasher, found through the app's i18n package.
    const i18n = NodeModule.createRequire(configUrl).resolve(i18nPackage);
    return NodeModule.createRequire(i18n)("generaltranslation/id").hashSource;
  };
  return [
    {
      name: "swarm-galaxy:brand-catalogs",
      transform: {
        order: "pre" as const,
        handler(code: string, id: string) {
          if (!CATALOG_MODULE.test(id)) return null;
          const english = JSON.parse(
            NodeFS.readFileSync(NodePath.join(NodePath.dirname(id), "en.json"), "utf8"),
          ) as Catalog;
          hashSource ??= loadHashSource();
          const catalog = renameCatalog(JSON.parse(code) as Catalog, english, hashSource);
          return { code: JSON.stringify(catalog), map: null };
        },
      },
    },
    {
      name: "swarm-galaxy:brand",
      transform: {
        // After the React and translation compilers, which hash the original messages.
        order: "post" as const,
        handler(code: string, id: string) {
          if (!TEXT_MODULE.test(id) || !code.includes("T3")) return null;
          const renamed = renameSource(code);
          // Only the text within lines changes, so the existing source map still serves.
          return renamed === code ? null : { code: renamed, map: null };
        },
      },
      transformIndexHtml: { order: "post" as const, handler: renameSource },
    },
  ];
}
