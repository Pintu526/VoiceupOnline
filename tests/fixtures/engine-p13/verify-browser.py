"""Verify an already built Engine and an optional certified control in offline Chromium."""
import argparse
import functools
import http.server
import json
import pathlib
import threading
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument("dist", type=pathlib.Path)
parser.add_argument("--control", type=pathlib.Path)
parser.add_argument("--chromium", default="/usr/bin/chromium")
parser.add_argument("--axe", type=pathlib.Path)
parser.add_argument("--screenshots", type=pathlib.Path, required=True)
args = parser.parse_args()
args.screenshots.mkdir(parents=True, exist_ok=True)


class StaticHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def do_GET(self):
        path = urlparse(self.path).path
        if (path == "/engine" or path.startswith("/engine/")) and pathlib.Path(self.translate_path("/engine-shell.html")).is_file():
            self.path = "/engine-shell.html"
        elif not pathlib.Path(self.translate_path(path)).exists() and "." not in path:
            self.path = "/index.html"
        super().do_GET()


def host_for(path):
    server = http.server.ThreadingHTTPServer(
        ("127.0.0.1", 0), functools.partial(StaticHandler, directory=str(path))
    )
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{server.server_port}"


def open_page(context, host, path):
    page = context.new_page()
    page.goto(host + path, wait_until="domcontentloaded")
    return page


def restrict(context, host):
    context.route("**/*", lambda route: route.continue_()
                  if urlparse(route.request.url).netloc == urlparse(host).netloc else route.abort())


def screenshot(page, name):
    page.evaluate("document.fonts.ready")
    page.screenshot(path=args.screenshots / (name + ".png"), full_page=True)


def no_overflow(page):
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), page.viewport_size


def axe(page, label):
    if not args.axe:
        return
    if not page.evaluate("Boolean(window.axe)"):
        page.add_script_tag(path=str(args.axe))
    result = page.evaluate("""() => axe.run({runOnly: {
      type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']
    }}).then(({violations, incomplete}) => ({
      violations: violations.map(x => [x.id, x.nodes.map(y => y.target)]),
      incomplete: incomplete.map(x => x.id)
    }))""")
    assert not result["violations"], (label, result)
    print(f"PASS axe {label}; manual checks {result['incomplete']}", flush=True)


host = host_for(args.dist)
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=args.chromium)
    context = browser.new_context(viewport={"width": 1440, "height": 950}, reduced_motion="reduce")
    restrict(context, host)
    page = context.new_page()
    errors = []
    requests = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda request: requests.append(request))
    page.goto(host + "/engine")
    expect(page.get_by_role("heading", name="Your business. Its own app.")).to_be_visible()
    no_overflow(page)
    screenshot(page, "desktop-home-en")
    axe(page, "desktop homepage EN")
    page.evaluate("localStorage.setItem('test-unrelated', 'preserve')")
    page.get_by_role("link", name="Create my application").click()
    page.get_by_role("button", name="Prepare my application").click()
    expect(page.get_by_role("alert")).to_have_text("Enter a short business description.")
    page.get_by_role("textbox", name="Business idea").fill("I sell ceramic bowls and offer pottery lessons.")
    page.wait_for_function("sessionStorage.getItem('voiceup.engine.owner.guide.v1.create.idea')?.includes('ceramic bowls')")
    page.once("dialog", lambda dialog: dialog.accept())
    page.reload()
    expect(page.get_by_role("status")).to_have_text("Your unfinished setup was restored.")
    expect(page.get_by_role("textbox", name="Business idea")).to_have_value("I sell ceramic bowls and offer pottery lessons.")
    screenshot(page, "desktop-idea-en")
    page.get_by_role("button", name="Prepare my application").click()
    expect(page.get_by_role("heading", name="Business model")).to_be_focused()
    expect(page.get_by_role("radio", name="Products and services", exact=False)).to_be_checked()
    expect(page.get_by_role("checkbox", name="Show an item list")).to_be_checked()
    expect(page.get_by_role("checkbox", name="Booking requests")).to_be_checked()
    screenshot(page, "desktop-model-en")
    axe(page, "desktop model selection EN")
    page.get_by_text("Explore Business OS capabilities").click()
    discover = page.locator(".eo-discovery")
    for label in ["Identity", "Geography", "Languages", "CRM", "Subscriptions", "Payments", "Workflows",
                  "Analytics", "Referrals", "Rewards", "AI assistance", "Notifications"]:
        expect(discover.locator("summary strong").filter(has_text=label)).to_be_visible()
    payment = discover.locator("li").filter(has=page.locator("summary strong", has_text="Payments"))
    payment.locator("summary").click()
    expect(payment.get_by_text("Planned", exact=True)).to_be_visible()
    expect(payment.get_by_text("Not connected", exact=True)).to_be_visible()
    expect(payment.get_by_text("Subscriptions", exact=True)).to_be_visible()
    screenshot(page, "desktop-capability-discovery-en")
    page.get_by_text("Explore Business OS capabilities").click()
    page.get_by_role("button", name="Continue").click()
    page.get_by_role("button", name="See my preview").click()
    expect(page.get_by_role("alert")).to_have_text("Enter an application name.")
    expect(page.get_by_role("textbox", name="Application name")).to_be_focused()
    page.get_by_role("textbox", name="Application name").fill("Clay Studio")
    page.get_by_role("textbox", name="Products and services").fill("Handmade bowls\nPottery lessons\n<b>Sample</b>")
    screenshot(page, "desktop-details-en")
    page.get_by_role("button", name="See my preview").click()
    expect(page.get_by_role("heading", name="Review your application")).to_be_focused()
    page.wait_for_function("JSON.parse(sessionStorage.getItem('voiceup.engine.owner.guide.v1.create.idea')).stage === 3")
    page.once("dialog", lambda dialog: dialog.accept())
    page.reload()
    expect(page.get_by_role("status")).to_have_text("Your unfinished setup was restored.")
    page.get_by_role("button", name="Edit model and features").click()
    expect(page.get_by_role("heading", name="Business model")).to_be_focused()
    page.get_by_role("button", name="Continue").click()
    expect(page.get_by_role("textbox", name="Application name")).to_have_value("Clay Studio")
    page.get_by_role("button", name="See my preview").click()
    expect(page.get_by_role("button", name="Request a booking")).to_be_disabled()
    expect(page.get_by_text("<b>Sample</b>", exact=True)).to_be_visible()
    expect(page.locator(".engine-offer b b")).to_have_count(0)
    screenshot(page, "desktop-preview-en")
    axe(page, "desktop draft preview EN")
    page.get_by_role("button", name="Save draft").click()
    expect(page.get_by_role("status")).to_have_text("Draft saved.")
    assert page.evaluate("sessionStorage.getItem('voiceup.engine.owner.guide.v1.create.idea')") is None
    expect(page.get_by_role("heading", name="Clay Studio")).to_be_visible()
    screenshot(page, "desktop-applications-en")
    page.reload()
    expect(page.get_by_role("heading", name="Clay Studio")).to_be_visible()
    page.get_by_role("link", name="Customer preview").click()
    original_preview = page.url
    page.get_by_role("link", name="Advanced Studio").click()
    expect(page.get_by_role("heading", name="Application studio")).to_be_visible()
    expect(page.locator(".engine-customer")).to_have_attribute("aria-label", "Clay Studio")
    page.get_by_label("Columns").select_option("3")
    assert page.locator(".engine-offers").evaluate("node => node.style.getPropertyValue('--engine-cards')") == "3"
    page.get_by_role("button", name="Undo").click()
    expect(page.get_by_label("Columns")).to_have_value("2")
    screenshot(page, "desktop-advanced-studio-en")
    failure_context = browser.new_context()
    restrict(failure_context, host)
    failure = failure_context.new_page()
    owner_drafts = page.evaluate("localStorage.getItem('voiceup.engine.owner.drafts.v2')")
    failure.add_init_script(f"localStorage.setItem('voiceup.engine.owner.drafts.v2', {json.dumps(owner_drafts)})")
    failure.route("**/assets/Studio-*.js", lambda route: route.abort())
    failure.goto(page.url)
    expect(failure.get_by_role("alert")).to_contain_text("Advanced Studio could not open.")
    failure.unroute("**/assets/Studio-*.js")
    failure.get_by_role("button", name="Reload Studio").click()
    expect(failure.get_by_role("heading", name="Application studio")).to_be_visible()
    failure_context.close()
    print("PASS Studio chunk failure and retry preserve saved draft", flush=True)
    page.get_by_role("link", name="Customer preview").click()
    assert page.url == original_preview
    page.get_by_role("link", name="Edit details").click()
    expect(page.get_by_role("textbox", name="Business idea")).to_have_value("I sell ceramic bowls and offer pottery lessons.")
    page.get_by_role("button", name="Prepare my application").click()
    page.get_by_role("checkbox", name="Booking requests").uncheck()
    page.get_by_role("button", name="Continue").click()
    page.get_by_role("textbox", name="Application name").fill("Clay Studio East")
    page.get_by_role("button", name="See my preview").click()
    expect(page.get_by_role("button", name="Request a booking")).to_have_count(0)
    page.get_by_role("button", name="Save draft").click()
    expect(page.get_by_role("heading", name="Clay Studio East")).to_be_visible()
    expect(page.get_by_role("heading", name="Clay Studio", exact=True)).to_have_count(0)
    assert page.evaluate("localStorage.getItem('test-unrelated')") == "preserve"
    unexpected = [r.url for r in requests if r.resource_type in ("fetch", "xhr", "websocket") or r.method == "POST"]
    assert not unexpected, unexpected
    assert all(urlparse(request.url).netloc == urlparse(host).netloc for request in requests)
    assert not errors, errors
    print("PASS full idea, model, configuration, preview, storage, edit and contextual Studio journey", flush=True)

    delete = page.get_by_role("button", name="Delete draft")
    delete.click()
    dialog = page.get_by_role("dialog", name="Delete draft")
    expect(dialog.get_by_role("button", name="Cancel")).to_be_focused()
    screenshot(page, "desktop-delete-confirmation-en")
    page.keyboard.press("Escape")
    expect(delete).to_be_focused()
    expect(page.get_by_role("heading", name="Clay Studio East")).to_be_visible()
    delete.click()
    dialog.get_by_role("button", name="Delete draft").click()
    expect(page.get_by_role("heading", name="My applications")).to_be_focused()
    expect(page.get_by_role("status")).to_have_text("Draft deleted.")
    page.goto(original_preview)
    expect(page.get_by_role("heading", name="This application isn’t available here.")).to_be_visible()
    print("PASS scoped deletion, cancel and missing draft routes", flush=True)

    page.goto(host + "/engine/create?model=product")
    page.get_by_role("textbox", name="Business idea").fill("A local market")
    prompted = []
    page.once("dialog", lambda dialog: (prompted.append(dialog.type), dialog.dismiss()))
    page.evaluate("setTimeout(() => location.assign('/engine/apps'), 0)")
    page.wait_for_function("sessionStorage.getItem('voiceup.engine.owner.guide.v1.create.product')?.includes('A local market')")
    for _ in range(50):
        if prompted:
            break
        page.wait_for_timeout(50)
    assert prompted == ["beforeunload"]
    expect(page.get_by_role("textbox", name="Business idea")).to_have_value("A local market")
    reset = page.get_by_role("button", name="Start over")
    reset.click()
    reset_dialog = page.get_by_role("dialog", name="Start over")
    expect(reset_dialog.get_by_role("button", name="Cancel")).to_be_focused()
    reset_dialog.get_by_role("button", name="Cancel").click()
    expect(reset).to_be_focused()
    expect(page.get_by_role("textbox", name="Business idea")).to_have_value("A local market")
    reset.click()
    reset_dialog.get_by_role("button", name="Start over").click()
    expect(page.get_by_role("textbox", name="Business idea")).to_have_value("")
    expect(page.get_by_role("heading", name="What does your business do?")).to_be_focused()
    page.reload()
    expect(page.get_by_role("textbox", name="Business idea")).to_have_value("")
    expect(page.get_by_text("Your unfinished setup was restored.")).to_have_count(0)
    print("PASS recoverable guide, review-step editing and reset confirmation", flush=True)


    for viewport, size in [("mobile", 390), ("desktop", 1440)]:
        for locale in ("en", "hi", "or"):
            page.set_viewport_size({"width": size, "height": 950})
            page.goto(host + f"/engine?lang={locale}")
            expect(page.locator(".engine-owner")).to_have_attribute("lang", locale)
            expect(page.locator("html")).to_have_attribute("lang", locale)
            expect(page.locator("h1")).not_to_be_empty()
            no_overflow(page)
            screenshot(page, f"{viewport}-home-{locale}")
            if viewport == "mobile":
                axe(page, f"mobile homepage {locale.upper()}")
                page.locator(".eo-primary").click()
                expect(page.locator(".engine-owner")).to_have_attribute("lang", locale)
                expect(page.get_by_role("textbox")).to_be_visible()
                no_overflow(page)
                screenshot(page, f"mobile-create-{locale}")
                axe(page, f"mobile create {locale.upper()}")
    for locale, idea, name, offers in (
        ("hi", "मैं मरम्मत सेवा देता हूँ।", "मरम्मत केंद्र", "साइकिल मरम्मत"),
        ("or", "ମୁଁ ମରାମତି ସେବା ଦିଏ।", "ମରାମତି କେନ୍ଦ୍ର", "ସାଇକେଲ ମରାମତି"),
    ):
        page.set_viewport_size({"width": 390, "height": 850})
        page.goto(host + f"/engine/create?lang={locale}")
        expect(page.locator("html")).to_have_attribute("lang", locale)
        page.locator(".eo-form textarea").fill(idea)
        page.locator(".eo-form button[type=submit]").click()
        expect(page.locator('input[name="model"][value="service"]')).to_be_checked()
        page.locator(".eo-form button[type=submit]").click()
        page.locator('.eo-form input[type="text"]').fill(name)
        page.locator(".eo-form textarea").fill(offers)
        page.locator(".eo-form button[type=submit]").click()
        expect(page.locator(".engine-customer-hero h2")).to_have_text(name)
        expect(page.locator(".engine-art")).to_have_attribute("data-art", "workshop")
        expect(page.locator(".engine-offer-symbol svg")).to_have_class("lucide lucide-wrench")
        expect(page.locator(".engine-booking button")).to_be_disabled()
        no_overflow(page)
        screenshot(page, f"mobile-review-{locale}")
        axe(page, f"mobile review {locale.upper()}")
        page.locator(".eo-form button[type=submit]").click()
        page.wait_for_url("**/engine/apps?saved=1")
        expect(page.get_by_role("heading", name=name)).to_be_visible()
    print("PASS full Hindi and Odia mobile journeys with saved drafts", flush=True)
    page.set_viewport_size({"width": 320, "height": 850})
    page.goto(host + "/engine?lang=or")
    expect(page.locator(".engine-owner")).to_be_visible()
    page.evaluate("document.documentElement.style.fontSize = '200%'")
    no_overflow(page)
    print("PASS EN, HI and OD screenshots, language continuity and 320px reflow at 200% font size", flush=True)
    context.close()

    unavailable = browser.new_context()
    restrict(unavailable, host)
    retry = unavailable.new_page()
    retry.route("**/assets/CreateApplication-*.js", lambda route: route.abort())
    retry.goto(host + "/engine/create")
    expect(retry.get_by_role("alert")).to_have_text("Application setup could not open.")
    retry.unroute("**/assets/CreateApplication-*.js")
    retry.get_by_role("button", name="Reload setup").click()
    expect(retry.get_by_role("textbox", name="Business idea")).to_be_visible()
    unavailable.close()
    print("PASS lazy application setup handles chunk failure and reload", flush=True)

    # Exercise all five actual saved application previews on the shared Canvas.
    showcase = browser.new_context(viewport={"width": 1440, "height": 950}, reduced_motion="reduce")
    restrict(showcase, host)
    scenes = [
        ("product", "Sell handmade bowls", "Cedar & Clay", "ritual", False),
        ("education", "Tutoring and lessons", "Evening Learning", "study", True),
        ("service", "Repair services", "Cycle Workshop", "workshop", True),
        ("hybrid", "Sell parts and offer repairs", "Trail Workshop", "exchange", True),
        ("team-directory", "List the people in our internal team", "Team Handbook", "team", False),
    ]
    samples = [dict(id=f"de857542-7579-41b4-9c16-{index:012d}", name=name, idea=idea, model=model,
                    catalogue=True, bookings=booking, offerings=["First entry", "Second entry"], revision=1)
               for index, (model, idea, name, art, booking) in enumerate(scenes)]
    show = showcase.new_page()
    show.goto(host + "/engine")
    show.evaluate("data => localStorage.setItem('voiceup.engine.owner.drafts.v2', JSON.stringify(data))", samples)
    for sample, (model, _idea, name, art, booking) in zip(samples, scenes):
        show.goto(host + f"/engine/apps/{sample['id']}/preview")
        expect(show.locator(".engine-customer-hero h2")).to_have_text(name)
        expect(show.locator(".engine-art")).to_have_attribute("data-art", art)
        expect(show.locator(".engine-booking button")).to_have_count(int(booking))
        if booking:
            expect(show.locator(".engine-booking button")).to_be_disabled()
        screenshot(show, "business-profile-" + model)
    show.goto(host + "/engine/create")
    show.get_by_role("textbox", name="Business idea").fill("An internal list of responsibilities.")
    show.get_by_role("button", name="Prepare my application").click()
    show.get_by_text("More application types").click()
    show.get_by_role("radio", name="Team directory").check()
    expect(show.get_by_role("checkbox", name="Booking requests")).to_have_count(0)
    show.get_by_role("checkbox", name="Show directory entries").uncheck()
    show.get_by_role("button", name="Continue").click()
    show.get_by_role("textbox", name="Application name").fill("Internal Handbook")
    show.get_by_text("Preview appearance").click()
    show.get_by_label("Accent palette").select_option("indigo")
    show.get_by_role("button", name="See my preview").click()
    expect(show.locator(".engine-customer-hero h2")).to_have_text("Internal Handbook")
    expect(show.locator(".engine-offers")).to_have_count(0)
    expect(show.locator(".engine-booking")).to_have_count(0)
    assert show.locator(".engine-customer").evaluate("element => element.style.getPropertyValue('--vu-accent')") == "#47388C"
    screenshot(show, "business-profile-presentation-only")
    show.evaluate("Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true })")
    show.get_by_role("button", name="Save draft").click()
    expect(show.get_by_role("alert")).to_contain_text("could not be saved")
    assert show.evaluate("JSON.parse(localStorage.getItem('voiceup.engine.owner.drafts.v2')).length") == len(samples)
    expect(show.locator(".engine-customer-hero h2")).to_have_text("Internal Handbook")
    show.evaluate("delete navigator.locks")
    show.get_by_role("button", name="Save draft").click()
    show.wait_for_url("**/engine/apps?saved=1")
    expect(show.get_by_role("heading", name="Internal Handbook")).to_be_visible()
    print("PASS safe persistence is refused without Web Locks and retry preserves the entered data", flush=True)
    print("PASS registry type selection, optional components, independent branding and five business profiles", flush=True)
    showcase.close()

    # Two actual same-origin tabs write under the browser's Web Locks API.
    shared = browser.new_context(reduced_motion="reduce")
    restrict(shared, host)
    first = shared.new_page()
    first.goto(host + "/engine")
    first.evaluate("draft => localStorage.setItem('voiceup.engine.owner.drafts.v2', JSON.stringify([draft]))", samples[0])
    second = shared.new_page()
    editor_path = host + f"/engine/apps/{samples[0]['id']}/edit"

    def edit_draft(tab, name):
        tab.goto(editor_path)
        tab.get_by_role("button", name="Prepare my application").click()
        tab.get_by_role("button", name="Continue").click()
        tab.get_by_role("textbox", name="Application name").fill(name)
        tab.get_by_role("button", name="See my preview").click()

    edit_draft(first, "First revision")
    edit_draft(second, "Second revision")
    for tab in (first, second):
        tab.evaluate("setTimeout(() => document.querySelector('form').requestSubmit(), 0)")
    first.wait_for_function("location.pathname.endsWith('/apps') || document.querySelector('[role=alert]')")
    second.wait_for_function("location.pathname.endsWith('/apps') || document.querySelector('[role=alert]')")
    winner, loser = (first, second) if first.url.endswith("saved=1") else (second, first)
    expect(loser.get_by_role("alert")).to_contain_text("changed or was deleted")
    expect(loser.get_by_role("button", name="Save as a new draft")).to_be_visible()
    stored = winner.evaluate("JSON.parse(localStorage.getItem('voiceup.engine.owner.drafts.v2'))")
    assert len(stored) == 1 and stored[0]["revision"] == 2
    winner.get_by_role("button", name="Delete draft").click()
    third = shared.new_page()
    edit_draft(third, "Third revision")
    third.get_by_role("button", name="Save draft").click()
    expect(third.get_by_role("heading", name="Third revision")).to_be_visible()
    winner.get_by_role("dialog", name="Delete draft").get_by_role("button", name="Delete draft").click()
    expect(winner.get_by_role("alert")).to_contain_text("Refresh the list")
    third.get_by_role("button", name="Delete draft").click()
    third.get_by_role("dialog", name="Delete draft").get_by_role("button", name="Delete draft").click()
    expect(third.get_by_role("status")).to_have_text("Draft deleted.")
    loser.get_by_role("button", name="Save draft").click()
    expect(loser.get_by_role("alert")).to_contain_text("changed or was deleted")
    assert third.evaluate("JSON.parse(localStorage.getItem('voiceup.engine.owner.drafts.v2')).length") == 0
    screenshot(loser, "desktop-draft-conflict")
    print("PASS actual cross-tab serialized saves, stale deletion, valid deletion and no stale resurrection", flush=True)
    shared.close()

    if args.control:
        control_host = host_for(args.control)
        paths = ["/", "/campaignos", "/admin", "/app", "/login", "/account", "/applications",
                 "/c/engine-regression-fixture", "/c/gau-samman-ahvaan-abhiyan",
                 "/topicwise/index.html", "/topicwise/indextopicwise.html"]
        for path in paths:
            texts = []
            for origin in (control_host, host):
                comparison = browser.new_context(reduced_motion="reduce")
                restrict(comparison, origin)
                legacy = open_page(comparison, origin, path)
                legacy.wait_for_function("document.body.innerText.trim().length > 25")
                legacy.wait_for_timeout(550)
                assert legacy.locator(".engine-owner").count() == 0
                if path == "/" and origin == host:
                    engine = legacy.get_by_role("link", name="Open Engine")
                    expect(engine).to_have_attribute("href", "/engine?lang=en")
                    hierarchy = legacy.locator(".business-os-product-hierarchy")
                    expect(hierarchy.get_by_role("heading", name="CampaignOS", exact=True)).to_be_visible()
                    engine_section = hierarchy.get_by_role("region", name="VoiceUp Engine")
                    expect(engine_section.get_by_role("heading", name="Engine application portfolio")).to_be_visible()
                    expect(engine_section.locator('a[href="/topicwise/index.html"]')).to_be_visible()
                    expect(engine_section.locator('a[href="/applications"]')).to_be_visible()
                    expect(legacy.locator('a[href="/CampaignOS"]').first).to_be_attached()
                    screenshot(legacy, "desktop-voiceup-product-hierarchy")
                texts.append((legacy.title(), legacy.locator("body").inner_text().strip()))
                comparison.close()
            if path == "/":
                assert texts[0][0] == texts[1][0]
                print("PASS approved homepage hierarchy and existing portfolio entry points", flush=True)
            else:
                assert texts[0] == texts[1], path
                print(f"PASS protected route {path} matches certified title and visible text", flush=True)

    browser.close()
