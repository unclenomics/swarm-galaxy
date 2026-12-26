/** @typedef {'empty'|'fictional'|'read-only'} WorkspaceKind */
/** @typedef {{id: string, name: string, category: string, description: string}} Project */
/** @typedef {{id: string, name: string, kind: WorkspaceKind, description: string, projects: readonly Project[]}} Workspace */
/** @typedef {{density: 'comfortable'|'compact'}} Preferences */
/** @typedef {{workspace: Workspace, project: Project|undefined, preferences: Preferences}} ScreenContext */
/** @typedef {{id: string, label: string, render: (context: ScreenContext) => HTMLElement}} Screen */
/** @typedef {{id: string, read: () => Promise<readonly Workspace[]>}} DataSource */
/**
 * @template Input, Output
 * @typedef {{id: string, run: (input: Input) => Promise<Output>}} Action
 */
/** @typedef {{scenario: string, revision: string, baseRevision?: string}} FilmRequest */
/** @typedef {{id: string, state: 'queued'|'running'|'ready'|'failed', artifact?: string, message?: string}} FilmReceipt */
/** @typedef {{submit: (request: FilmRequest) => Promise<FilmReceipt>, status: (id: string) => Promise<FilmReceipt>}} FilmTransport */
/** @typedef {{id: string, label: string, request: FilmRequest}} Recipe */
/** @typedef {{screens?: readonly Screen[], sources?: readonly DataSource[], actions?: readonly Action<Preferences, Preferences>[], recipes?: readonly Recipe[]}} Extension */

/**
 * Routes are injected by the launcher. No discovery or daily-board fallback.
 * @param {readonly Extension[]} extensions
 */
export function registry(extensions) {
  /** @template {{id: string}} Entry @param {readonly Entry[]} entries */
  function collect(entries) {
    /** @type {Map<string, Entry>} */
    const index = new Map();
    for (const entry of entries) {
      if (!/^[a-z][a-z0-9-]*$/.test(entry.id) || index.has(entry.id)) {
        throw new Error("Invalid or duplicate extension ID: " + entry.id);
      }
      index.set(entry.id, Object.freeze(entry));
    }
    return index;
  }
  return {
    screens: collect(extensions.flatMap((extension) => extension.screens ?? [])),
    sources: collect(extensions.flatMap((extension) => extension.sources ?? [])),
    actions: collect(extensions.flatMap((extension) => extension.actions ?? [])),
    recipes: collect(extensions.flatMap((extension) => extension.recipes ?? [])),
  };
}
