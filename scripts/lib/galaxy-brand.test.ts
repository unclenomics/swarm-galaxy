// oxlint-disable effecttsgo/node-builtin-import -- Verifies repo branding files and defaults directly.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { describe, expect, it } from "vite-plus/test";

import { PRODUCT_NAME, renameCatalog, renameSource, renameTranslation } from "./galaxy-brand.ts";

describe("renameSource", () => {
  it("renames the app where the strings name it", () => {
    expect(renameSource("Start T3 Code there first.")).toBe("Start Swarm Galaxy there first.");
    expect(renameSource("Restart the T3 server")).toBe("Restart the Swarm Galaxy server");
    // Module source writes a line break as two characters, which must not hide the name after it.
    expect(renameSource(String.raw`"Create\nCreating\nCreated\nT3 threads"`)).toBe(
      String.raw`"Create\nCreating\nCreated\nSwarm Galaxy threads"`,
    );
  });

  it("keeps T3's own apps and services, and names other programs set", () => {
    for (const kept of [
      "Use T3 Code on your phone",
      "Sign in to T3 Connect before linking T3 Chat.",
      "Send this report to the T3 team?",
      String.raw`Revoke \"T3 Code · …\" in `,
      "T3CODE_HOME t3code://app",
    ]) {
      expect(renameSource(kept)).toBe(kept);
    }
  });
});

describe("renameTranslation", () => {
  it("renames the bare name on either side of its noun", () => {
    expect(renameTranslation("T3-Server neu starten", "Restart the T3 server")).toBe(
      "Swarm-Galaxy-Server neu starten",
    );
    expect(renameTranslation("Redémarrer le serveur T3", "Restart the T3 server")).toBe(
      "Redémarrer le serveur Swarm Galaxy",
    );
  });

  it("leaves a sentence about T3's phone app as it was", () => {
    expect(renameTranslation("T3 Code auf dem Handy", "Use T3 Code on your phone")).toBe(
      "T3 Code auf dem Handy",
    );
  });
});

describe("renameCatalog", () => {
  const hashSource = ({ source }: { source: unknown }) => `#${JSON.stringify(source)}`;

  it("files a renamed message under both the old and the renamed key", () => {
    const source = ["Start T3 Code on ", ["host"]];
    const key = hashSource({ source });
    const renamed = renameCatalog(
      { [key]: ["Starte T3 Code auf ", ["host"]], other: "Unverändert" },
      { [key]: source, other: "Unchanged" },
      hashSource,
    );
    const translation = ["Starte Swarm Galaxy auf ", ["host"]];
    expect(renamed).toEqual({
      [key]: translation,
      [hashSource({ source: ["Start Swarm Galaxy on ", ["host"]] })]: translation,
      other: "Unverändert",
    });
  });

  it("renames translations that insert T3 Code even when the English string does not", () => {
    const english = { signIn: "Sign in below for the best experience" };
    const german = { signIn: "Melde dich unten an, um T3 Code optimal zu nutzen" };
    const renamed = renameCatalog(german, english, hashSource);
    expect(renamed).toEqual({
      signIn: "Melde dich unten an, um Swarm Galaxy optimal zu nutzen",
    });
  });
});

describe("fork branding, license notices, and 1200x800 defaults (GE-063)", () => {
  const repoRoot = NodePath.resolve(
    NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
    "../..",
  );
  const readRepoFile = (relativePath: string) =>
    NodeFS.readFileSync(NodePath.join(repoRoot, relativePath), "utf8");

  it("keeps MIT LICENSE and upstream copyright notices intact", () => {
    const license = readRepoFile("LICENSE");
    expect(license).toContain("MIT License");
    expect(license).toContain("Copyright (c) 2026 T3 Tools Inc.");
    expect(NodeFS.existsSync(NodePath.join(repoRoot, "TRADEMARK.md"))).toBe(true);
  });

  it("ships Swarm Galaxy product branding across web manifest, Linux metainfo, and Windows NSIS", () => {
    const manifest = JSON.parse(readRepoFile("apps/web/public/manifest.webmanifest")) as {
      name: string;
      short_name: string;
    };
    expect(manifest.name).toBe(PRODUCT_NAME);
    expect(manifest.short_name).toBe(PRODUCT_NAME);

    const metainfo = readRepoFile(
      "apps/desktop/resources/linux/io.github.unclenomics.swarmgalaxy.metainfo.xml",
    );
    expect(metainfo).toContain(`<name>${PRODUCT_NAME}</name>`);
    expect(metainfo).toContain("<binary>swarm-galaxy</binary>");

    const installerNsh = readRepoFile("apps/desktop/resources/installer.nsh");
    expect(installerNsh).toContain("'Swarm Galaxy'");
    expect(installerNsh).not.toContain("T3 Code (");
  });

  it("defaults desktop window bounds to 1200x800 with small-screen panels folded", () => {
    const desktopSettings = readRepoFile("apps/desktop/src/settings/DesktopAppSettings.ts");
    expect(desktopSettings).toMatch(
      /DEFAULT_MAIN_WINDOW_SIZE\s*=\s*\{\s*width:\s*1200,\s*height:\s*800,?\s*\}/,
    );

    const smallScreenPanels = readRepoFile("apps/web/src/lib/smallScreenPanels.ts");
    expect(smallScreenPanels).toContain("SMALL_SCREEN_MAX_WIDTH_PX = 1280");
    expect(smallScreenPanels).toMatch(
      /DEFAULT_SMALL_SCREEN_PANEL_STATE[\s\S]*sidebar:\s*false[\s\S]*rightPanel:\s*false[\s\S]*threadDetails:\s*false[\s\S]*terminal:\s*false/,
    );
  });
});
