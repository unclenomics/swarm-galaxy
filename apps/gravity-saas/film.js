/** @typedef {import('./contracts.js').FilmTransport} FilmTransport */
/** @typedef {import('./contracts.js').FilmRequest} FilmRequest */
/** @typedef {import('./contracts.js').FilmReceipt} FilmReceipt */
/** @typedef {{kind: 'film', sha: string, before: string, scenarioPath: string, who: string}} NativeFilm */
/** @typedef {{id: string, state: 'pending'|'running'|'done'|'failed', artifact?: string}} LegacyReceipt */
/** @typedef {{enqueue: (job: NativeFilm) => Promise<LegacyReceipt>, lookup: (id: string) => Promise<LegacyReceipt>}} LegacyRoutes */
const revision = /^[0-9a-f]{40}$/;
const scenarioPath = /^Tools\/Scenarios\/(?:[a-zA-Z0-9_-]+\/)*[a-z0-9_]+\.json$/;

/**
 * Adapter for a separately provisioned transport. The preview does not instantiate one.
 * @param {LegacyRoutes} routes @param {ReadonlyMap<string,string>} scenarios @param {string} owner
 * @returns {FilmTransport}
 */
export function legacyFilmTransport(routes, scenarios, owner) {
  return {
    async submit(request) {
      const path = scenarios.get(request.scenario);
      const before = request.baseRevision;
      if (!path || !scenarioPath.test(path) || !revision.test(request.revision)
          || (!before || !revision.test(before)) || !/^[A-Za-z0-9_-]+$/.test(owner)) {
        throw new Error('Film preparation requires two pinned revisions and a registered scenario.');
      }
      return receipt(await routes.enqueue({
        kind: 'film', sha: request.revision, before, scenarioPath: path, who: owner,
      }));
    },
    async status(id) {
      return receipt(await routes.lookup(id));
    },
  };
}

/** @param {LegacyReceipt} job @returns {FilmReceipt} */
function receipt(job) {
  switch (job.state) {
    case 'pending': return { id: job.id, state: 'queued' };
    case 'running': return { id: job.id, state: 'running' };
    case 'done':
      if (job.artifact && /^[A-Za-z0-9_-]+$/.test(job.artifact)) {
        return { id: job.id, state: 'ready', artifact: job.artifact };
      }
      return { id: job.id, state: 'failed', message: 'The completed film has no review artifact.' };
    case 'failed':
      return { id: job.id, state: 'failed', message: 'The film could not be completed.' };
    default:
      throw new Error('Unknown film state');
  }
}
