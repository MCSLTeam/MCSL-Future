"""End-to-end smoke test of the MCSL Plugin Market in a real browser."""
import sys
import time
import uuid

from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:8742"
failures = []


def check(name, cond, detail=""):
    status = "PASS" if cond else "FAIL"
    print(f"[{status}] {name}" + (f" — {detail}" if detail else ""))
    if not cond:
        failures.append(name)


# Build a tiny valid .mpx to upload (stored zip, manifest + ui payload)
RUN = uuid.uuid4().hex[:8]

def build_mpx(package_id=None, version="1.0.0", display="Smoke Panel"):
    if package_id is None:
        package_id = f"smoke-test.{RUN}"
    import hashlib
    import io
    import json
    import struct
    import zlib

    def crc32(data):
        return zlib.crc32(data) & 0xFFFFFFFF

    ui = json.dumps({
        "schema": "mcsl.ui.v1",
        "root": {"type": "Card", "props": {"Title": display, "Description": "Smoke"}, "children": []},
    }).encode()
    manifest = {
        "schema": "https://mcsl-team.github.io/schemas/mcsl-extension-1.0.schema.json",
        "package": {"id": package_id, "version": version, "publisher": "smoke.pub", "displayName": display},
        "targets": {"client": {"ui": {"path": "client/ui.json", "sha256": hashlib.sha256(ui).hexdigest()}}},
        "permissions": {"host": [], "events": [], "network": []},
        "integrity": {"algorithm": "sha256", "signed": False},
    }
    manifest_b = json.dumps(manifest).encode()
    files = [("manifest.json", manifest_b), ("client/ui.json", ui)]

    out = io.BytesIO()
    central = io.BytesIO()
    offset = 0
    for name, data in files:
        nb = name.encode()
        crc = crc32(data)
        # local header
        out.write(struct.pack("<IHHHHHIIIHH", 0x04034B50, 20, 0x0800, 0, 0, 0, crc, len(data), len(data), len(nb), 0))
        out.write(nb)
        out.write(data)
        # central directory
        central.write(struct.pack("<IHHHHHHIIIHHHHHII", 0x02014B50, 20, 20, 0x0800, 0, 0, 0, crc, len(data), len(data), len(nb), 0, 0, 0, 0, 0, offset))
        central.write(nb)
        offset += 30 + len(nb) + len(data)
    central_data = central.getvalue()
    out.write(central_data)
    out.write(struct.pack("<IHHHHIIH", 0x06054B50, 0, 0, len(files), len(files), len(central_data), offset, 0))
    return out.getvalue()


MPX = build_mpx()

with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    console_errors = []
    bad_responses = []
    page.on("response", lambda resp: bad_responses.append(f"{resp.status} {resp.url}") if resp.status >= 400 else None)
    page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
    page.on("pageerror", lambda err: console_errors.append(str(err)))

    # Home: seeded plugin should be listed
    page.goto(BASE, wait_until="networkidle", timeout=30000)
    check("market home loads", "MCSL Plugin Market" in page.text_content("body"))
    check("seeded plugin listed", "Demo Status Panel" in page.text_content("body"))

    # Search
    page.fill("input[placeholder*='Search']", "status")
    time.sleep(0.8)
    check("search narrows results", "Demo Status Panel" in page.text_content("body"))

    # Detail page
    page.goto(f"{BASE}/plugins/mcsl.demo.status-panel", wait_until="networkidle", timeout=20000)
    body = page.text_content("body")
    check("detail loads", "Demo Status Panel" in body)
    check("detail install card", "Install" in body)
    check("detail sha256", "Package SHA-256" in body)

    # Register + login
    page.goto(f"{BASE}/register", wait_until="networkidle", timeout=20000)
    print("    register page title:", page.title())
    page.get_by_label("Username").fill(f"smoketest{RUN}")
    page.get_by_label("Email (optional)").fill("smoke@example.com")
    page.locator("form input[type=password]").nth(0).fill("password123")
    page.locator("form input[type=password]").nth(1).fill("password123")
    page.get_by_role("button", name="Create account").click()
    try:
        page.wait_for_url("**/dashboard", timeout=15000)
    except Exception:
        print("    register click result URL:", page.url)
        print("    body:", page.text_content("body")[:400])
        raise
    check("registration lands on dashboard", "Dashboard" in page.text_content("body"))

    # Link a publisher
    page.fill("input[placeholder='my-team']", f"smoke-team-{RUN}")
    page.fill("input[placeholder='My Team']", "Smoke Team")
    page.get_by_role("button", name="Link publisher").click()
    time.sleep(1.2)
    body = page.text_content("body")
    check("publisher linked", f"smoke-team-{RUN}" in body)
    check("api key shown once", "API key:" in body)

    # Publish flow
    page.goto(f"{BASE}/publish", wait_until="networkidle", timeout=20000)
    page.set_input_files("input[type='file']", {"name": "smoke.mpx", "mimeType": "application/zip", "buffer": MPX})
    time.sleep(0.6)
    page.get_by_role("button", name="Validate package").click()
    page.wait_for_selector("text=Valid!", timeout=15000)
    page.fill("input[placeholder*='Live server status panel']", "Smoke test panel summary")
    page.get_by_role("button", name="Publish to registry").click()
    page.wait_for_selector("text=Published!", timeout=20000)
    check("publish success page", "Published!" in page.text_content("body"))
    check("published id shown", f"smoke-test.{RUN}" in page.text_content("body"))

    # Dashboard shows it in my plugins
    page.goto(f"{BASE}/dashboard", wait_until="networkidle", timeout=20000)
    body = page.text_content("body")
    check("my plugins lists new plugin", f"smoke-test.{RUN}" in body)

    # Public listing now includes it
    page.goto(BASE, wait_until="networkidle", timeout=20000)
    body = page.text_content("body")
    check("public browse shows published plugin", "Smoke Panel" in body)

    page.screenshot(path="/tmp/market-smoke.png", full_page=True)

    errors = [e for e in console_errors if "favicon" not in e and "React DevTools" not in e]
    check("no console errors", len(errors) == 0, "; ".join(errors[:3]))
    check("no bad responses", len(bad_responses) == 0, "; ".join(bad_responses[:5]))
    browser.close()

if failures:
    print(f"\n{len(failures)} FAILURES: {failures}")
    sys.exit(1)
print("\nAll market smoke checks passed.")
