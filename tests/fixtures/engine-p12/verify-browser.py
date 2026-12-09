"""Run against the isolated fixture. Requires Python Playwright and Chromium."""
import argparse
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright, expect

parser = argparse.ArgumentParser()
parser.add_argument("--url", default="http://127.0.0.1:5182/tests/fixtures/engine-p12/")
parser.add_argument("--chromium", default="/usr/bin/chromium")
parser.add_argument("--screenshots", type=Path, required=True)
parser.add_argument("--axe", type=Path)
args = parser.parse_args()
args.screenshots.mkdir(parents=True, exist_ok=True)

def check_width(page):
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), page.viewport_size

def select_mode(page, mode):
    page.get_by_label("Appearance").select_option(mode)
    expect(page.locator(".engine-studio")).to_have_attribute("data-mode", mode)

def open_app(page, app):
    navigation = page.locator(".engine-sidebar")
    if page.viewport_size["width"] < 768:
        page.locator(".engine-menu").click()
        navigation = page.get_by_role("dialog")
    navigation.get_by_role("button", name=app, exact=False).click()
    expect(page.locator(".engine-customer")).to_have_attribute("aria-label", app)


def check_axe(page, axe, state):
    page.add_script_tag(path=str(axe))
    result = page.evaluate("""() => axe.run({runOnly: {
        type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']
    }}).then(({violations, incomplete}) => ({
        violations: violations.map(x => [x.id, x.nodes.map(y => y.target)]),
        incomplete: incomplete.map(x => x.id)
    }))""")
    assert not result["violations"], (state, result["violations"])
    print(f"PASS axe A/AA {state}; manual review: {result['incomplete']}", flush=True)


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=args.chromium)
    context = browser.new_context(viewport={"width": 1440, "height": 950}, reduced_motion="reduce")
    page = context.new_page()
    page.set_default_timeout(7000)
    errors = []
    requests = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda request: requests.append(request))
    page.goto(args.url)
    expect(page.get_by_role("heading", name="Application studio")).to_be_visible()
    assert not [r for r in requests if urlparse(r.url).netloc != urlparse(args.url).netloc]
    requests.clear()
    select_mode(page, "dark")
    expect(page.locator("html")).to_have_attribute("lang", "en")
    assert page.locator("html").get_attribute("data-mode") is None
    assert page.evaluate("getComputedStyle(document.querySelector('.engine-studio')).getPropertyValue('--vu-motion-fast').trim()") in ("0ms", "0s")
    select_mode(page, "light")

    select = page.get_by_label("Columns")
    select.select_option("3")
    assert page.locator(".engine-offers").evaluate("element => element.style.getPropertyValue('--engine-cards')") == "3"
    page.get_by_role("button", name="Undo").click()
    expect(select).to_have_value("2")
    page.get_by_role("button", name="Redo").click()
    expect(select).to_have_value("3")

    command = page.get_by_role("button", name="Commands")
    command.focus()
    page.keyboard.press("Control+k")
    expect(page.get_by_role("dialog")).to_be_visible()
    page.keyboard.press("Escape")
    expect(command).to_be_focused()
    command.click()
    page.get_by_role("textbox", name="Search commands").fill("topicwise")
    page.keyboard.press("Enter")
    expect(page.locator(".engine-customer")).to_have_attribute("data-layout", "directory")
    expect(page.get_by_role("heading", name="Application studio")).to_be_focused()
    expect(page.get_by_role("button", name="Request a lesson")).to_be_disabled()
    expect(page.get_by_text("Booking is disabled in this preview.")).to_be_visible()
    expect(select).to_have_value("1")
    page.get_by_role("button", name="Mobile", exact=True).click()
    assert page.locator(".engine-preview-frame").bounding_box()["width"] <= 391
    page.get_by_role("button", name="Desktop", exact=True).click()
    assert page.locator(".engine-preview-frame").bounding_box()["width"] > 500
    page.get_by_label("Language").select_option("hi")
    expect(page.locator(".engine-studio")).to_have_attribute("lang", "hi")
    expect(page.locator("html")).to_have_attribute("lang", "en")
    assert page.evaluate("Object.keys(localStorage).every(key => key.startsWith('voiceup.engine.preview.'))")
    assert not requests, [r.url for r in requests]
    print("PASS controls, disabled services, stored preferences, zero requests from preview interactions")

    report = page.evaluate("localStorage.getItem('voiceup.engine.preview.locale.v1')")
    assert report == "hi"
    page.evaluate("localStorage.removeItem('voiceup.engine.preview.locale.v1')")
    page.reload()
    expect(page.get_by_role("heading", name="Application studio")).to_be_visible()
    for size in [320, 390, 768, 1024, 1440]:
        page.set_viewport_size({"width": size, "height": 920})
        for mode in ["light", "dark"]:
            select_mode(page, mode)
            check_width(page)
    page.set_viewport_size({"width": 320, "height": 900})
    page.evaluate("document.documentElement.style.fontSize = '200%'")
    check_width(page)
    page.evaluate("document.documentElement.style.fontSize = ''")
    print("PASS responsive widths 320/390/768/1024/1440 in both modes and 200% text")
    menu = page.get_by_role("button", name="Open workspace menu")
    menu.click()
    expect(page.get_by_role("dialog")).to_be_visible()
    for _ in range(8):
        page.keyboard.press("Tab")
        assert page.evaluate("!!document.activeElement.closest('dialog')")
    page.keyboard.press("Escape")
    expect(menu).to_be_focused()
    page.get_by_role("button", name="Inspector").click()
    expect(page.get_by_role("dialog")).to_be_visible()
    page.get_by_role("dialog").get_by_label("Columns").select_option("1")
    page.keyboard.press("Escape")
    print("PASS mobile modal focus containment, Escape and inspector")

    # Navigation to inspector keeps one modal and restores the original launcher.
    menu.click()
    page.get_by_role("dialog").get_by_role("button", name="Catalogue", exact=True).click()
    dialog = page.get_by_role("dialog", name="Inspector")
    expect(dialog).to_be_visible()
    expect(dialog.get_by_role("button", name="Close")).to_be_focused()
    page.keyboard.press("Shift+Tab")
    expect(dialog.get_by_label("Columns")).to_be_focused()
    page.keyboard.press("Tab")
    expect(dialog.get_by_role("button", name="Close")).to_be_focused()
    assert dialog.get_by_role("button", name="Close").evaluate(
        "element => getComputedStyle(element).outlineStyle === 'solid' && getComputedStyle(element).outlineWidth === '2px'"
    )
    page.keyboard.press("Escape")
    expect(menu).to_be_focused()

    menu.click()
    page.get_by_role("dialog").get_by_role("button", name="TopicWise", exact=False).click()
    heading = page.get_by_role("heading", name="Application studio")
    expect(heading).to_be_focused()
    page.get_by_role("button", name="Inspector").click()
    page.set_viewport_size({"width": 1440, "height": 950})
    expect(page.get_by_role("dialog")).to_have_count(0)
    expect(heading).to_be_focused()
    page.get_by_label("Columns").focus()
    page.set_viewport_size({"width": 900, "height": 950})
    expect(heading).to_be_focused()
    page.locator(".engine-sidebar").get_by_role("button", name="TopicWise", exact=False).focus()
    page.set_viewport_size({"width": 390, "height": 950})
    expect(heading).to_be_focused()

    command.click()
    expect(page.get_by_role("textbox", name="Search commands")).to_be_focused()
    command.evaluate("element => element.style.display = 'none'")
    page.keyboard.press("Escape")
    expect(heading).to_be_focused()
    page.locator('.engine-command').evaluate("element => element.style.display = ''")
    command.click()
    command.evaluate("element => element.remove()")
    page.keyboard.press("Escape")
    expect(heading).to_be_focused()
    print("PASS drawer handoff, app selection, breakpoint focus and hidden or removed trigger fallback", flush=True)

    page.reload()
    page.set_viewport_size({"width": 1440, "height": 950})
    open_app(page, "Sample Directory")
    page.get_by_label("Item limit").select_option("1")
    expect(page.locator(".engine-offer")).to_have_count(1)
    page.get_by_label("Item icon").select_option(label="Leaf")
    expect(page.locator(".engine-offer-symbol svg")).to_have_class("lucide lucide-leaf")
    page.get_by_label("Show subtitle").uncheck()
    expect(page.locator(".engine-catalogue-subtitle")).to_have_count(0)
    page.get_by_label("Show subtitle").check()
    subtitle = page.get_by_role("textbox", name="Subtitle")
    subtitle.fill("<b>Local preview</b>")
    page.keyboard.press("Tab")
    expect(page.locator(".engine-catalogue-subtitle")).to_have_text("<b>Local preview</b>")
    expect(page.locator(".engine-catalogue-subtitle b")).to_have_count(0)
    page.get_by_role("button", name="Clear value").click()
    expect(page.locator(".engine-catalogue-subtitle")).to_have_count(0)
    page.get_by_role("button", name="Undo").click()
    expect(page.locator(".engine-catalogue-subtitle")).to_have_text("<b>Local preview</b>")
    expect(page.get_by_text("Read only", exact=True)).to_be_visible()
    print("PASS synthetic fixture integer, enum, boolean, text, optional clear, history and read-only fallback", flush=True)

    probe = context.new_page()
    probe.goto(args.url + "?primitives")
    save = probe.get_by_role("button", name="Save sample")
    save.focus()
    probe.keyboard.press("Space")
    expect(save).to_be_disabled()
    expect(save).to_have_accessible_name("Save sample")
    expect(save).to_have_attribute("aria-busy", "true")
    save.evaluate("element => element.click()")
    probe.keyboard.press("Space")
    expect(probe.get_by_label("Activations")).to_have_text("1")
    probe.get_by_role("button", name="Finish sample save").click()
    expect(save).to_be_enabled()
    save.click()
    expect(probe.get_by_label("Activations")).to_have_text("2")
    probe.close()
    print("PASS busy action retains its accessible name and blocks repeat activation", flush=True)

    for name, width in [("mobile", 390), ("tablet", 900), ("desktop", 1440)]:
        for mode in ["light", "dark"]:
            for locale in ["en", "hi", "or"]:
                for app in ["Goudhan", "TopicWise"]:
                    page.evaluate("""([locale, mode]) => {
                        localStorage.setItem('voiceup.engine.preview.locale.v1', locale);
                        localStorage.setItem('voiceup.engine.preview.theme.v1', mode);
                    }""", [locale, mode])
                    page.set_viewport_size({"width": width, "height": 950})
                    page.reload()
                    expect(page.locator(".engine-studio")).to_have_attribute("lang", locale)
                    expect(page.locator(".engine-studio")).to_have_attribute("data-mode", mode)
                    if app != "Goudhan":
                        open_app(page, app)
                    check_width(page)
                    page.evaluate("document.fonts.ready")
                    page.screenshot(path=args.screenshots / f"{name}-{mode}-{locale}-{app.lower()}.png", full_page=True)
                    if args.axe and name in ("mobile", "desktop"):
                        check_axe(page, args.axe, f"{name}/{mode}/{locale}/{app}")
    print("PASS captured 36 screenshots across two reference layouts, three sizes, two modes and three locales", flush=True)

    page.evaluate("""() => {
        localStorage.setItem('voiceup.engine.preview.locale.v1', 'en');
        localStorage.setItem('voiceup.engine.preview.theme.v1', 'light');
    }""")
    page.reload()
    open_app(page, "Sample Directory")
    page.screenshot(path=args.screenshots / "desktop-light-en-synthetic-directory.png", full_page=True)
    if args.axe:
        check_axe(page, args.axe, "desktop/light/en/synthetic")
        page.set_viewport_size({"width": 390, "height": 950})
        page.get_by_role("button", name="Inspector").click()
        check_axe(page, args.axe, "mobile/inspector-synthetic")
        page.keyboard.press("Escape")
        command.click()
        check_axe(page, args.axe, "mobile/command-palette")
    assert not errors, errors
    browser.close()
