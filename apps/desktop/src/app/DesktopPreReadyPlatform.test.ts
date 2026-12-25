import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { beforeEach, vi } from "vite-plus/test";

const {
  appendSwitchMock,
  getSwitchValueMock,
  hasSwitchMock,
  registerSchemesMock,
  setDesktopNameMock,
  mkdirSyncMock,
  writeFileSyncMock,
  copyFileSyncMock,
  execFileSyncMock,
  readFileSyncMock,
  symlinkSyncMock,
  readlinkSyncMock,
} = vi.hoisted(() => ({
  appendSwitchMock: vi.fn(),
  getSwitchValueMock: vi.fn(),
  hasSwitchMock: vi.fn(),
  registerSchemesMock: vi.fn(),
  setDesktopNameMock: vi.fn(),
  mkdirSyncMock: vi.fn(),
  writeFileSyncMock: vi.fn(),
  copyFileSyncMock: vi.fn(),
  execFileSyncMock: vi.fn(),
  readFileSyncMock: vi.fn(),
  symlinkSyncMock: vi.fn(),
  readlinkSyncMock: vi.fn(),
}));

vi.mock("electron", () => ({
  app: {
    on: vi.fn(),
    setDesktopName: setDesktopNameMock,
    getVersion: () => "0.0.37",
    isPackaged: true,
    getAppPath: () => "/tmp/.mount_T3/resources/app.asar",
    commandLine: {
      appendSwitch: appendSwitchMock,
      getSwitchValue: getSwitchValueMock,
      hasSwitch: hasSwitchMock,
    },
  },
  protocol: {
    registerSchemesAsPrivileged: registerSchemesMock,
  },
}));

vi.mock("node:fs", () => ({
  readFileSync: readFileSyncMock,
  existsSync: () => false,
  mkdirSync: mkdirSyncMock,
  writeFileSync: writeFileSyncMock,
  copyFileSync: copyFileSyncMock,
  symlinkSync: symlinkSyncMock,
  readlinkSync: readlinkSyncMock,
}));

vi.mock("node:child_process", () => ({
  execFileSync: execFileSyncMock,
}));

import * as DesktopConfig from "./DesktopConfig.ts";
import * as DesktopPreReadyPlatform from "./DesktopPreReadyPlatform.ts";

describe("DesktopPreReadyPlatform", () => {
  beforeEach(() => {
    appendSwitchMock.mockReset();
    getSwitchValueMock.mockReset();
    hasSwitchMock.mockReset();
    registerSchemesMock.mockReset();
    setDesktopNameMock.mockReset();
    mkdirSyncMock.mockReset();
    writeFileSyncMock.mockReset();
    copyFileSyncMock.mockReset();
    execFileSyncMock.mockReset();
    readFileSyncMock.mockReset().mockReturnValue("{}");
    symlinkSyncMock.mockReset();
    readlinkSyncMock.mockReset();
  });

  it.effect.each([
    { previousEntry: undefined, label: "missing" },
    { previousEntry: 'Exec="/Applications/deleted-previous.AppImage" %U', label: "stale" },
  ])("prepares a $label Linux desktop entry before startup yields", ({ previousEntry }) => {
    vi.stubEnv("VITE_DEV_SERVER_URL", "");
    getSwitchValueMock.mockReturnValue("");
    let desktopName = "t3code.desktop";
    let desktopEntry = previousEntry;
    let iconInstalled = false;
    let handler: string | undefined;
    const iconSource = "/tmp/.mount_T3/resources/app.asar/apps/desktop/prod-resources/icon.png";
    const iconPath = "/xdg/icons/io.github.unclenomics.SwarmGalaxy.desktop.png";
    const iconBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    readFileSyncMock.mockImplementation((path: string) => {
      if (path === iconSource) return iconBytes;
      return "{}";
    });
    setDesktopNameMock.mockImplementation((name: string) => {
      desktopName = name;
    });
    writeFileSyncMock.mockImplementation((path: string, contents: string | Buffer) => {
      if (path === "/xdg/applications/io.github.unclenomics.SwarmGalaxy.desktop")
        desktopEntry = String(contents);
      if (path === "/xdg/io.github.unclenomics.SwarmGalaxy/open-url") handler = String(contents);
      if (path === iconPath) iconInstalled = Buffer.compare(Buffer.from(contents), iconBytes) === 0;
    });

    return Effect.scoped(
      Effect.gen(function* () {
        const portalIdentity = Promise.resolve().then(() => ({
          desktopName,
          desktopEntry,
          iconInstalled,
          handler,
        }));
        yield* Layer.build(
          DesktopPreReadyPlatform.layer.pipe(
            Layer.provide(Layer.succeed(HostProcess.Platform, "linux")),
            Layer.provide(
              DesktopConfig.layerTest({
                XDG_DATA_HOME: "/xdg",
                APPIMAGE: "/Applications/current.AppImage",
                T3CODE_HOME: " /home/alice/.t3-desktop ",
              }),
            ),
          ),
        );
        const identity = yield* Effect.promise(() => portalIdentity);
        assert.equal(identity.desktopName, "io.github.unclenomics.SwarmGalaxy.desktop");
        assert.include(
          identity.desktopEntry ?? "",
          "Exec=/xdg/io.github.unclenomics.SwarmGalaxy/open-url %U",
        );
        assert.include(identity.handler ?? "", "app='/Applications/current.AppImage'");
        assert.include(identity.handler ?? "", "T3CODE_HOME='/home/alice/.t3-desktop'");
        assert.include(identity.desktopEntry ?? "", "Name=T3 Code (Beta)");
        assert.include(identity.desktopEntry ?? "", "MimeType=x-scheme-handler/t3code;");
        assert.include(
          identity.desktopEntry ?? "",
          "Icon=/xdg/icons/io.github.unclenomics.SwarmGalaxy.desktop.png",
        );
        assert.equal(
          copyFileSyncMock.mock.calls.length,
          0,
          "icon must not be copied out of the app bundle",
        );
        assert.isTrue(identity.iconInstalled, "icon must be written from the bundled bytes");
      }),
    ).pipe(Effect.ensuring(Effect.sync(() => vi.unstubAllEnvs())));
  });

  it.effect.each([{ relaunchedByUpdater: "true", restored: true }])(
    "restores the versioned AppImage path an update removed (updater relaunch: $relaunchedByUpdater)",
    ({ relaunchedByUpdater, restored }) => {
      vi.stubEnv("VITE_DEV_SERVER_URL", "");
      getSwitchValueMock.mockReturnValue("");
      const entryPath = "/xdg/applications/io.github.unclenomics.SwarmGalaxy.desktop";
      const files = new Map([[entryPath, "Exec=/Applications/T3-Code-0.1.8-x86_64.AppImage %U\n"]]);
      readFileSyncMock.mockImplementation((path: string) => files.get(path) ?? "{}");
      writeFileSyncMock.mockImplementation((path: string, contents: string | Buffer) => {
        files.set(path, String(contents));
      });

      return Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            DesktopPreReadyPlatform.layer.pipe(
              Layer.provide(Layer.succeed(HostProcess.Platform, "linux")),
              Layer.provide(
                DesktopConfig.layerTest({
                  XDG_DATA_HOME: "/xdg",
                  APPIMAGE: "/Applications/T3-Code-x86_64.AppImage",
                  APPIMAGE_SILENT_INSTALL: relaunchedByUpdater,
                }),
              ),
            ),
          );
          assert.deepEqual(
            symlinkSyncMock.mock.calls,
            restored
              ? [["T3-Code-x86_64.AppImage", "/Applications/T3-Code-0.1.8-x86_64.AppImage"]]
              : [],
          );
          assert.include(
            files.get("/xdg/io.github.unclenomics.SwarmGalaxy/open-url"),
            "app='/Applications/T3-Code-x86_64.AppImage'",
          );
        }),
      ).pipe(Effect.ensuring(Effect.sync(() => vi.unstubAllEnvs())));
    },
  );

  it.effect("keeps the .deb entry on the link a running instance registered", () => {
    vi.stubEnv("VITE_DEV_SERVER_URL", "");
    getSwitchValueMock.mockReturnValue("");
    const execPath = process.execPath;
    process.execPath = "/opt/T3 Code (Beta)/t3code";
    readlinkSyncMock.mockReturnValue(process.execPath);

    return Effect.scoped(
      Effect.gen(function* () {
        yield* Layer.build(
          DesktopPreReadyPlatform.layer.pipe(
            Layer.provide(Layer.succeed(HostProcess.Platform, "linux")),
            Layer.provide(DesktopConfig.layerTest({ XDG_DATA_HOME: "/xdg" })),
          ),
        );
        const entry = writeFileSyncMock.mock.calls.find(([path]) => path.endsWith(".desktop"))?.[1];
        assert.include(String(entry), "Exec=/xdg/io.github.unclenomics.SwarmGalaxy/t3code %U");
      }),
    ).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          process.execPath = execPath;
          vi.unstubAllEnvs();
        }),
      ),
    );
  });

  it.effect(
    "applies Linux low-memory Chromium switches while keeping speech-dispatcher and user overrides intact",
    () => {
      vi.stubEnv("VITE_DEV_SERVER_URL", "");
      const switches = new Map<string, string>([["disable-features", "CustomFeature"]]);
      hasSwitchMock.mockImplementation((name: string) => switches.has(name));
      getSwitchValueMock.mockImplementation((name: string) => switches.get(name) ?? "");

      return Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            DesktopPreReadyPlatform.layer.pipe(
              Layer.provide(Layer.succeed(HostProcess.Platform, "linux")),
              Layer.provide(Layer.succeed(HostProcess.TotalMemoryBytes, () => 16 * 1024 ** 3)),
              Layer.provide(DesktopConfig.layerTest({ XDG_DATA_HOME: "/xdg" })),
            ),
          );

          assert.deepInclude(appendSwitchMock.mock.calls, [
            "disable-features",
            "CustomFeature,FontDataServiceLinux,WebAssemblyTrapHandler,BackForwardCache,MediaRouter,OptimizationHints,Translate",
          ]);
          assert.deepInclude(appendSwitchMock.mock.calls, ["js-flags", "--max-old-space-size=256"]);
          assert.deepInclude(appendSwitchMock.mock.calls, ["num-raster-threads", "2"]);
          assert.deepInclude(appendSwitchMock.mock.calls, ["disk-cache-size", "33554432"]);
          assert.deepInclude(appendSwitchMock.mock.calls, ["media-cache-size", "16777216"]);
          assert.deepInclude(appendSwitchMock.mock.calls, ["enable-speech-dispatcher"]);
        }),
      ).pipe(Effect.ensuring(Effect.sync(() => vi.unstubAllEnvs())));
    },
  );

  it.effect(
    "skips low-memory Chromium caps on high-RAM non-SteamOS Linux and respects existing switch overrides",
    () => {
      vi.stubEnv("VITE_DEV_SERVER_URL", "");
      vi.stubEnv("SteamDeck", "");
      vi.stubEnv("SteamOS", "");
      vi.stubEnv("STEAMOS", "");
      vi.stubEnv("SteamGamepadUI", "");
      vi.stubEnv("STEAM_GAMEPADUI", "");
      hasSwitchMock.mockReturnValue(false);
      getSwitchValueMock.mockReturnValue("");

      return Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            DesktopPreReadyPlatform.layer.pipe(
              Layer.provide(Layer.succeed(HostProcess.Platform, "linux")),
              Layer.provide(Layer.succeed(HostProcess.TotalMemoryBytes, () => 32 * 1024 ** 3)),
              Layer.provide(DesktopConfig.layerTest({ XDG_DATA_HOME: "/xdg" })),
            ),
          );

          assert.deepInclude(appendSwitchMock.mock.calls, [
            "disable-features",
            "FontDataServiceLinux,WebAssemblyTrapHandler",
          ]);
          assert.deepInclude(appendSwitchMock.mock.calls, ["enable-speech-dispatcher"]);
          const switchNames = appendSwitchMock.mock.calls.map(([name]) => name);
          assert.notInclude(switchNames, "js-flags");
          assert.notInclude(switchNames, "num-raster-threads");
          assert.notInclude(switchNames, "disk-cache-size");
          assert.notInclude(switchNames, "media-cache-size");

          // Explicit js-flags --max-old-space-size and SteamDeck env check.
          appendSwitchMock.mockReset();
          vi.stubEnv("SteamDeck", "1");
          const preset = new Map<string, string>([
            ["js-flags", "--max-old-space-size=512"],
            ["num-raster-threads", "4"],
          ]);
          hasSwitchMock.mockImplementation((name: string) => preset.has(name));
          getSwitchValueMock.mockImplementation((name: string) => preset.get(name) ?? "");

          yield* Layer.build(
            DesktopPreReadyPlatform.layer.pipe(
              Layer.provide(Layer.succeed(HostProcess.Platform, "linux")),
              Layer.provide(Layer.succeed(HostProcess.TotalMemoryBytes, () => 32 * 1024 ** 3)),
              Layer.provide(DesktopConfig.layerTest({ XDG_DATA_HOME: "/xdg" })),
            ),
          );

          const steamDeckSwitchNames = appendSwitchMock.mock.calls.map(([name]) => name);
          assert.notInclude(steamDeckSwitchNames, "js-flags");
          assert.notInclude(steamDeckSwitchNames, "num-raster-threads");
          assert.deepInclude(appendSwitchMock.mock.calls, ["disk-cache-size", "33554432"]);
          assert.deepInclude(appendSwitchMock.mock.calls, ["media-cache-size", "16777216"]);
          assert.deepInclude(appendSwitchMock.mock.calls, ["enable-speech-dispatcher"]);
        }),
      ).pipe(Effect.ensuring(Effect.sync(() => vi.unstubAllEnvs())));
    },
  );
});
