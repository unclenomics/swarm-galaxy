export const lanes = ["Source", "Build", "Verify", "Package", "Delivery"];

// Sanitized descriptions from build-targets.json, film_queue.py, builds.py,
// build_package.py and release.py. These records contain no runnable commands.
export const blockLibrary = [
  { title: "Smoke test", type: "Test", engine: "Headless", minutes: 2, inputLabel: "Test suite", value: "Windows smoke", output: "Test receipt" },
];

const fixture = [
  { id: "source", title: "Pin source revisions", type: "Source", lane: 0, row: 0, engine: "Headless", minutes: 1, inputs: [], output: "Pinned revisions", script: "builds.py / source selection" },
  { id: "unity", title: "Build Battlepopes", type: "Unity", lane: 1, row: 0, engine: "Unity slot", minutes: 24, inputs: [{ label: "Revision", from: "source", choices: ["source"] }], output: "Battlepopes player", script: "build-targets.json / bpd" },
  { id: "powershell", title: "Build Slaynville: Delve", type: "PowerShell", lane: 1, row: 1, engine: "Windows headless", minutes: 12, inputs: [{ label: "Revision", from: "source", choices: ["source"] }], output: "Slaynville: Delve archive", script: "build-targets.json / svd" },
  { id: "package", title: "Assemble two games", type: "Join", lane: 3, row: 0, engine: "Headless", minutes: 6, inputs: [{ label: "Battlepopes player", from: "unity", choices: ["unity"] }, { label: "Slaynville: Delve archive", from: "", choices: ["powershell"] }], output: "Two-product package", script: "build_package.py / bundle" },
  { id: "approval", title: "Approve package", type: "Approval", lane: 3, row: 1, engine: "Manual", minutes: 0, inputs: [{ label: "Package", from: "package", choices: ["package"] }], output: "Approval receipt", script: "Prototype review gate" },
  { id: "upload", title: "Upload package", type: "Upload", lane: 4, row: 1, engine: "Headless", minutes: 4, inputs: [{ label: "Approval", from: "approval", choices: ["approval"] }], output: "Upload receipt", script: "release.py / upload" },
];

export const newWorkflow = () => structuredClone(fixture);

export function insertCheck(steps, block, build) {
  const id = "check-" + build.id;
  const check = {
    ...block, id, lane: 2, row: build.row,
    inputs: [{ label: "Build output", from: build.id, choices: [build.id] }],
  };
  const updated = steps.filter((step) => step.id !== id).concat(check);
  const join = updated.find((step) => step.id === "package");
  const inputs = join.inputs.filter((input) => !input.choices.includes(id));
  return updated.map((step) => step === join
    ? { ...step, inputs: [...inputs, { label: block.title + " · " + build.type, from: id, choices: [id] }] }
    : step);
}

export function setInput(steps, id, index, from) {
  return steps.map((step) => step.id === id ? {
    ...step,
    inputs: step.inputs.map((input, position) => position === index && (!from || input.choices.includes(from))
      ? { ...input, from }
      : input),
  } : step);
}

export function missingInputs(steps) {
  const known = new Set(steps.map((step) => step.id));
  return steps.flatMap((step) => [
    ...step.inputs.filter(({ from }) => !known.has(from)).map(({ label }) => ({ step: step.id, label })),
    ...(step.inputLabel && !step.value ? [{ step: step.id, label: step.inputLabel }] : []),
  ]);
}

export function executionOrder(steps) {
  return [...steps].sort((a, b) => a.lane - b.lane || a.row - b.row);
}

export function newRun(failUpload) {
  return { phase: "approval", failUpload, attempts: 0, receipt: [] };
}

export function advanceRun(run, steps, action) {
  if (action === "start" && run.phase === "approval" && run.receipt.length === 0) {
    return {
      ...run,
      receipt: executionOrder(steps).filter((step) => !["approval", "upload"].includes(step.id))
        .map((step) => ({ id: step.id, text: step.title + " · ready" })),
    };
  }
  if (action === "resume" && run.phase === "failed") {
    return {
      ...run, phase: "approval",
      receipt: [...run.receipt, { id: "package", text: "Packaging resumed · kept both build outputs" }],
    };
  }
  if (action === "approve" && run.phase === "approval" && run.receipt.length) {
    const attempts = run.attempts + 1;
    const failed = run.failUpload && attempts === 1;
    return {
      ...run, attempts, phase: failed ? "failed" : "delivered",
      receipt: [...run.receipt,
        { id: "approval", text: "Simulated approval accepted" },
        { id: "upload", text: failed ? "Upload failed · simulated timeout" : "Upload succeeded · simulated receipt" },
      ],
    };
  }
  return run;
}
