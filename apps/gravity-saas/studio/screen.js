import { element as el } from "../components.js";
import {
  advanceRun, blockLibrary, executionOrder, insertCheck, lanes, missingInputs,
  newRun, newWorkflow, setInput,
} from "./model.js";

const icons = { Source: "↳", Unity: "◇", PowerShell: "›_", Test: "✓", Script: "›_", Join: "⋈", Approval: "◎", Upload: "↑" };
const blockDrag = "application/x-gravity-block";
const outputDrag = "application/x-gravity-output";

function button(text, click, className = "") {
  const control = el("button", className, text);
  control.type = "button";
  control.addEventListener("click", click);
  return control;
}

function drawConnections(canvas, plane, nodes, steps, selected) {
  const width = plane.clientWidth;
  const height = plane.clientHeight;
  if (!width || !height) return;
  const scale = window.devicePixelRatio || 1;
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);
  for (const step of steps) {
    const target = nodes.get(step.id);
    const incoming = step.inputs.filter((input) => nodes.has(input.from));
    incoming.forEach(({ from }, index) => {
      const source = nodes.get(from);
      const producer = steps.find((item) => item.id === from);
      const vertical = producer.lane === step.lane;
      const x1 = source.offsetLeft + (vertical ? source.offsetWidth / 2 : source.offsetWidth);
      const y1 = source.offsetTop + (vertical ? source.offsetHeight : source.offsetHeight / 2);
      const x2 = target.offsetLeft + (vertical ? target.offsetWidth / 2 : 0);
      const y2 = target.offsetTop + (vertical ? 0 : target.offsetHeight * (index + 1) / (incoming.length + 1));
      const bend = (x2 - x1) * 0.5;
      const active = step.id === selected || from === selected;
      ctx.strokeStyle = active ? "#b7f29d" : "#769890";
      ctx.fillStyle = ctx.strokeStyle;
      ctx.lineWidth = active ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      if (vertical) ctx.lineTo(x2, y2);
      else if (step.lane - producer.lane > 1) {
        // Travel between rows when a link skips a lane so cards cannot cover it.
        const channel = producer.row === 0 ? source.offsetTop + source.offsetHeight + 8 : source.offsetTop - 8;
        ctx.lineTo(x1 + 8, y1);
        ctx.lineTo(x1 + 8, channel);
        ctx.lineTo(x2 - 8, channel);
        ctx.lineTo(x2 - 8, y2);
        ctx.lineTo(x2, y2);
      } else ctx.bezierCurveTo(x1 + bend, y1, x2 - bend, y2, x2, y2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x2, y2, 3.5, 0, 2 * Math.PI);
      ctx.fill();
    });
  }
}

function renderStudio({ preferences, workspace }) {
  const root = el("section", "studio");
  const title = el("h1", "", "Build Studio");
  const header = el("header", "studio-header");
  const identity = el("div");
  identity.append(el("div", "studio-kicker", "DEVSAAS / BUILD WORKFLOWS"), title);
  header.append(identity, el("span", "studio-tag", "Simulation only"));
  root.append(header);
  if (workspace.id !== "example") {
    root.append(el("p", "", "Choose Four-project example to try the sample workflow."));
    return root;
  }

  let steps = newWorkflow();
  let library = [...blockLibrary];
  let selected = "package";
  let blockIndex = 0;
  let layout = preferences.density === "compact" ? "list" : "canvas";
  let zoom = 100;
  let run = null;
  let failUpload = false;
  let notice = "";
  let scroll = 0;
  let graphObserver;
  const body = el("div", "studio-body");
  root.append(body);

  function refresh(nextFocus) {
    const focused = nextFocus ?? document.activeElement?.dataset.studioFocus;
    paint();
    if (focused) {
      const control = [...root.querySelectorAll("[data-studio-focus]")]
        .find((item) => item.dataset.studioFocus === focused);
      control?.focus({ preventScroll: true });
    }
  }

  function control(key, text, click, style) {
    const item = button(text, click, style);
    item.dataset.studioFocus = key;
    return item;
  }

  function edit(nextSteps, id, message) {
    steps = nextSteps;
    selected = id;
    run = null;
    notice = message;
    refresh();
  }

  function addCheck(index, target) {
    if (!library[index] || target?.lane !== 1) return;
    const block = library[index];
    edit(insertCheck(steps, block, target), "check-" + target.id, block.title + " added after " + target.title + ".");
  }

  function connect(target, from) {
    const index = target.inputs.findIndex((input) => input.choices.includes(from));
    if (index === -1) return;
    edit(setInput(steps, target.id, index, from), target.id, target.inputs[index].label + " connected.");
  }

  function libraryPanel() {
    const shelf = el("section", "studio-shelf");
    shelf.append(el("h3", "", "Reusable blocks"));
    library.forEach((block, index) => {
      const row = el("div", "studio-block");
      const item = control("block-" + index, block.title, () => {
        blockIndex = index;
        notice = "Choose a build to add " + block.title + ".";
        refresh();
      });
      item.draggable = true;
      item.setAttribute("aria-pressed", String(blockIndex === index));
      item.addEventListener("dragstart", ({ dataTransfer }) => {
        dataTransfer.setData(blockDrag, String(index));
        dataTransfer.effectAllowed = "copy";
      });
      row.append(item, el("span", "studio-note", block.version ? "v" + block.version : "Built-in"));
      shelf.append(row);
    });
    const selectedStep = steps.find((step) => step.id === selected);
    if (selectedStep.lane === 1) shelf.append(control("add-block", "Add after selected build", () => addCheck(blockIndex, selectedStep)));
    shelf.append(el("p", "studio-note", "Drag a block onto a build, or select a build to add it."));
    const details = el("details", "studio-script");
    details.append(el("summary", "", "Define a script block"));
    const form = el("form");
    const fields = [
      ["title", "Block name", "Check manifests"], ["script", "Script reference", "checks/manifests.ps1"],
      ["version", "Version", "1.0.0"], ["inputLabel", "Input name", "Manifest path"],
    ];
    for (const [key, label, placeholder] of fields) {
      const wrapper = el("label", "", label);
      const input = el("input");
      input.name = key;
      input.required = true;
      input.maxLength = 80;
      input.placeholder = placeholder;
      if (key === "version") input.pattern = "[0-9]+[.][0-9]+[.][0-9]+";
      wrapper.append(input);
      form.append(wrapper);
    }
    const submit = el("button", "", "Add to library");
    form.append(submit);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const fields = Object.fromEntries(new FormData(form));
      for (const input of form.querySelectorAll("input")) {
        if (!input.value.trim()) {
          input.value = "";
          input.reportValidity();
          return;
        }
      }
      const existing = library.some((block) => block.script === fields.script.trim() && block.version === fields.version);
      if (existing) {
        notice = "That script version is already in the library.";
        refresh("block-" + blockIndex);
        return;
      }
      library = [...library, {
        ...Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, value.trim()])),
        type: "Script", engine: "Headless", minutes: 2, value: "", output: "Script receipt",
      }];
      blockIndex = library.length - 1;
      notice = fields.title + " v" + fields.version + " added as simulation metadata.";
      refresh("block-" + blockIndex);
    });
    details.append(form);
    shelf.append(details);
    return shelf;
  }

  function inspector(step) {
    const pane = el("aside", "studio-inspector");
    pane.setAttribute("aria-label", "Step inspector");
    pane.append(el("div", "studio-kicker", "STEP INSPECTOR"), el("h3", "", step.title));
    pane.append(el("p", "studio-note", step.engine + (step.minutes ? " · ~" + step.minutes + " min" : " · waits for approval")));
    if (step.script) pane.append(el("p", "studio-reference", step.script + (step.version ? " · v" + step.version : "")));
    pane.append(el("h4", "", "Inputs"));
    if (!step.inputs.length) pane.append(el("p", "studio-note", "Starts from fixture revisions."));
    step.inputs.forEach((input, index) => {
      const label = el("label", input.from ? "" : "studio-warning", input.label);
      const pick = el("select");
      pick.dataset.studioFocus = "input-" + index;
      pick.add(new Option("Missing input", ""));
      for (const key of input.choices) {
        const producer = steps.find((item) => item.id === key);
        if (producer) pick.add(new Option(producer.title, key));
      }
      pick.value = input.from;
      pick.addEventListener("change", () => {
        edit(setInput(steps, step.id, index, pick.value), step.id,
          input.label + (pick.value ? " connected." : " disconnected. Simulation paused until repaired."));
      });
      label.append(pick);
      pane.append(label);
    });
    if (step.inputLabel) {
      const form = el("form", "studio-block-input");
      const setting = el("label", step.value ? "" : "studio-warning", step.inputLabel);
      const input = el("input");
      input.value = step.value;
      input.required = true;
      input.setAttribute("aria-invalid", String(!step.value));
      input.dataset.studioFocus = "script-input";
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        edit(steps.map((item) => item.id === step.id ? { ...item, value: input.value.trim() } : item),
          step.id, step.inputLabel + " updated.");
      });
      setting.append(input);
      form.append(setting, el("button", "", "Save input"));
      pane.append(form);
    }
    pane.append(el("h4", "", "Output"), el("div", "studio-output", step.output));
    if (step.id === "upload") pane.append(el("p", "studio-note", "If the upload fails, resume from packaging and keep both build outputs."));
    pane.append(libraryPanel());
    return pane;
  }

  function stepCard(step, issues) {
    const status = issues.some((issue) => issue.step === step.id) ? "Input missing"
      : step.id === "upload" && run?.phase === "failed" ? "Upload failed"
      : step.id === "upload" && run?.phase === "approval" ? "Waiting"
      : step.id === "approval" && run?.phase === "approval" ? "Awaiting approval"
      : run?.receipt.some((item) => item.id === step.id) ? "Ready" : "";
    const card = control("step-" + step.id, "", () => {
      selected = step.id;
      refresh();
    }, "studio-step");
    card.draggable = true;
    card.dataset.type = step.type;
    card.dataset.state = status;
    card.setAttribute("aria-pressed", String(step.id === selected));
    card.append(el("span", "studio-step-kind", icons[step.type] + "  " + step.type),
      el("strong", "", step.title), el("span", "studio-note", status || step.engine));
    card.addEventListener("dragstart", ({ dataTransfer }) => {
      dataTransfer.setData(outputDrag, step.id);
      dataTransfer.effectAllowed = "link";
    });
    card.addEventListener("dragover", (event) => {
      if (step.lane === 1 && event.dataTransfer.types.includes(blockDrag)) {
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }
      if (step.inputs.length && event.dataTransfer.types.includes(outputDrag)) {
        event.preventDefault();
        event.dataTransfer.dropEffect = "link";
      }
    });
    card.addEventListener("drop", (event) => {
      event.preventDefault();
      const block = event.dataTransfer.getData(blockDrag);
      if (block !== "") addCheck(Number(block), step);
      else connect(step, event.dataTransfer.getData(outputDrag));
    });
    return card;
  }

  function graph(issues) {
    const area = el("div", "studio-graph");
    if (layout === "list") {
      area.classList.add("studio-list");
      for (const [lane, name] of lanes.entries()) {
        const group = el("section");
        group.append(el("h3", "", name));
        for (const step of executionOrder(steps).filter((step) => step.lane === lane)) {
          group.append(stepCard(step, issues));
          const dependencies = step.inputs.map((input) =>
            steps.find((item) => item.id === input.from)?.title ?? "Missing " + input.label);
          if (dependencies.length) group.append(el("p", "studio-note", "From " + dependencies.join(" · ")));
        }
        area.append(group);
      }
      return area;
    }
    area.tabIndex = 0;
    area.setAttribute("aria-label", "Scrollable workflow canvas");
    const plane = el("div", "studio-plane");
    plane.style.setProperty("--zoom", zoom / 100);
    const canvas = el("canvas", "studio-connections");
    canvas.setAttribute("aria-hidden", "true");
    plane.append(canvas);
    for (const [lane, name] of lanes.entries()) {
      const heading = el("h3", "", name);
      heading.style.gridColumn = lane + 1;
      heading.style.gridRow = 1;
      plane.append(heading);
    }
    const nodes = new Map();
    for (const step of steps) {
      const card = stepCard(step, issues);
      card.style.gridColumn = step.lane + 1;
      card.style.gridRow = step.row + 2;
      nodes.set(step.id, card);
      plane.append(card);
    }
    const recovery = el("div", "studio-recovery");
    recovery.append(el("strong", "", "↶ Upload recovery"),
      el("span", "", "Resume from packaging"));
    if (run?.phase === "failed") recovery.classList.add("studio-warning");
    plane.append(recovery);
    area.append(plane);
    area.addEventListener("scroll", () => { if (area.isConnected) scroll = area.scrollLeft; });
    graphObserver = new ResizeObserver(() => {
      if (!plane.isConnected) {
        graphObserver?.disconnect();
        return;
      }
      drawConnections(canvas, plane, nodes, steps, selected);
    });
    graphObserver.observe(plane);
    requestAnimationFrame(() => { if (area.isConnected) area.scrollLeft = scroll; });
    return area;
  }

  function receipt() {
    const log = el("section", "studio-receipt");
    log.append(el("h3", "", "Simulation receipt"));
    if (!run) {
      log.append(el("p", "", "Run the connected workflow to see its approval and delivery steps here."));
      return log;
    }
    const entries = el("ol");
    for (const event of run.receipt) {
      entries.append(el("li", event.text.includes("failed") ? "studio-warning" : "", event.text));
    }
    log.append(entries);
    if (run.phase === "approval") log.append(control("approve", "Simulate approval", () => {
      run = advanceRun(run, steps, "approve");
      refresh(run.phase === "failed" ? "resume" : "reset-run");
    }, "primary"));
    if (run.phase === "failed") log.append(control("resume", "Resume from packaging", () => {
      run = advanceRun(run, steps, "resume");
      refresh("approve");
    }, "primary"));
    if (run.phase === "delivered") log.append(control("reset-run", "Clear receipt", () => {
      run = null;
      refresh("run");
    }));
    return log;
  }

  function paint() {
    graphObserver?.disconnect();
    const issues = missingInputs(steps);
    const toolbar = el("div", "studio-toolbar");
    const modes = el("div", "studio-modes");
    for (const [key, text] of [["canvas", "Canvas"], ["list", "Compact list"]]) {
      const mode = control(key, text, () => { layout = key; refresh(); });
      mode.setAttribute("aria-pressed", String(layout === key));
      modes.append(mode);
    }
    const zoomGroup = el("div", "studio-zoom");
    if (layout === "canvas") {
      const out = control("zoom-out", "−", () => { zoom = Math.max(75, zoom - 25); refresh(); });
      const inside = control("zoom-in", "+", () => { zoom = Math.min(150, zoom + 25); refresh(); });
      out.setAttribute("aria-label", "Zoom out");
      inside.setAttribute("aria-label", "Zoom in");
      zoomGroup.append(out, el("output", "", zoom + "%"), inside);
    }
    toolbar.append(modes, zoomGroup);
    const start = el("div", "studio-run");
    const toggle = el("label", "studio-toggle");
    const check = el("input");
    check.type = "checkbox";
    check.checked = failUpload;
    check.disabled = Boolean(run);
    check.addEventListener("change", () => { failUpload = check.checked; });
    toggle.append(check, " Simulate upload failure");
    const validate = el("div", issues.length ? "studio-warning" : "studio-ready",
      issues.length ? issues.length + (issues.length === 1 ? " input missing" : " inputs missing") : "Inputs ready");
    const runButton = control("run", "Run simulation", () => {
      run = advanceRun(newRun(failUpload), steps, "start");
      refresh("approve");
    }, "primary");
    runButton.disabled = issues.length > 0 || Boolean(run);
    start.append(validate, toggle, runButton);
    const context = el("div", "studio-context");
    context.append(el("div", "", "Private Windows package"), el("div", "studio-note", "Peak estimate · 1 Unity slot + 1 Windows headless slot"));
    const message = el("p", "studio-message", notice);
    message.setAttribute("role", "status");
    const workflow = el("div", "studio-workflow");
    workflow.append(graph(issues), start, message, receipt());
    const workspace = el("div", "studio-workspace");
    workspace.append(workflow, inspector(steps.find((step) => step.id === selected)));
    body.replaceChildren(context, toolbar, workspace);
  }

  paint();
  return root;
}

export const buildStudio = { screens: [{ id: "build-studio", label: "Build Studio", render: renderStudio }] };
