import { registry } from "./contracts.js";
import { element, heading, panel } from "./components.js";
import { workspaces } from "./fixtures.js";
import { marketing } from "./marketing/screen.js";
import { buildStudio } from "./studio/screen.js";

/** @typedef {import('./contracts.js').Preferences} Preferences */
/** @typedef {import('./contracts.js').ScreenContext} ScreenContext */
const workspaceSelect = /** @type {HTMLSelectElement} */ (document.querySelector("#workspace"));
const projectSelect = /** @type {HTMLSelectElement} */ (document.querySelector("#project"));
const projects = /** @type {HTMLElement} */ (document.querySelector("#projects"));
const main = /** @type {HTMLElement} */ (document.querySelector("#main"));
const navigation = /** @type {HTMLElement} */ (document.querySelector("#navigation"));
const status = /** @type {HTMLElement} */ (document.querySelector("#status"));
/** @type {Preferences} */
let preferences = { density: "comfortable" };
let loadFailed = false;

/** @param {string} route @param {string} [method] @param {Preferences} [body] */
async function request(route, method = "GET", body) {
  const response = await fetch(route, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new Error("Preview preference store unavailable");
  return response.json();
}

/** @param {ScreenContext} context */
function overview({ workspace, project }) {
  const page = element("div");
  page.append(heading(workspace.name, workspace.description));
  if (!project) {
    page.append(
      panel("No projects yet", "Choose another workspace to explore sample projects.", "empty"),
    );
    return page;
  }
  const featured = panel(project.name, project.description, "hero");
  featured.prepend(
    element(
      "div",
      "eyeline",
      workspace.kind === "read-only" ? "Read-only example" : "Fictional product",
    ),
  );
  page.append(featured);
  const cards = element("div", "panel-grid");
  for (const item of workspace.projects) {
    const card = element("button", "project-card");
    card.setAttribute("aria-pressed", String(item.id === project.id));
    card.append(element("strong", "", item.name), element("small", "", item.category));
    card.addEventListener("click", () => {
      projectSelect.value = item.id;
      render();
      main.focus();
      status.textContent = item.name + " selected.";
    });
    cards.append(card);
  }
  page.append(cards);
  return page;
}

/** @param {ScreenContext} context */
function settings({ preferences: saved }) {
  const page = element("div");
  page.append(heading("Preferences", "Choose how much room project cards use in this preview."));
  const form = /** @type {HTMLFormElement} */ (element("form", "panel form"));
  const label = element("label", "", "Card density");
  label.setAttribute("for", "density");
  const select = /** @type {HTMLSelectElement} */ (element("select"));
  select.id = "density";
  select.add(new Option("Comfortable", "comfortable"));
  select.add(new Option("Compact", "compact"));
  select.value = saved.density;
  const submit = /** @type {HTMLButtonElement} */ (element("button", "primary", "Save preference"));
  const receipt = element("div", "receipt");
  receipt.setAttribute("role", "status");
  form.append(label, select, submit, receipt);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    submit.disabled = true;
    select.disabled = true;
    receipt.textContent = "Saving…";
    try {
      const action = extensions.actions.get("save-preference");
      if (!action) throw new Error("Missing preference action");
      preferences = await action.run({
        density: select.value === "compact" ? "compact" : "comfortable",
      });
      document.body.dataset.density = preferences.density;
      receipt.textContent = "Saved. This preview will remember your choice.";
    } catch {
      receipt.textContent = "Could not save. Try again when the preview is available.";
    } finally {
      submit.disabled = false;
      select.disabled = false;
    }
  });
  page.append(form);
  return page;
}

const extensions = registry([
  {
    screens: [
      { id: "overview", label: "Overview", render: overview },
      { id: "preferences", label: "Preferences", render: settings },
    ],
    sources: [{ id: "workspace-fixtures", read: async () => workspaces }],
    actions: [{ id: "save-preference", run: (value) => request("/api/preferences", "PUT", value) }],
  },
  marketing,
  buildStudio,
]);

/** @type {readonly import('./contracts.js').Workspace[]} */
let catalog = [];

/** @param {boolean} [reset] */
function render(reset = false) {
  const workspace = catalog.find((item) => item.id === workspaceSelect.value) ?? catalog[0];
  const oldProject = reset ? "" : projectSelect.value;
  projectSelect.replaceChildren(
    ...workspace.projects.map((item) => new Option(item.name, item.id)),
  );
  if (workspace.projects.some((item) => item.id === oldProject)) projectSelect.value = oldProject;
  projects.hidden = workspace.projects.length === 0;
  const project = workspace.projects.find((item) => item.id === projectSelect.value);
  const screen =
    extensions.screens.get(location.hash.slice(1)) ?? extensions.screens.get("overview");

  if (!screen) throw new Error("Missing preview screen");
  navigation.replaceChildren();
  for (const entry of extensions.screens.values()) {
    const link = /** @type {HTMLAnchorElement} */ (element("a", "", entry.label));
    link.href = "#" + entry.id;
    if (entry === screen) link.setAttribute("aria-current", "page");
    navigation.append(link);
  }
  document.body.dataset.density = preferences.density;
  main.replaceChildren(screen.render({ workspace, project, preferences }));
  if (loadFailed) {
    const notice = element(
      "div",
      "notice",
      "Preview preferences could not be loaded. Defaults are shown.",
    );
    notice.setAttribute("role", "alert");
    const actions = element("div");
    const recover = /** @type {HTMLButtonElement} */ (
      element("button", "", "Reset preview preferences")
    );
    recover.addEventListener("click", async () => {
      recover.disabled = true;
      try {
        preferences = await request("/api/preferences/reset", "POST", { density: "comfortable" });
        loadFailed = false;
        render();
        main.focus();
        status.textContent = "Preview preferences reset.";
      } catch {
        recover.disabled = false;
        status.textContent = "Reset failed. Restart the preview and try again.";
      }
    });
    actions.append(recover);
    notice.append(actions);
    main.prepend(notice);
  }
}

try {
  preferences = await request("/api/preferences");
} catch {
  loadFailed = true;
}
const source = extensions.sources.get("workspace-fixtures");
if (!source) throw new Error("Missing workspace data source");
catalog = await source.read();
for (const workspace of catalog) workspaceSelect.add(new Option(workspace.name, workspace.id));
workspaceSelect.addEventListener("change", () => render(true));
projectSelect.addEventListener("change", () => render());
window.addEventListener("hashchange", () => {
  render();
  main.focus();
});
render();
