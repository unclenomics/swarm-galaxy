"""Exercise Build Studio against a disposable loopback preview and capture evidence."""

import argparse
from html import escape
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Thread

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from launch import Preview, Store


def prove(origin, output, video):
    shots = []
    errors = []
    external = []

    def capture(page, slug, caption, locator=None):
        filename = f"{len(shots) + 1:02}-{slug}.png"
        target = locator or page
        options = {"full_page": True} if locator is None else {}
        target.screenshot(path=output / filename, animations="disabled", **options)
        shots.append((filename, caption))
        if video:
            # Hold each verified state long enough to read it in the recording.
            page.wait_for_timeout(1800)

    with sync_playwright() as runner:
        browser = runner.chromium.launch(channel="chrome")
        context = browser.new_context(
            viewport={"width": 1512, "height": 1000},
            **({"record_video_dir": video, "record_video_size": {"width": 1440, "height": 952}} if video else {}),
        )

        def allow_fixture(route):
            if route.request.url.startswith(origin + "/"):
                route.continue_()
            else:
                external.append(route.request.url)
                route.abort()

        context.route("**/*", allow_fixture)
        page = context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(origin + "/")
        page.get_by_role("link", name="Build Studio").click()
        expect(page.get_by_text("Choose Four-project example")).to_be_visible()
        expect(page.get_by_role("button", name="Run simulation")).to_have_count(0)
        page.get_by_label("Workspace", exact=True).select_option("example")

        def step(name):
            return page.get_by_role("button", name=name, exact=False).and_(page.locator(".studio-step"))

        run = page.get_by_role("button", name="Run simulation")
        inspector = page.get_by_role("complementary", name="Step inspector")
        receipt = page.locator(".studio-receipt")
        expect(run).to_be_disabled()
        capture(page, "wide-canvas", "The wide canvas shows the split from shared source revisions into a Unity build and a PowerShell build. The package is waiting for a second input.")

        step("Build Battlepopes").click()
        capture(page, "unity-inspector", "The Unity step names its input, output, estimated run time, and machine slot.")
        page.get_by_role("button", name="Smoke test", exact=True).drag_to(step("Build Battlepopes"))
        expect(step("Smoke test")).to_be_visible()
        expect(inspector.get_by_role("heading", name="Smoke test")).to_be_visible()
        capture(page, "test-inserted", "Dragging the Smoke test onto the Unity build adds a test receipt to the package gate.")

        step("Assemble two games").click()
        inspector.get_by_label("Battlepopes player").select_option("")
        step("Build Battlepopes").drag_to(step("Assemble two games"))
        step("Build Slaynville: Delve").drag_to(step("Assemble two games"))
        expect(inspector.get_by_label("Battlepopes player")).to_have_value("unity")
        expect(inspector.get_by_label("Slaynville: Delve archive")).to_have_value("powershell")
        expect(run).to_be_enabled()
        capture(page, "two-product-join", "Dragging both build outputs into the package connects the two products. The inspector shows which build supplies each input.")

        inspector.get_by_label("Slaynville: Delve archive").select_option("")
        expect(run).to_be_disabled()
        expect(page.get_by_text("1 input missing", exact=True)).to_be_visible()
        capture(page, "broken-input", "Removing the Slaynville: Delve input removes its wire and disables simulation.")
        inspector.get_by_label("Slaynville: Delve archive").select_option("powershell")
        expect(run).to_be_enabled()
        expect(page.get_by_text("Inputs ready", exact=True)).to_be_visible()
        capture(page, "repaired-input", "Selecting the correct output restores the wire and re-enables simulation.")

        page.get_by_role("button", name="Zoom in").click()
        page.get_by_role("button", name="Zoom in").click()
        expect(page.get_by_text("150%", exact=True)).to_be_visible()
        page.locator(".studio-graph").evaluate("(element) => { element.scrollLeft = 200; }")
        capture(page, "zoomed-canvas", "At 150%, the canvas scrolls independently and the package inspector stays available.")
        page.get_by_role("button", name="Zoom out").click()
        page.get_by_role("button", name="Zoom out").click()

        page.set_viewport_size({"width": 840, "height": 1020})
        page.get_by_role("button", name="Compact list").click()
        expect(step("Assemble two games")).to_have_attribute("aria-pressed", "true")
        expect(page.locator(".studio-list")).to_contain_text("From Build Battlepopes · Build Slaynville: Delve · Smoke test")
        assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
        capture(page, "compact-list", "The compact list preserves step selection and spells out the incoming dependencies.")

        page.set_viewport_size({"width": 1512, "height": 1000})
        page.get_by_role("button", name="Canvas", exact=True).click()
        page.get_by_label("Simulate upload failure").check()
        run.click()
        expect(receipt).to_contain_text("Assemble two games · ready")
        expect(receipt).not_to_contain_text("Upload succeeded")
        page.get_by_role("button", name="Simulate approval").click()
        expect(receipt).to_contain_text("Upload failed · simulated timeout")
        capture(page, "failed-upload", "The first simulated upload times out. The receipt shows that packaging and approval completed before the timeout.")

        page.get_by_role("button", name="Resume from packaging").click()
        expect(receipt).to_contain_text("Packaging resumed · kept both build outputs")
        page.get_by_role("button", name="Simulate approval").click()
        expect(receipt).to_contain_text("Upload succeeded · simulated receipt")
        expect(receipt.get_by_text("Build Battlepopes · ready", exact=True)).to_have_count(1)
        expect(receipt.get_by_text("Build Slaynville: Delve · ready", exact=True)).to_have_count(1)
        capture(page, "recovered-upload", "Resume starts at packaging, keeps both builds, and asks for approval again. The second simulated upload succeeds.")

        step("Build Slaynville: Delve").click()
        page.get_by_text("Define a script block").click()
        for label, value in {
            "Block name": "Check manifests", "Script reference": "checks/manifests.ps1",
            "Version": "1.2.0", "Input name": "Manifest path",
        }.items():
            inspector.get_by_label(label, exact=True).fill(value)
        inspector.get_by_role("button", name="Add to library").click()
        inspector.get_by_role("button", name="Add after selected build").click()
        expect(run).to_be_disabled()
        inspector.get_by_label("Manifest path").fill("fixture/package.json")
        inspector.get_by_role("button", name="Save input").click()
        expect(run).to_be_enabled()
        expect(inspector).to_contain_text("checks/manifests.ps1 · v1.2.0")
        capture(page, "versioned-script", "A script block pins a reference and version. Its visible input form must be filled before simulation. The reference is fixture metadata.")

        page.set_viewport_size({"width": 390, "height": 844})
        page.get_by_role("button", name="Compact list").click()
        assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
        assert not errors, errors
        assert not external, external
        recorded = page.video
        context.close()
        if recorded:
            print(f"Browser recording: {recorded.path()}")
        browser.close()
    return shots


def gallery(directory, shots, revision):
    cards = "\n".join(
        f'<figure><a href="{filename}"><img src="{filename}" alt="{escape(caption)}"></a>'
        f"<figcaption>{index:02} · {escape(caption)}</figcaption></figure>"
        for index, (filename, caption) in enumerate(shots, 1)
    )
    (directory / "gallery.html").write_text(f"""<!doctype html>
<html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Build Studio · Design review</title>
<style>
:root {{ color-scheme: dark; font: 17px/1.5 "Segoe UI", sans-serif; background:#101716; color:#edf6ed }}
main {{ max-width: 1340px; margin:auto; padding: 20px }}
h1 {{ font: 400 clamp(2.2rem, 7vw, 4rem)/1 Georgia, serif; margin-bottom:12px }}
p, figcaption {{ color:#bcd1c8 }}
figure {{ margin:24px 0; border:1px solid #3a5750; border-radius:8px; overflow:hidden }}
img {{ display:block; width:100%; height:auto }}
figcaption {{ padding:12px 16px; background:#1b2925 }}
code {{ overflow-wrap:anywhere }}
</style>
<main><h1>Build Studio</h1>
<p>Design review · devsaas · <code>{revision}</code></p>
<p>Should we keep this canvas and inspector for the next pass, or revise how inputs and recovery appear?
All screenshots come from a disposable Chrome run with fixture data and simulated approval and upload.</p>
{cards}</main></html>""", encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--video", type=Path)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    with TemporaryDirectory(prefix="gravity-studio-") as data:
        with Preview(Store(Path(data) / "fixture"), 0) as server:
            thread = Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                shots = prove(f"http://{server.authority}", args.output, args.video)
            finally:
                server.shutdown()
                thread.join()
    gallery(args.output, shots, revision)
    print(f"Passed browser walkthrough. Captured {len(shots)} screenshots with zero external requests.")


if __name__ == "__main__":
    main()
