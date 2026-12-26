import { element } from "../components.js";
import { atlas, icon, slate } from "./atlas.js";
import {
  channels,
  clock,
  count,
  duration,
  matches,
  money,
  movePost,
  products,
  rowsFor,
  seedMonth,
  sortRows,
  status,
  timeLabel,
  totals,
} from "./month.js";

const units = { shoots: "Shoots", cuts: "Cuts", posts: "Posts" };
const columns = {
  shoots: {
    title: "Source shoot",
    product: "Product",
    captured: "Recorded",
    cost: "Spend",
    stage: "Status",
  },
  cuts: { title: "Source shoot", cut: "Cut", product: "Product", stage: "Status" },
  posts: {
    title: "Source shoot",
    cut: "Cut",
    channel: "Channel",
    at: "Time · UTC",
    stage: "Status",
  },
};
const tag = (stage) => `<span class="mk-tag ${stage}">${stage}</span>`;
const button = (action, text, cls = "", attrs = "") =>
  `<button type="button" data-do="${action}" class="${cls}" ${attrs}>${text}</button>`;
const option = (value, label, active) =>
  `<option value="${value}" ${value === active ? "selected" : ""}>${label}</option>`;
const pressed = (on) => `aria-pressed="${on}"`;
const pageSize = 8;

function narrowMap(visible, { shoot, cut }, zoom) {
  const active = cut || shoot.cuts[0];
  if (zoom === "month")
    return products
      .map((p, i) => {
        const n = visible.filter((s) => s.product === p).length;
        return button(
          "product:" + i,
          `<span class="mk-sun ${p.tone}"></span>${p.name}<small>${count(n)} ${n === 1 ? "shoot" : "shoots"}</small>`,
          "",
          n ? pressed(shoot.product === p) : "disabled",
        );
      })
      .join("");
  if (zoom === "product")
    return shoot.product.campaigns
      .map((name, i) => {
        const n = visible.filter((s) => s.campaign === name).length;
        return button("campaign:" + products.indexOf(shoot.product) + "-" + i, name + " · " + n);
      })
      .join("");
  return (
    shoot.cuts
      .map((c, i) =>
        button("cut:" + i, c.name + tag(status({ shoot, cut: c })), "", pressed(active === c)),
      )
      .join("") +
    `<div>${active.posts.map((p, i) => button("post:" + i, icon(p.channel) + p.channel)).join("")}</div>`
  );
}

function inspector({ shoot, cut, post }, zoom, editing) {
  const stage = status({ shoot, cut, post });
  const title = post ? post.channel + " post" : cut ? cut.name : shoot.title;
  const intro = `<div class="mk-between"><b class="mk-kicker">${post ? "Destination" : cut ? "Edit" : "Raw shoot"} / ${cut?.id || shoot.id}</b>
      ${tag(stage)}</div>
    <div class="mk-image">${slate(shoot, "mk-sky")}<b>${cut ? "CUT" : "RAW"} · ${duration(cut?.seconds || shoot.seconds)}</b></div>
    <h2>${title}</h2>
    <div class="mk-path"><span class="${shoot.product.tone}">● ${shoot.product.name}</span> / ${shoot.campaign}</div>`;
  if (!cut)
    return (
      intro +
      `
    <div class="mk-meta"><span>${shoot.captured.slice(5).replace("-", "/")} · 4K</span>
    <span>${shoot.unused} unused takes</span><strong>${money(shoot.cost)}</strong></div>
    ${zoom !== "shoot" ? button("source", icon("zoom") + "Zoom to shoot", "primary mk-full") : ""}
    <h3>4 cuts · 12 posts</h3>${shoot.cuts
      .map((c, i) =>
        button(
          "cut:" + i,
          `<span>${c.name}<small>${duration(c.seconds)} · 3 channels</small></span>${tag(status({ shoot, cut: c }))}`,
          "mk-line",
        ),
      )
      .join("")}`
    );
  const origin = button("source", icon("back") + shoot.title, "mk-origin");
  const destinations = cut.posts
    .map((p, i) =>
      button(
        "post:" + i,
        `${icon(p.channel)}<span>${p.channel}<small>${timeLabel(p.at)} UTC</small></span>
    ${tag(status({ shoot, cut, post: p }))}`,
        "mk-line",
        pressed(post === p),
      ),
    )
    .join("");
  let controls = "";
  if (cut.hold) {
    const stalled = cut.hold === "Stalled";
    controls = `<div class="mk-hold ${cut.hold}"><strong>${stalled ? "Approval stalled · 72 h" : "Blocked · music rights"}</strong>
      <p>${
        stalled
          ? "The creative lead has not approved the edit. All three posts are on hold."
          : "The audio license is missing. All three posts need a cleared track."
      }</p>
      ${button("clear-hold", stalled ? "Simulate approval" : "Simulate track swap", "mk-full")}</div>`;
  } else if (post) {
    controls = `<div class="mk-when"><small>${stage === "Posted" ? "Posted" : "Scheduled"} · UTC</small><strong>${timeLabel(post.at)}</strong></div>`;
    if (stage === "Scheduled") {
      controls += editing
        ? `<form class="mk-move" novalidate>
        <label for="mk-time">New time · UTC</label>
        <input type="datetime-local" id="mk-time" required min="${clock}" max="2026-09-30T23:59" value="${post.at}" aria-describedby="mk-error">
        <div role="alert" id="mk-error"></div>
        <button class="primary" type="submit">Save simulated time</button>${button("cancel", "Cancel")}</form>`
        : button("move", icon("posting") + "Reschedule", "primary mk-full");
    }
  }
  return (
    intro +
    origin +
    (post ? button("cut:" + shoot.cuts.indexOf(cut), "↳ " + cut.name, "mk-origin") : "") +
    controls +
    `<h3>Three destinations</h3>${destinations}`
  );
}

function list(unit, rows, selected, page, field, direction) {
  const headers = Object.entries(columns[unit]);
  const start = page * pageSize;
  const head = headers
    .map(([key, label]) => {
      const order = field === key ? (direction === 1 ? "ascending" : "descending") : "none";
      return `<th scope="col" aria-sort="${order}">${button(
        "sort:" + key,
        label + (field === key ? (direction === 1 ? " ↑" : " ↓") : ""),
      )}</th>`;
    })
    .join("");
  const body = rows
    .slice(start, start + pageSize)
    .map((row, j) => {
      const { shoot, cut, post } = row;
      const data = {
        title: button(
          "row:" + (start + j),
          `<span class="${shoot.product.tone}">●</span> ${shoot.title}`,
        ),
        cut: cut?.name,
        product: shoot.product.name,
        channel: post?.channel,
        captured: shoot.captured.slice(5).replace("-", "/"),
        cost: money(shoot.cost),
        at: post && timeLabel(post.at),
        stage: tag(status(row)),
      };
      return `<tr data-do="row:${start + j}" ${selected === row ? 'aria-current="true"' : ""}>
      ${headers.map(([key]) => `<td>${data[key]}</td>`).join("")}</tr>`;
    })
    .join("");
  return `<div class="mk-scroll"><table aria-label="${units[unit]}"><thead><tr>${head}</tr></thead>
    <tbody>${body}</tbody></table></div><div class="mk-pages">
    <span>${count(start + 1)}–${count(Math.min(rows.length, start + pageSize))} of ${count(rows.length)}</span>
    ${button("prev", "Previous", "", page ? "" : "disabled")}
    ${button("next", "Next", "", start + pageSize < rows.length ? "" : "disabled")}</div>`;
}

/** @param {import('../contracts.js').ScreenContext} context */
function render({ preferences }) {
  const root = element("section", "marketing");
  let compact = preferences.density === "compact";
  let reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let month = seedMonth(),
    unit = "shoots",
    zoom = "month";
  let product,
    campaign,
    selected = { shoot: month[12] };
  let rows,
    page = 0,
    field = "id",
    direction = 1;
  let filter = "",
    query = "",
    channel = "",
    editing = false;
  let undo,
    receipt = "";

  // Only local fixture values enter the markup. Search input is assigned as a DOM property.
  root.innerHTML = `<header class="mk-head">
    <h1>Marketing</h1><span class="mk-sim">Simulation</span>
    <div role="tablist" aria-label="Marketing" class="mk-tabs">
    ${["Content", "Posting"]
      .map(
        (
          name,
        ) => `<button role="tab" id="mk-${name}" data-do="tab:${name}" aria-controls="mk-panel">
      ${icon(name.toLowerCase())}${name}</button>`,
      )
      .join("")}</div>
    <div class="mk-tools">
      <select aria-label="Month size" id="mk-size">
        <option value="30">Sep 2026 · 30 shoots</option>
        <option value="1000">Sep 2026 · 1,000 shoots</option>
      </select>
      ${button("motion", icon("motion") + "Reduce motion")}
      ${button("compact", icon("compact") + "Compact")}
    </div></header>
    <div id="mk-panel" role="tabpanel">
      <div class="mk-stats"></div>
      <div class="mk-feedback" role="status"></div>
      <div class="mk-grid">
        <div class="mk-left">
          <section class="mk-map"></section>
          <section class="mk-log">
            <div class="mk-find">
              <h2></h2>
              <label class="mk-input">${icon("search")}<input type="search" placeholder="Search this list" aria-label="Search this list"></label>
              <select aria-label="Filter by state" id="mk-filter"></select>
              <select aria-label="Filter by channel" id="mk-channel"></select>
            </div><div class="mk-table"></div>
          </section>
        </div>
        <aside class="mk-inspect" aria-label="Inspector" tabindex="-1"></aside>
      </div>
    </div>
    <p class="mk-foot">Fictional studio · Sep 12, 2026 at 12:00 UTC · No connected accounts or charges. Changes reset on exit or when switching samples.</p>`;
  const find = (selector) => root.querySelector(selector);
  const search = find("input[type=search]");
  const map = find(".mk-map");
  const inspect = find(".mk-inspect");
  const action = (name) =>
    [...root.querySelectorAll(`[data-do="${name}"]`)].find((node) => node.getClientRects().length);

  function reset(next = unit) {
    unit = next;
    field = unit === "posts" ? "at" : "id";
    filter = query = channel = "";
    product = campaign = undefined;
    search.value = "";
    direction = 1;
    zoom = "month";
  }

  function drill(shoot, cut, post) {
    reset(post ? "posts" : cut ? "cuts" : "shoots");
    zoom = "shoot";
    selected = { shoot, cut, post };
  }

  function update(focus = "", gotoPage = false) {
    const posting = unit === "posts";
    root.classList.toggle("mk-compact", compact);
    for (const tab of root.querySelectorAll("[role=tab]")) {
      const active = tab.id === (posting ? "mk-Posting" : "mk-Content");
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
      if (active) find("#mk-panel").setAttribute("aria-labelledby", tab.id);
    }
    find('[data-do="motion"]').setAttribute("aria-pressed", String(reduced));
    find('[data-do="compact"]').setAttribute("aria-pressed", String(compact));
    const stats = totals(month);
    const names = {
      ...units,
      Stalled: "Stalled approvals",
      Blocked: "Blocked cuts",
      unused: "Unused takes",
    };
    find(".mk-stats").innerHTML =
      Object.entries(names)
        .map(([key, label]) =>
          button(
            "metric:" + key,
            `<strong>${count(stats[key])}</strong>${label}`,
            key,
            pressed(key === (filter === "Unused" ? "unused" : filter || unit)),
          ),
        )
        .join("") + `<span><strong>${money(stats.spend)}</strong>Mock spend</span>`;
    find(".mk-feedback").innerHTML = receipt ? receipt + (undo ? button("undo", "Undo") : "") : "";

    const eligible = month.filter(
      (s) => (!product || s.product === product) && (!campaign || s.campaign === campaign),
    );
    rows = sortRows(
      rowsFor(eligible, unit).filter(
        (row) => (!channel || row.post.channel === channel) && matches(row, filter, query),
      ),
      field,
      direction,
    );
    const match =
      selected &&
      rows.find(
        (r) =>
          r.shoot === selected.shoot &&
          (!r.cut || r.cut === selected.cut) &&
          (!r.post || r.post === selected.post),
      );
    selected = gotoPage ? rows[page * pageSize] : match || rows[0];
    page = Math.max(0, Math.floor(rows.indexOf(selected) / pageSize));
    const visible = [...new Set(rows.map((r) => r.shoot))];
    const labels = { month: "Month", product: product?.name, shoot: selected?.shoot.title };
    const trail =
      zoom === "month" && !filter && !channel && !query
        ? "<b>Product orbits</b>"
        : button("month", icon("back") + "Month") +
          (zoom !== "month" ? `<b>${labels[zoom] || ""}</b>` : "") +
          (campaign ? ` / ${campaign}` : "");
    map.innerHTML = selected
      ? `<div class="mk-between mk-top"><div>${trail}</div>
      ${
        zoom !== "shoot"
          ? button("source", icon("zoom") + "Zoom to " + selected.shoot.id)
          : button(
              "product:" + products.indexOf(selected.shoot.product),
              selected.shoot.product.name + " ↗",
            )
      }</div>
      <div class="mk-scroll">${atlas(rows, selected, zoom, !reduced)}</div>
      <div class="mk-narrow">${narrowMap(visible, selected, zoom)}</div>
      <div class="mk-key">${
        zoom === "month"
          ? "<span>☀ Product</span><span>◯ Campaign</span><span>◉ Shoot</span><span>╌➤ Cut</span>"
          : zoom === "product"
            ? "<span>Choose a campaign or shoot · full selection in list</span>"
            : "<span>Raw shoot</span>→<span>Cut</span>→<span>Post · UTC</span>"
      }
        <span class="Stalled">● Stalled</span><span class="Blocked">● Blocked</span></div>`
      : `<div class="mk-empty"><h2>No matches</h2><p>Try a different title, state or channel.</p>
        ${button("month", "Clear filters", "primary")}</div>`;
    inspect.innerHTML = selected
      ? inspector(selected, zoom, editing)
      : "<p>Select a result to see its details.</p>";
    find(".mk-find h2").textContent = units[unit] + " · " + count(rows.length);
    find("#mk-filter").innerHTML =
      option("", "All states", filter) +
      ["Stalled", "Blocked", "Scheduled", "Posted", ...(unit === "shoots" ? ["Unused"] : [])]
        .map((s) => option(s, s, filter))
        .join("");
    find("#mk-channel").hidden = !posting;
    find("#mk-channel").innerHTML =
      option("", "All channels", channel) + channels.map((c) => option(c, c, channel)).join("");
    find(".mk-table").innerHTML = selected
      ? list(unit, rows, selected, page, field, direction)
      : "";
    if (focus === "inspector") inspect.focus();
    else if (focus === "time") find("#mk-time").focus();
    else if (focus) (action(focus) || inspect).focus({ preventScroll: true });
    if (["month", "inspector"].includes(focus) && !matchMedia("(max-width: 1060px)").matches) {
      map.scrollIntoView({ block: "nearest" });
    }
  }

  function choose(key) {
    const [cmd, value] = key.split(":");
    const { shoot, cut, post } = selected || {};
    const currentCut = cut || shoot?.cuts[0];
    editing = false;
    let focus = key;
    switch (cmd) {
      case "compact":
        compact = !compact;
        break;
      case "motion":
        reduced = !reduced;
        break;
      case "tab":
        reset(value === "Posting" ? "posts" : "shoots");
        if (shoot && unit === "posts") drill(shoot, currentCut, post || currentCut.posts[0]);
        break;
      case "month":
        reset();
        break;
      case "metric":
        reset(value in units ? value : value === "unused" ? "shoots" : "cuts");
        if (!(value in units)) filter = value === "unused" ? "Unused" : value;
        selected = undefined;
        break;
      case "product":
      case "campaign": {
        const [i, c] = value.split("-");
        reset("shoots");
        product = products[i];
        campaign = product.campaigns[c];
        zoom = "product";
        focus = "month";
        break;
      }
      case "shoot":
        drill(month.find((s) => s.id === value));
        focus = "month";
        break;
      case "source":
        drill(shoot);
        focus = "month";
        break;
      case "cut":
        drill(shoot, shoot.cuts[value]);
        break;
      case "post":
        drill(shoot, currentCut, currentCut.posts[value]);
        focus = "inspector";
        break;
      case "channel":
        reset("posts");
        channel = channels[value];
        selected = { shoot, cut: currentCut, post: currentCut.posts[value] };
        break;
      case "sort":
        direction = field === value ? -direction : 1;
        field = value;
        selected = undefined;
        break;
      case "prev":
        page--;
        break;
      case "next":
        page++;
        break;
      case "row":
        selected = rows[value];
        zoom = "shoot";
        focus = "inspector";
        break;
      case "move":
        editing = true;
        focus = "time";
        break;
      case "cancel":
        focus = "move";
        break;
      case "clear-hold": {
        const original = cut.hold;
        undo = () => {
          cut.hold = original;
          drill(shoot, cut, post);
        };
        cut.hold = "";
        receipt = `${cut.name} · Simulated ${original === "Stalled" ? "approval" : "track swap"}. Three posts scheduled.`;
        drill(shoot, cut, post);
        focus = "inspector";
        break;
      }
      case "undo":
        undo();
        undo = undefined;
        receipt = "Simulation restored.";
        focus = "inspector";
        break;
    }
    update(focus, cmd === "next" || cmd === "prev");
  }

  root.addEventListener("click", (event) => {
    const target = event.target.closest("[data-do]");
    if (target && !target.disabled) choose(target.dataset.do);
  });
  root.addEventListener("keydown", (event) => {
    if (event.target.matches(".mk-target") && ["Enter", " "].includes(event.key)) {
      event.preventDefault();
      choose(event.target.dataset.do);
    }
    if (
      event.target.matches("[role=tab]") &&
      ["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
    ) {
      event.preventDefault();
      const posting = event.key === "End" || (event.key !== "Home" && unit !== "posts");
      choose(posting ? "tab:Posting" : "tab:Content");
    }
    if (event.key === "Escape" && editing) choose("cancel");
  });
  search.addEventListener("input", () => {
    query = search.value;
    if (zoom === "shoot") zoom = "month";
    editing = false;
    update();
  });
  root.addEventListener("change", (event) => {
    const { id, value } = event.target;
    if (id === "mk-size") {
      month = seedMonth(Number(value));
      selected = { shoot: month[12] };
      undo = undefined;
      receipt = "";
      reset("shoots");
    } else if (id === "mk-filter") {
      filter = value;
      if (unit === "shoots" && ["Stalled", "Blocked"].includes(filter)) {
        unit = "cuts";
        field = "id";
        direction = 1;
      }
    } else if (id === "mk-channel") channel = value;
    else return;
    editing = false;
    update();
  });
  root.addEventListener("submit", (event) => {
    event.preventDefault();
    const input = find("#mk-time");
    const { shoot, cut, post } = selected;
    const previous = post.at;
    const error = movePost(month, selected, input.value);
    if (error) {
      find("#mk-error").textContent = error;
      input.setAttribute("aria-invalid", "true");
      input.focus();
      return;
    }
    undo = () => {
      post.at = previous;
      drill(shoot, cut, post);
    };
    receipt = `${cut.id} · ${post.channel} moved from ${timeLabel(previous)} to ${timeLabel(post.at)} UTC. Simulation only.`;
    editing = false;
    drill(shoot, cut, post);
    update("inspector");
  });
  update();
  return root;
}

/** @type {import('../contracts.js').Extension} */
export const marketing = { screens: [{ id: "marketing", label: "Marketing", render }] };
