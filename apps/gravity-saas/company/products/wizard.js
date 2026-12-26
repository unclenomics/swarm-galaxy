const root = document.querySelector("#product-setup");
const base = root.dataset.url;
const steps = ["Product", "Repositories", "Machines", "Delivery", "Review"];
const collections = ["aliases", "machines", "repositories", "pools", "destinations", "environments"];

const titles = {
  aliases: "Path alias", machines: "Machine", repositories: "Repository",
  pools: "Resource pool", destinations: "Destination", environments: "Environment",
};
const defaults = {
  aliases: {}, machines: {}, repositories: { alias: null, ref: "" },
  pools: { slots: 1 }, destinations: { kind: "review" },
  environments: { machine: null, pool: null, destination: null, overridePool: null,
    overrideDestination: null, overrideRef: "" },
};

let products = [];
let draft;
let step = 0;
let dirty = false;
let notice = "";
let error = "";
let busy = false;
let issues;
let previewed = false;

function node(tag, text, className) {
  const item = document.createElement(tag);
  if (text) item.textContent = text;
  if (className) item.className = className;
  return item;
}

function button(text, action, primary = false) {
  const item = node("button", text, primary ? "primary" : "");
  item.type = "button";
  item.disabled = busy;
  item.addEventListener("click", action);
  return item;
}

function field(title, value, write, options) {
  const label = node("label", "", "setup-field");
  const input = node(options ? "select" : "input");
  if (options) {
    for (const [id, name] of options) input.add(new Option(name, id ?? ""));
  } else {
    input.maxLength = title.startsWith("Path for") ? 180 : title.includes("ref") ? 120 : 72;
  }
  input.value = value ?? "";
  input.addEventListener(options ? "change" : "input", () => {
    write(input.value);
    dirty = true;
    issues = undefined;
  });
  label.append(node("span", title), input);
  return label;
}

function blank(kind) {
  const settings = { workspace: "", name: "", campaign: "", kind, bindings: [] };
  for (const collection of collections) settings[collection] = [];
  return {settings};
}

function template(kind) {
  const entry = blank(kind);
  const data = entry.settings;
  data.machines.push({id: 1, name: "Workstation"});
  data.pools.push({id: 1, name: "Local pool", slots: 1});
  data.destinations.push({id: 1, name: "Local review", kind: "review"});
  data.environments.push({id: 1, name: "Preview", ...defaults.environments,
    machine: 1, pool: 1, destination: 1});
  if (kind === "code") {
    data.aliases.push({id: 1, name: "Source"});
    data.repositories.push({id: 1, name: "Application", alias: 1, ref: ""});
  } else {
    data.aliases.push({id: 1, name: "Media library"});
  }
  return entry;
}

function visit(next) {
  step = next;
  render();
  root.querySelector("[data-step-title]")?.focus();
  if (step === 4) validate();
}

function open(entry) {
  if (busy) return;
  if (dirty && !window.confirm("Discard unsaved product changes?")) return;
  draft = entry ? structuredClone(entry) : undefined;
  dirty = false;
  issues = undefined;
  previewed = false;
  notice = "";
  error = "";
  visit(0);
}

function add(collection) {
  const rows = draft.settings[collection];
  rows.push({id: Math.max(0, ...rows.map((row) => row.id)) + 1, name: "", ...defaults[collection]});
  changed();
}

function remove(collection, id) {
  const data = draft.settings;
  data[collection] = data[collection].filter((row) => row.id !== id);
  if (collection === "aliases" || collection === "machines") {
    const key = collection === "aliases" ? "alias" : "machine";
    data.bindings = data.bindings.filter((row) => row[key] !== id);
  }
  changed();
}

function changed() {
  dirty = true;
  issues = undefined;
  render();
}

function section(title, detail) {
  const box = node("section", "", "panel setup-section");
  const heading = node("h2", title);
  heading.dataset.stepTitle = "";
  heading.tabIndex = -1;
  box.append(heading);
  if (detail) box.append(node("p", detail));
  return box;
}

function actions(...children) {
  const row = node("div", "", "setup-actions");
  row.append(...children);
  return row;
}

function rows(collection, body = () => []) {
  const data = draft.settings;
  const title = titles[collection];
  const group = node("fieldset", "", "setup-group");
  group.append(node("legend", {
    aliases: "Path aliases", machines: "Machines", repositories: "Repositories",
    pools: "Resource pools", destinations: "Destinations", environments: "Environments",
  }[collection]));
  for (const [index, row] of data[collection].entries()) {
    const card = node("fieldset", "", "setup-row");
    const name = title + " " + (index + 1);
    card.append(node("legend", name));
    const grid = node("div", "", "setup-fields");
    grid.append(field(name + " name", row.name, (value) => {
      row.name = value;
      for (const select of root.querySelectorAll('select[data-collection="' + collection + '"]')) {
        const option = [...select.options].find((choice) => Number(choice.value) === row.id);
        if (option) option.textContent = value || name;
      }
      if (collection === "machines") {
        const legend = root.querySelector('[data-binding-machine="' + row.id + '"]');
        if (legend) legend.textContent = value || name;
      }
    }), ...body(row, name));
    card.append(grid, button("Remove " + name.toLowerCase(), () => remove(collection, row.id)));
    group.append(card);
  }
  if (data[collection].length < 8) {
    group.append(button("Add " + title.toLowerCase(), () => {
      add(collection);
      const label = title + " " + draft.settings[collection].length + " name";
      [...root.querySelectorAll(".setup-field")].find((item) => item.textContent === label)
        ?.querySelector("input")?.focus();
    }));
  }
  return group;
}

function pick(row, key, title, collection, empty = "Choose…") {
  const options = draft.settings[collection].map((entry, index) =>
    [entry.id, entry.name || titles[collection] + " " + (index + 1)]);
  const value = options.some(([id]) => row[key] === id) ? row[key] : null;
  const label = field(title, value, (next) => row[key] = next ? Number(next) : null,
    [[null, empty], ...options]);
  label.querySelector("select").dataset.collection = collection;
  return label;
}

function identity() {
  const data = draft.settings;
  const box = section("Name the product", "A company owns the data. A workspace groups products. A campaign is an optional initiative within this product.");
  const grid = node("div", "", "setup-fields");
  grid.append(
    field("Workspace name", data.workspace, (value) => data.workspace = value),
    field("Product name", data.name, (value) => data.name = value),
    field("Campaign name (optional)", data.campaign, (value) => data.campaign = value),
  );
  box.append(node("p", data.kind === "code" ? "Code product" : "Media-only product", "eyeline"), grid);
  return box;
}

function repositories() {
  const box = section("Repositories and source refs",
    "Give each checkout a path alias. Machines can resolve the same alias to different local folders.");
  if (draft.settings.kind === "media") {
    const media = section("Media folders", "Give each media folder a path alias, then enter its location on the Machines step.");
    media.append(rows("aliases"));
    return media;
  }
  box.append(rows("aliases"), rows("repositories", (row, name) => [
    pick(row, "alias", name + " path alias", "aliases"),
    field(name + " source ref", row.ref, (value) => row.ref = value),
  ]));
  return box;
}

function machines() {
  const data = draft.settings;
  const box = section("Machine bindings", "Enter each checkout folder as it appears on that machine. Paths are saved here and removed from portable copies.");
  box.append(rows("machines"));
  if (!data.aliases.length) return box;
  const matrix = node("div", "", "setup-bindings");
  for (const machine of data.machines) {
    const card = node("fieldset", "", "setup-row");
    const legend = node("legend", machine.name || "Unnamed machine");
    legend.dataset.bindingMachine = machine.id;
    card.append(legend);
    const grid = node("div", "", "setup-fields");
    for (const alias of data.aliases) {
      const match = (binding) => binding.machine === machine.id && binding.alias === alias.id;
      const saved = data.bindings.find(match);
      grid.append(field("Path for " + alias.name, saved?.path, (path) => {
        const binding = data.bindings.find(match);
        if (binding) binding.path = path;
        else data.bindings.push({machine: machine.id, alias: alias.id, path});
      }));
    }
    card.append(grid);
    matrix.append(card);
  }
  box.append(matrix);
  return box;
}

function delivery() {
  const box = section("Environments and delivery", "Choose where each environment belongs and how it is configured. These are settings only.");
  box.append(
    rows("pools", (row, name) => [
      field(name + " slots", row.slots, (value) => row.slots = Number(value)),
    ]),
    rows("destinations", (row, name) => [
      field(name + " type", row.kind, (value) => row.kind = value,
        [["review", "Review"], ["archive", "Archive"]]),
    ]),
    rows("environments", (row, name) => [
      pick(row, "machine", name + " machine", "machines"),
      pick(row, "pool", name + " pool", "pools"),
      pick(row, "destination", name + " destination", "destinations"),
      pick(row, "overridePool", name + " product pool override", "pools", "Use environment pool"),
      pick(row, "overrideDestination", name + " product destination override", "destinations",
        "Use environment destination"),
      ...(draft.settings.kind === "code" ? [
        field(name + " product source ref override", row.overrideRef, (value) => row.overrideRef = value),
      ] : []),
    ]),
  );
  return box;
}

function review() {
  const data = draft.settings;
  const box = section("Review product settings", "Check your setup before saving. You can save an incomplete setup and repair it later.");
  const summary = node("div", "", "setup-summary");
  summary.append(node("strong", data.name || "Unnamed product"),
    node("p", [root.dataset.company, data.workspace, data.campaign].filter(Boolean).join(" / ")),
    node("p", data.repositories.length + " repositories · " + data.machines.length
      + " machines · " + data.environments.length + " environments"));
  box.append(summary);
  if (issues?.length) {
    const openIssues = node("div", "", "setup-issues");
    openIssues.append(node("strong", "Setup needs attention"));
    for (const issue of issues) {
      const row = node("div", "", "setup-issue");
      row.append(node("span", issue.message), button("Edit " + steps[issue.step].toLowerCase(), () => visit(issue.step)));
      openIssues.append(row);
    }
    box.append(openIssues);
  } else if (issues) {
    box.append(node("p", "Setup is complete. All configured checkouts have a path.", "setup-ready"));
  }
  if (previewed) {
    const routes = node("ul", "", "setup-routes");
    for (const env of data.environments) {
      const name = (collection, id) => data[collection].find((row) => row.id === id)?.name ?? "Unassigned";
      routes.append(node("li", env.name + " · " + name("machines", env.machine) + " · "
        + name("pools", env.overridePool ?? env.pool) + " · "
        + name("destinations", env.overrideDestination ?? env.destination)
        + (env.overrideRef ? " · " + env.overrideRef : "")));
    }
    box.append(routes);
  }
  box.append(actions(button("Validate again", validate),
    button(issues?.length ? "Save incomplete setup" : "Save product", () => mutate("save"), true)));
  return box;
}

function mainView() {
  const box = section("Set up a product", "Choose a template or start with a settings file from another company.");
  const grid = node("div", "", "setup-templates");
  for (const [kind, title, detail] of [
    ["code", "Code product", "Source repositories, machine checkouts and environments."],
    ["media", "Media-only product", "Review and archive settings without source repositories."],
  ]) {
    const card = node("div", "", "setup-summary");
    card.append(node("h3", title), node("p", detail),
      button("Start " + title.toLowerCase(), () => open(template(kind)), kind === "code"));
    grid.append(card);
  }
  const upload = node("input");
  upload.type = "file";
  upload.accept = "application/json,.json";
  upload.className = "sr-only";
  upload.tabIndex = -1;
  const choose = button("Import settings file", () => upload.click());
  upload.addEventListener("change", async () => {
    const file = upload.files[0];
    if (!file) return;
    if (file.size > 24_000) {
      error = "Choose a portable settings file under 24 KB.";
      render();
      return;
    }
    try {
      await mutate("import", await file.text());
    } catch {
      error = "Could not read the settings file.";
      render();
    }
  });
  box.append(grid, actions(choose, upload), node("p", "Imports create a new product with generic labels. Add your own refs and paths before using the setup."));
  return box;
}

function render() {
  const head = node("header", "", "page-heading setup-heading");
  head.append(node("p", root.dataset.company + " / Workspace settings", "eyeline"),
    node("h1", "Product setup"),
    node("p", "Configure products, machine paths and environments for this company."));
  const side = node("aside", "", "panel setup-catalog");
  side.setAttribute("aria-label", "Saved products");
  side.append(node("h2", "Saved products"));
  const workspaces = new Map();
  for (const entry of products) {
    const {workspace} = entry.settings;
    if (!workspaces.has(workspace)) workspaces.set(workspace, []);
    workspaces.get(workspace).push(entry);
  }
  for (const [workspace, entries] of workspaces) {
    const group = node("div", "", "setup-saved");
    group.append(node("h3", workspace));
    for (const entry of entries) {
      const link = button(entry.settings.name, () => open(entry));
      if (draft?.id === entry.id) link.setAttribute("aria-pressed", "true");
      group.append(link);
    }
    side.append(group);
  }
  if (!products.length) side.append(node("p", "No products saved yet."));
  side.append(button("New or import", () => open()));
  if (draft?.id) {
    const download = node("a", "Export portable settings");
    download.href = base + "/" + draft.id + "/export";
    side.append(download, button("Duplicate portable setup", () => {
      if (!dirty || window.confirm("Duplicate the last saved settings and discard unsaved changes?")) {
        mutate("duplicate");
      }
    }), node("p", "Copies keep the layout and replace private names, refs and machine paths."));
  }
  const work = node("div", "", "setup-work");
  if (draft) {
    const tabs = node("nav", "", "setup-steps");
    tabs.setAttribute("aria-label", "Setup steps");
    for (const [index, title] of steps.entries()) {
      const tab = button(index === 1 && draft.settings.kind === "media" ? "Media folders" : title,
        () => visit(index));
      if (step === index) tab.setAttribute("aria-current", "step");
      tabs.append(tab);
    }
    work.append(tabs);
  }
  if (notice) {
    const message = node("div", notice, "setup-ready");
    message.setAttribute("role", "status");
    work.append(message);
  }
  if (error) {
    const message = node("div", error, "notice");
    message.setAttribute("role", "alert");
    work.append(message);
  }
  const pane = draft ? [identity, repositories, machines, delivery, review][step]() : mainView();
  if (draft) pane.append(actions(
    ...(step > 0 ? [button("Back", () => visit(step - 1))] : []),
    ...(step < 4 ? [button(step === 3 ? "Preview setup" : "Continue", () => visit(step + 1), true)] : []),
  ));
  work.append(pane);
  const layout = node("div", "", "setup-layout");
  layout.append(work, side);
  root.replaceChildren(head, layout);
}

async function request(action, settings) {
  const body = new URLSearchParams({csrf: root.dataset.csrf, action});
  if (settings !== undefined) body.set("settings", settings);
  if (draft?.id) {
    body.set("id", draft.id);
    body.set("revision", draft.revision);
  }
  const response = await fetch(base + "/data", {method: "POST", body});
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Settings could not be saved. Try again.");
  return data;
}

async function validate() {
  if (busy) return;
  error = "";
  busy = true;
  render();
  try {
    const result = await request("validate", JSON.stringify(draft.settings));
    issues = result.issues;
    previewed = true;
  } catch (failure) {
    error = failure.message;
    issues = undefined;
    previewed = false;
  } finally {
    busy = false;
    render();
    root.querySelector("[data-step-title]")?.focus();
  }
}

async function mutate(action, imported) {
  if (busy) return;
  error = "";
  notice = "";
  busy = true;
  render();
  try {
    const entry = await request(action, imported ?? (draft && JSON.stringify(draft.settings)));
    const {issues: results, ...saved} = entry;
    products = [...products.filter((old) => old.id !== saved.id), saved];
    draft = structuredClone(saved);
    issues = results;
    step = 4;
    dirty = false;
    previewed = true;
    notice = {
      save: "Product settings saved.",
      import: "Imported as a new product in " + root.dataset.company + ".",
      duplicate: "A portable copy was added to " + root.dataset.company + ".",
    }[action];
  } catch (failure) {
    error = failure.message;
  } finally {
    busy = false;
    render();
    root.querySelector("[data-step-title]")?.focus();
  }
}

try {
  const response = await fetch(base + "/data");
  if (!response.ok) throw new Error();
  products = await response.json();
  render();
} catch {
  const alert = node("p", "Product settings are unavailable. Reload this page to try again.", "notice");
  alert.setAttribute("role", "alert");
  root.append(alert);
}
