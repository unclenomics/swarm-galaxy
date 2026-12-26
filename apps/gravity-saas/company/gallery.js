const gallery = document.querySelector("#gallery");

if (gallery) {
  const message = document.querySelector("#gallery-message");
  const uploadMessage = document.querySelector("#upload-message");
  const csrf = gallery.dataset.csrf;
  const uploads = gallery.dataset.upload;
  const pause = document.querySelector("#pause-upload");
  let paused = false;
  let uploading = false;

  function report(target, text, focus = false) {
    target.textContent = text;
    target.hidden = false;
    if (focus) target.focus();
  }

  async function post(url, body = new FormData()) {
    body.set("csrf", csrf);
    const response = await fetch(url, { method: "POST", body, headers: { Accept: "application/json" } });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "The request could not be saved. Reload and try again.");
    return result;
  }

  for (const form of gallery.querySelectorAll("form[data-json]")) {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      try {
        await post(form.action, new FormData(form, event.submitter));
        location.reload();
      } catch (error) {
        report(message, error.message, true);
      }
    });
  }

  const frames = [...gallery.querySelectorAll("[data-evidence]")];
  const focused = frames.findIndex((frame) => frame.getAttribute("aria-current") === "true");
  if (frames[focused]) {
    const frame = frames[focused];
    const strip = frame.parentElement;
    strip.scrollLeft = frame.offsetLeft - strip.offsetLeft - 12;
  }
  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey ||
        event.target.closest("input, textarea, select, button, video, .media-scroll, [contenteditable]")) return;
    const direction = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (direction && frames[focused + direction]) {
      event.preventDefault();
      location.assign(frames[focused + direction].href);
    }
  });

  const zoom = document.querySelector("#zoom");
  zoom?.addEventListener("click", () => {
    const expanded = gallery.classList.toggle("zoomed");
    zoom.textContent = expanded ? "Fit images" : "Zoom in";
    zoom.setAttribute("aria-pressed", String(expanded));
  });

  function position(pin, x, y) {
    pin.style.left = x + "%";
    pin.style.top = y + "%";
  }

  for (const pin of gallery.querySelectorAll(".image-pin[data-x]")) {
    position(pin, pin.dataset.x, pin.dataset.y);
  }

  const pinMode = document.querySelector("#pin-mode");
  const pinForm = document.querySelector("#pin-form");
  if (pinMode && pinForm) {
    const draft = document.querySelector(".pin-draft");
    const surface = draft.closest(".pin-surface");
    function updateDraft() {
      position(draft, pinForm.elements.x.value, pinForm.elements.y.value);
    }
    pinMode.addEventListener("click", () => {
      const show = pinForm.hidden;
      pinMode.setAttribute("aria-pressed", String(show));
      pinForm.hidden = draft.hidden = !show;
      surface.classList.toggle("placing", show);
      updateDraft();
      if (show) report(message, "Tap the screenshot to place a pin, or set its position in Discussion.");
      else message.hidden = true;
    });
    pinForm.addEventListener("input", updateDraft);
    surface.querySelector("img").addEventListener("click", (event) => {
      if (pinForm.hidden) return;
      const rect = event.target.getBoundingClientRect();
      pinForm.elements.x.value = (100 * (event.clientX - rect.left) / rect.width).toFixed(1);
      pinForm.elements.y.value = (100 * (event.clientY - rect.top) / rect.height).toFixed(1);
      updateDraft();
      pinForm.elements.comment.focus();
    });
  }

  const attachment = document.querySelector("#attach");
  document.querySelector(".attach-link")?.addEventListener("click", () => {
    attachment.open = true;
  });
  pause?.addEventListener("click", () => {
    paused = true;
    pause.disabled = true;
  });

  async function fingerprint(file) {
    const bytes = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    return Array.from(new Uint8Array(bytes), (value) => value.toString(16).padStart(2, "0")).join("");
  }

  async function sendFile(form) {
    if (uploading) return;
    const file = form.elements.file.files[0];
    if (!file) {
      report(uploadMessage, "Reselect the original file to resume.", true);
      return;
    }
    uploading = true;
    paused = false;
    form.querySelector('button[type="submit"], button.primary').disabled = true;
    let id = form.dataset.uploadId;
    try {
      const limit = form.elements.kind?.value === "clip" || id ? 40 : 12;
      if (!file.size || file.size > limit * 1024 ** 2) throw new Error("Choose a non-empty file within the attachment limit.");
      report(uploadMessage, "Checking file…");
      const data = new FormData(form);
      data.delete("file");
      data.set("size", file.size);
      data.set("base", gallery.dataset.base);
      data.set("digest", await fingerprint(file));
      const state = await post(id ? uploads + "/" + id + "/resume" : uploads, data);
      id = state.id;
      const route = uploads + "/" + id;
      let saved = state.received;
      pause.disabled = false;
      while (saved < file.size && !paused) {
        report(uploadMessage, "Uploading · " + Math.floor(100 * saved / file.size) + "% saved");
        const chunk = new FormData();
        chunk.set("offset", saved);
        chunk.set("chunk", file.slice(saved, saved + state.chunk), "part");
        saved = (await post(route + "/chunk", chunk)).received;
      }
      if (paused) {
        report(uploadMessage, "Upload paused. Reload this page, then reselect the same file to resume from " + saved.toLocaleString() + " saved bytes.", true);
      } else {
        const result = await post(route + "/finish");
        location.assign(result.url);
      }
    } catch (error) {
      const recovery = id ? " Reload to see saved bytes, then resume or discard the draft." : "";
      report(uploadMessage, error.message + recovery, true);
    } finally {
      uploading = false;
      pause.disabled = true;
      form.querySelector('button[type="submit"], button.primary').disabled = Boolean(id);
    }
  }

  for (const form of gallery.querySelectorAll("#upload-form, .upload-draft")) {
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void sendFile(form);
    });
    form.querySelector("[data-discard]")?.addEventListener("click", async () => {
      if (uploading) return;
      try {
        await post(uploads + "/" + form.dataset.uploadId + "/discard");
        location.reload();
      } catch (error) {
        report(uploadMessage, error.message, true);
      }
    });
  }
}
