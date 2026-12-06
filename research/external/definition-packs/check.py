"""Check both frozen HTML builds against two editorial palettes without a network."""

import hashlib
import json
from pathlib import Path
import re

from playwright.sync_api import expect, sync_playwright

from render_theme import render


ROOT = Path(__file__).resolve().parent
BASE = "https://canon.test/packs/"
PROJECTS = {
    "website": ("Explore the milestones", "#milestones", ["Milestones", "Evidence"]),
    "field-guide": ("Read the steps", "#steps", ["Steps", "What to check"]),
}
VIEWPORTS = [(1440, 900), (390, 844), (320, 844)]
expect.set_options(timeout=2000)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def rgb(colour):
    channels = [int(colour[start:start + 2], 16) for start in (1, 3, 5)]
    return "rgb({}, {}, {})".format(*channels)


def check_page(page, project, palette):
    action, section, nav_labels = PROJECTS[project]
    navigation = page.get_by_role("navigation").first
    links = [navigation.get_by_role("link", name=label, exact=True) for label in nav_labels]
    button = page.get_by_role("link", name=action, exact=True)
    for link in [*links, button]:
        box = link.bounding_box()
        assert box and min(box["width"], box["height"]) >= 44, f"Small target: {link.inner_text()}"
    assert page.evaluate("document.documentElement.scrollWidth === innerWidth"), "Horizontal overflow"
    assert page.evaluate("""() => [...document.links].filter(a => a.hash && a.pathname === location.pathname
        && a.host === location.host).every(a => document.getElementById(decodeURIComponent(a.hash.slice(1))))"""), \
        "Broken page fragment"
    if page.viewport_size["width"] == 390:
        box = button.bounding_box()
        assert box["y"] + box["height"] <= page.viewport_size["height"], "Primary action below the first screen"

    expect(button).to_have_attribute("data-primary-action", re.compile(".*"))
    expect(button).to_have_css("background-color", rgb(palette["accent"]))
    expect(button).to_have_css("color", rgb(palette["accentText"]))
    background = button.evaluate("el => getComputedStyle(el).backgroundColor")
    for _ in range(12):
        page.keyboard.press("Tab")
        if any(link.evaluate("el => el === document.activeElement") for link in links):
            expect(page.locator(":focus-visible")).to_have_css("outline-color", rgb(palette["focus"]))
        if button.evaluate("el => el === document.activeElement"):
            break
    expect(button).to_be_focused()
    expect(button).to_have_css("outline-color", rgb(palette["focus"]))
    expect(button).to_have_css("outline-width", "3px")
    expect(button).to_have_css("outline-offset", "3px")
    expect(button).to_have_css("outline-style", "solid")
    page.keyboard.press("Enter")
    assert page.evaluate("location.hash") == section

    main = page.get_by_role("main")
    if project == "website":
        for label in ["Now and next", "Canon v0.1", "Rebuild an existing application",
                      "Evolve it through the definition", "Prove it at scale"]:
            expect(main.get_by_role("heading", name=label, exact=True)).to_be_visible()
        expect(main.get_by_role("heading", name=re.compile(r"^Where we are\b", re.I))).to_be_visible()
        expect(main).to_contain_text(re.compile(r"(?:seven|7) module checks", re.I))
        expect(page.get_by_role("link", name="Website rebuild history", exact=True)).to_have_attribute(
            "href", "https://www.jkershaw.com/canon-research/v3.html")
        if page.viewport_size["width"] in (390, 1440):
            preview = page.get_by_role("complementary", name="Now and next").bounding_box()
            assert preview["y"] + preview["height"] <= page.viewport_size["height"], "Preview below the first screen"
    else:
        expect(main.get_by_role("heading", name="Using definition packs", exact=True)).to_be_visible()
        expect(page.locator("#steps ol li")).to_have_count(3)
        expect(page.locator("#checks")).to_contain_text(re.compile("both pages", re.I))
    return {"actionBackground": background, "contentSha256": digest(main.inner_text().encode())}


def check_build(browser, project, html, theme, palette, width, height):
    url = BASE + project + "/"
    routes = {url: (html, "text/html"), url + "theme.css": (theme, "text/css")}
    context = browser.new_context(viewport={"width": width, "height": height}, service_workers="block")
    unexpected, errors, requested = set(), [], set()

    def serve(route):
        destination = route.request.url
        requested.add(destination)
        if destination in routes:
            body, mime = routes[destination]
            route.fulfill(body=body, content_type=mime + "; charset=utf-8")
        else:
            unexpected.add(destination)
            route.abort()

    try:
        context.route("**/*", serve)
        page = context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(url, wait_until="load")
        result = check_page(page, project, palette)
        assert not unexpected and not errors, (unexpected, errors)
        assert url + "theme.css" in requested, "Theme was never loaded"
        return result
    finally:
        context.close()


def main():
    palettes = [json.loads((ROOT / "packs" / f"editorial-palette-v{n}.json").read_text()) for n in (1, 2)]
    themes = [render(palette).encode() for palette in palettes]
    report = {"themeSha256": [digest(theme) for theme in themes], "projects": {}}
    passed = True
    with sync_playwright() as playwright:
        with playwright.chromium.launch(executable_path="/usr/bin/chromium", args=["--disable-gpu"]) as browser:
            report["chromium"] = browser.version
            for project in PROJECTS:
                source = (ROOT / "sites" / project / "index.html").read_bytes()
                screens = []
                for width, height in VIEWPORTS:
                    versions = []
                    for theme, palette in zip(themes, palettes, strict=True):
                        try:
                            versions.append(check_build(browser, project, source, theme, palette, width, height))
                        except AssertionError as error:
                            versions.append({"error": str(error)})
                    matches = all("contentSha256" in version for version in versions)
                    if matches:
                        matches = versions[0]["contentSha256"] == versions[1]["contentSha256"]
                        matches &= versions[0]["actionBackground"] != versions[1]["actionBackground"]
                    screens.append({"width": width, "height": height, "passed": matches, "versions": versions})
                    passed &= matches
                report["projects"][project] = {"htmlSha256": digest(source), "screens": screens}
    print(json.dumps(report, indent=2))
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
