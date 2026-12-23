"""Smoke-test the MCSL Plugin Designer UI in a real browser."""
import sys
import time

from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:5174"
failures = []


def check(name, cond, detail=""):
    status = "PASS" if cond else "FAIL"
    print(f"[{status}] {name}" + (f" — {detail}" if detail else ""))
    if not cond:
        failures.append(name)


with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    console_errors = []
    page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
    page.on("pageerror", lambda err: console_errors.append(str(err)))

    page.goto(BASE, wait_until="networkidle", timeout=30000)
    check("app loads", "MCSL Plugin Designer" in page.text_content("body"))

    # Manifest tab default — validation banner should be green
    check("manifest valid banner", "Manifest fields are valid" in page.text_content("body"))

    # Break the package id -> red banner
    page.fill("input[value*='community.example']", "Bad ID!")
    time.sleep(0.3)
    check("manifest invalid banner", "must match" in page.text_content("body"))
    page.fill("input[value*='Bad ID!']", "community.example.status-panel")

    # UI tab: preview renders the Card title from mock state
    page.click("text=UI Schema")
    time.sleep(0.6)
    body = page.text_content("body")
    check("ui preview renders", "Instance Health Preview" in body)
    check("ui binding resolves", "Status: Ready" in body)
    check("ui format binding", "CPU 27%" in body)
    check("ui bytes binding", "Memory 500.0 MB" in body)

    # Toggle switch in preview emits an event log
    page.click("button:has-text('Refresh')")
    time.sleep(0.3)
    body = page.text_content("body")
    check("preview event logged", "command 'refresh'" in body)

    # Theme tab
    page.click("text=Theme")
    time.sleep(0.5)
    body = page.text_content("body")
    check("theme preview", "Theme preview" in body)
    check("theme token", "#10b981" in body)

    # Build tab: build + validate round trip
    page.get_by_role("button", name="Build", exact=True).click()
    time.sleep(0.4)
    check("build tab switched", "Add resource" in page.text_content("body"))
    page.get_by_role("button", name="Build .mpx package").click()
    page.wait_for_selector("text=Offline validation passed", timeout=15000)
    body = page.text_content("body")
    check("build passes validation", "Offline validation passed" in body)
    check("build summary", "targets: client=true" in body)
    check("download button", "Download community.example.status-panel-0.1.0.mpx" in body)

    page.screenshot(path="/tmp/designer-smoke.png", full_page=True)
    print("screenshot saved /tmp/designer-smoke.png")

    errors = [e for e in console_errors if "favicon" not in e and "Download the React DevTools" not in e]
    check("no console errors", len(errors) == 0, "; ".join(errors[:3]))
    browser.close()

if failures:
    print(f"\n{len(failures)} FAILURES: {failures}")
    sys.exit(1)
print("\nAll designer smoke checks passed.")
