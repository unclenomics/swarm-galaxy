import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Electron from "electron";

import type * as ElectronDialog from "../electron/ElectronDialog.ts";

export class DesktopQuitConfirmDialogError extends Schema.TaggedError<DesktopQuitConfirmDialogError>()(
  "DesktopQuitConfirmDialogError",
  {
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return "Failed to show desktop quit confirmation dialog.";
  }
}

export const SKIP_QUIT_CONFIRM_ENV_VAR = "SWARM_GALAXY_SKIP_QUIT_CONFIRM";
export const QUIT_CONFIRM_CANCEL_BUTTON_ID = 0;
export const QUIT_CONFIRM_QUIT_BUTTON_ID = 1;

export type DesktopQuitPhase = "running" | "waiting" | "allowed";

export interface ShouldConfirmDesktopQuitInput {
  readonly quitPhase: DesktopQuitPhase;
  readonly isUpdateInstall: boolean;
  readonly isRelaunch: boolean;
  readonly isSignal: boolean;
  readonly envFlagDisabled: boolean;
  readonly isAlreadyQuitting?: boolean;
}

export function isQuitConfirmDisabledByEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return env[SKIP_QUIT_CONFIRM_ENV_VAR] === "1";
}

export function shouldConfirmDesktopQuit(input: ShouldConfirmDesktopQuitInput): boolean {
  if (input.quitPhase !== "running") return false;
  if (input.isUpdateInstall) return false;
  if (input.isRelaunch) return false;
  if (input.isSignal) return false;
  if (input.envFlagDisabled) return false;
  if (input.isAlreadyQuitting === true) return false;
  return true;
}

export function buildQuitConfirmDialogOptions(): Electron.MessageBoxOptions {
  return {
    type: "warning",
    title: "Quit Gravity Engine?",
    message: "Quit Gravity Engine?",
    detail:
      "Closing stops the local worker and disconnects any running agent chats on this device. To close only a panel like Chat, use its own ✕ button.",
    buttons: ["Cancel", "Quit Gravity Engine"],
    defaultId: QUIT_CONFIRM_CANCEL_BUTTON_ID,
    cancelId: QUIT_CONFIRM_CANCEL_BUTTON_ID,
    noLink: true,
  };
}

export type DesktopQuitConfirmOutcome = "confirmed" | "cancelled" | "busy";

export interface DesktopQuitConfirmGate {
  readonly isConfirming: () => boolean;
  readonly consumeConfirmed: () => boolean;
  readonly reset: () => void;
  readonly confirmEffect: <E, R>(
    showDialog: (
      options: Electron.MessageBoxOptions,
    ) => Effect.Effect<Electron.MessageBoxReturnValue, E, R>,
    options?: { readonly markConfirmed?: boolean },
  ) => Effect.Effect<DesktopQuitConfirmOutcome, never, R>;
  readonly confirm: (
    showDialog: (options: Electron.MessageBoxOptions) => Promise<Electron.MessageBoxReturnValue>,
    options?: { readonly markConfirmed?: boolean },
  ) => Promise<DesktopQuitConfirmOutcome>;
}

export function createDesktopQuitConfirmGate(): DesktopQuitConfirmGate {
  let confirming = false;
  let pendingConfirmed = false;

  const confirmEffect: DesktopQuitConfirmGate["confirmEffect"] = (showDialog, options) =>
    Effect.suspend(() => {
      if (confirming) {
        return Effect.succeed<DesktopQuitConfirmOutcome>("busy");
      }
      confirming = true;
      return showDialog(buildQuitConfirmDialogOptions()).pipe(
        Effect.map((result): DesktopQuitConfirmOutcome => {
          const confirmed = result.response === QUIT_CONFIRM_QUIT_BUTTON_ID;
          if (confirmed && options?.markConfirmed === true) {
            pendingConfirmed = true;
          }
          return confirmed ? "confirmed" : "cancelled";
        }),
        Effect.catchCause(() => Effect.succeed<DesktopQuitConfirmOutcome>("cancelled")),
        Effect.ensuring(
          Effect.sync(() => {
            confirming = false;
          }),
        ),
      );
    });

  return {
    isConfirming: () => confirming,
    consumeConfirmed: () => {
      if (!pendingConfirmed) return false;
      pendingConfirmed = false;
      return true;
    },
    reset: () => {
      confirming = false;
      pendingConfirmed = false;
    },
    confirmEffect,
    confirm: (showDialog, options) =>
      Effect.runPromise(
        confirmEffect(
          (dialogOptions) =>
            Effect.tryPromise({
              try: () => showDialog(dialogOptions),
              catch: (cause) => new DesktopQuitConfirmDialogError({ cause }),
            }),
          options,
        ),
      ),
  };
}

export const sharedDesktopQuitConfirmGate: DesktopQuitConfirmGate = createDesktopQuitConfirmGate();

export function confirmDesktopQuitWithElectronDialog(
  gate: DesktopQuitConfirmGate,
  input: {
    readonly dialog: Option.Option<ElectronDialog.ElectronDialog["Service"]>;
    readonly owner?: Electron.BrowserWindow | undefined;
    readonly markConfirmed?: boolean;
  },
): Effect.Effect<DesktopQuitConfirmOutcome> {
  return gate.confirmEffect(
    (options) =>
      Option.match(input.dialog, {
        onSome: (dialog) =>
          dialog
            .showMessageBox(options, input.owner)
            .pipe(Effect.mapError((cause) => new DesktopQuitConfirmDialogError({ cause }))),
        onNone: () =>
          Effect.tryPromise({
            try: () =>
              input.owner === undefined
                ? Electron.dialog.showMessageBox(options)
                : Electron.dialog.showMessageBox(input.owner, options),
            catch: (cause) => new DesktopQuitConfirmDialogError({ cause }),
          }),
      }),
    input.markConfirmed === undefined ? undefined : { markConfirmed: input.markConfirmed },
  );
}
