import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import type * as Electron from "electron";

import type * as ElectronDialog from "../electron/ElectronDialog.ts";
import {
  buildQuitConfirmDialogOptions,
  confirmDesktopQuitWithElectronDialog,
  createDesktopQuitConfirmGate,
  isQuitConfirmDisabledByEnv,
  QUIT_CONFIRM_CANCEL_BUTTON_ID,
  QUIT_CONFIRM_QUIT_BUTTON_ID,
  shouldConfirmDesktopQuit,
  SKIP_QUIT_CONFIRM_ENV_VAR,
} from "./DesktopQuitConfirm.ts";

describe("DesktopQuitConfirm", () => {
  describe("shouldConfirmDesktopQuit", () => {
    const baseInput = {
      quitPhase: "running" as const,
      isUpdateInstall: false,
      isRelaunch: false,
      isSignal: false,
      envFlagDisabled: false,
    };

    it("returns true for normal user-initiated quits while running", () => {
      assert.isTrue(shouldConfirmDesktopQuit(baseInput));
    });

    it("returns false when quitPhase is waiting or allowed", () => {
      assert.isFalse(shouldConfirmDesktopQuit({ ...baseInput, quitPhase: "waiting" }));
      assert.isFalse(shouldConfirmDesktopQuit({ ...baseInput, quitPhase: "allowed" }));
    });

    it("returns false for update installs, relaunches, signals, env override, and already-quitting state", () => {
      assert.isFalse(shouldConfirmDesktopQuit({ ...baseInput, isUpdateInstall: true }));
      assert.isFalse(shouldConfirmDesktopQuit({ ...baseInput, isRelaunch: true }));
      assert.isFalse(shouldConfirmDesktopQuit({ ...baseInput, isSignal: true }));
      assert.isFalse(shouldConfirmDesktopQuit({ ...baseInput, envFlagDisabled: true }));
      assert.isFalse(shouldConfirmDesktopQuit({ ...baseInput, isAlreadyQuitting: true }));
    });
  });

  describe("isQuitConfirmDisabledByEnv", () => {
    it("returns true only when SWARM_GALAXY_SKIP_QUIT_CONFIRM is '1'", () => {
      assert.isTrue(isQuitConfirmDisabledByEnv({ [SKIP_QUIT_CONFIRM_ENV_VAR]: "1" }));
      assert.isFalse(isQuitConfirmDisabledByEnv({}));
      assert.isFalse(isQuitConfirmDisabledByEnv({ [SKIP_QUIT_CONFIRM_ENV_VAR]: "" }));
      assert.isFalse(isQuitConfirmDisabledByEnv({ [SKIP_QUIT_CONFIRM_ENV_VAR]: "0" }));
      assert.isFalse(isQuitConfirmDisabledByEnv({ [SKIP_QUIT_CONFIRM_ENV_VAR]: "true" }));
    });
  });

  describe("buildQuitConfirmDialogOptions", () => {
    it("builds a warning dialog with Cancel as both defaultId and cancelId", () => {
      const options = buildQuitConfirmDialogOptions();
      assert.equal(options.type, "warning");
      assert.equal(options.title, "Quit Gravity Engine?");
      assert.equal(options.message, "Quit Gravity Engine?");
      assert.equal(
        options.detail,
        "Closing stops the local worker and disconnects any running agent chats on this device. To close only a panel like Chat, use its own ✕ button.",
      );
      assert.deepEqual(options.buttons, ["Cancel", "Quit Gravity Engine"]);
      assert.equal(options.defaultId, 0);
      assert.equal(options.cancelId, 0);
      assert.equal(options.defaultId, QUIT_CONFIRM_CANCEL_BUTTON_ID);
      assert.equal(options.cancelId, QUIT_CONFIRM_CANCEL_BUTTON_ID);
      assert.equal(options.buttons?.[QUIT_CONFIRM_CANCEL_BUTTON_ID], "Cancel");
      assert.equal(options.buttons?.[QUIT_CONFIRM_QUIT_BUTTON_ID], "Quit Gravity Engine");
      assert.isTrue(options.noLink);
    });
  });

  describe("createDesktopQuitConfirmGate", () => {
    it("returns cancelled when user picks Cancel (0) and allows retrying later", async () => {
      const gate = createDesktopQuitConfirmGate();
      let calls = 0;

      const first = await gate.confirm(
        async () => {
          calls += 1;
          return { response: QUIT_CONFIRM_CANCEL_BUTTON_ID, checkboxChecked: false };
        },
        { markConfirmed: true },
      );

      assert.equal(first, "cancelled");
      assert.isFalse(gate.isConfirming());
      assert.isFalse(gate.consumeConfirmed());
      assert.equal(calls, 1);

      const second = await gate.confirm(
        async () => {
          calls += 1;
          return { response: QUIT_CONFIRM_QUIT_BUTTON_ID, checkboxChecked: false };
        },
        { markConfirmed: true },
      );

      assert.equal(second, "confirmed");
      assert.isFalse(gate.isConfirming());
      assert.isTrue(gate.consumeConfirmed());
      assert.isFalse(gate.consumeConfirmed());
      assert.equal(calls, 2);
    });

    it("guards against duplicate stacked confirmation dialogs while a prompt is open", async () => {
      const gate = createDesktopQuitConfirmGate();
      let showCount = 0;
      const pending = Promise.withResolvers<Electron.MessageBoxReturnValue>();

      const firstPromise = gate.confirm(() => {
        showCount += 1;
        return pending.promise;
      });

      assert.isTrue(gate.isConfirming());

      const second = await gate.confirm(async () => {
        showCount += 1;
        return { response: QUIT_CONFIRM_QUIT_BUTTON_ID, checkboxChecked: false };
      });
      const third = await gate.confirm(async () => {
        showCount += 1;
        return { response: QUIT_CONFIRM_QUIT_BUTTON_ID, checkboxChecked: false };
      });

      assert.equal(second, "busy");
      assert.equal(third, "busy");
      assert.equal(showCount, 1);

      pending.resolve({ response: QUIT_CONFIRM_CANCEL_BUTTON_ID, checkboxChecked: false });
      assert.equal(await firstPromise, "cancelled");
      assert.isFalse(gate.isConfirming());
    });

    it("fails safe to cancelled and releases the latch if the dialog throws", async () => {
      const gate = createDesktopQuitConfirmGate();

      const outcome = await gate.confirm(async () => {
        throw new Error("dialog failed");
      });

      assert.equal(outcome, "cancelled");
      assert.isFalse(gate.isConfirming());
      assert.isFalse(gate.consumeConfirmed());
    });

    it.effect(
      "coordinates concurrent Effect callers and forwards options + owner to ElectronDialog",
      () =>
        Effect.gen(function* () {
          const gate = createDesktopQuitConfirmGate();
          const releaseDialog = yield* Deferred.make<Electron.MessageBoxReturnValue>();
          const dialogCalls: Array<{
            readonly options: Electron.MessageBoxOptions;
            readonly owner: Electron.BrowserWindow | undefined;
          }> = [];
          const fakeOwner = { id: 42 } as Electron.BrowserWindow;
          const fakeDialog = {
            showMessageBox: (options: Electron.MessageBoxOptions, owner?: Electron.BrowserWindow) =>
              Effect.sync(() => {
                dialogCalls.push({ options, owner });
              }).pipe(Effect.andThen(Deferred.await(releaseDialog))),
          } as unknown as ElectronDialog.ElectronDialog["Service"];

          const firstFiber = yield* Effect.forkChild(
            confirmDesktopQuitWithElectronDialog(gate, {
              dialog: Option.some(fakeDialog),
              owner: fakeOwner,
              markConfirmed: true,
            }),
          );
          yield* Effect.yieldNow;
          assert.isTrue(gate.isConfirming());

          const duplicateOutcome = yield* confirmDesktopQuitWithElectronDialog(gate, {
            dialog: Option.some(fakeDialog),
            owner: fakeOwner,
          });
          assert.equal(duplicateOutcome, "busy");
          assert.equal(dialogCalls.length, 1);

          yield* Deferred.succeed(releaseDialog, {
            response: QUIT_CONFIRM_QUIT_BUTTON_ID,
            checkboxChecked: false,
          });
          const firstOutcome = yield* Fiber.join(firstFiber);

          assert.equal(firstOutcome, "confirmed");
          assert.isFalse(gate.isConfirming());
          assert.isTrue(gate.consumeConfirmed());
          assert.deepEqual(dialogCalls[0]?.options, buildQuitConfirmDialogOptions());
          assert.strictEqual(dialogCalls[0]?.owner, fakeOwner);
        }),
    );
  });
});
