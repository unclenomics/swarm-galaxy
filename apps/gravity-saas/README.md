# Gravity Engine SaaS preview

Check out `devsaas` and run `python -B apps/gravity-saas/launch.py`. Open
`http://127.0.0.1:18765` alongside your daily board. The launcher uses the
devsaas profile and writes preferences only under `~/.gravity-engine-devsaas`.
It stops if its port is taken. The blank workspace starts empty and the four-project
example uses fixture data.

## Updates and rollback

Pull a reviewed revision from `origin/devsaas` in a dedicated checkout. Stop the
preview with Ctrl+C and relaunch it to pick up the revision. There is no automatic
updater or installer in this profile. To roll the preview back, launch the
previous known-good devsaas revision from a separate checkout. To return to daily
work, close the preview and use your usual board. Its process and data are independent.

## Extension points

Register screens, workspace readers, actions and recipe definitions from
independent modules in the registry. Each extension family has its own namespace.
Screen renderers receive a typed workspace, selected project and preferences.
Fixtures live in a data module. A future customer configuration belongs in an
injected data source. This preview exposes one local preference action.

The native contract at `5697b39321c8b4f6a5e9093157142c1d8898f6af`
defines the film enqueue shape in `packages/contracts/src/galaxy.ts`.
The adapter carries across its pinned after and before revisions and allowlisted
scenario path format. Native shell messages and environment selection are coupled
to daily board capabilities and are outside this preview's route table.

A future film owner supplies the enqueue and lookup routes explicitly. The legacy
queue uses pending, running, done and failed states. A completed job is ready only
if the route supplies an opaque review-artifact reference. Host paths, raw errors
and queue files stay inside the transport. The preview ships the adapter and
fixture tests with zero configured film routes. There are no outside integrations.

## Checks

Build Studio is available under **Four-project example → Build Studio**.
Workflow edits live in the open screen. The fixture models two Windows builds,
their package join, an approval, and a simulated upload. Script references and
versions are labels for review and are never executed.

With Playwright for Python and Chrome installed, run
`python -B studio/prove.py <gallery-directory>` from this directory to replay
the walkthrough on a fresh loopback preview and generate the captioned gallery.

From this directory run:

```sh
python -B -m unittest -v
node --test test_contracts.mjs
```

Install `company/requirements.txt` in a virtual environment before running the
Python suite. The [company workspace runbook](company/README.md) covers the
isolated sign-in preview, automated proof, and Fly.io test setup.
