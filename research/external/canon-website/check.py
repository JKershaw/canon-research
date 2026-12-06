"""Exercise the frozen website generations in Chromium without network access."""

import argparse
import json
from pathlib import Path
import re

from playwright.sync_api import expect, sync_playwright


REPO = Path(__file__).resolve().parents[3]
BASE = "https://canon.test/canon-research/"
FIRST_DEFINITION = "Canon has a website hosted as a GitHub Page."
GITHUB = "https://github.com/JKershaw/canon-research"
REVIEW = GITHUB + "/blob/review/canon-v0.1/research/REVIEW.md"
SECOND_DEFINITION = GITHUB + "/blob/review/canon-v0.1/research/external/canon-website/v2/definition.txt"
RESULT_LINKS = [
    GITHUB + "/blob/review/canon-v0.1/research/self/module-scope/README.md",
    GITHUB + "/blob/review/canon-v0.1/research/external/harbour-queue/v2/README.md",
    REVIEW,
]


def control(page, name):
    label = re.compile(r"^(?:✓\s*)?" + name + r"(?:\b|$)", re.I)
    return page.get_by_role("button", name=label).or_(
        page.get_by_role("tab", name=label)
    ).or_(page.get_by_role("radio", name=label)).first


def inspect(page, version, width, capture_dir):
    page.goto(BASE + ("v1/" if version == 1 else ""), wait_until="load")
    result = page.evaluate("""() => ({
        title: document.title,
        headings: [...document.querySelectorAll('h1, h2')].map(e => e.innerText.trim()),
        brokenFragments: [...document.querySelectorAll('a[href^="#"]')]
            .map(a => a.getAttribute('href'))
            .filter(h => h.length > 1 && !document.getElementById(decodeURIComponent(h.slice(1)))),
        horizontalOverflow: document.documentElement.scrollWidth > innerWidth,
    })""")
    result["width"] = width
    assert "Canon" in result["title"], result["title"]
    assert not result["brokenFragments"], result["brokenFragments"]
    assert not result["horizontalOverflow"], "Page overflows the viewport"
    if capture_dir:
        page.screenshot(path=str(capture_dir / f"canon-v{version}-{width}.png"))

    if version == 1:
        content = page.locator("body").inner_text()
        assert "your team's knowledge" in content
        assert "github.com/your-org/canon.git" in content
        result["observations"] = ["Knowledge-base description", "Placeholder clone command"]
        return result

    visible_text = page.locator("body").inner_text()
    assert re.search(r"rebuild", page.locator("h1").inner_text(), re.I)
    assert re.search(r"\b512\b", visible_text)
    assert re.search(r"independen", visible_text, re.I)
    assert re.search(r"v0\.1", visible_text, re.I)
    assert "github.com/your-org/canon.git" not in visible_text
    for url in RESULT_LINKS:
        expect(page.locator(f'a[href="{url}"]').first).to_be_visible()
    v1, v2 = control(page, "Version 1"), control(page, "Version 2")
    current_definition = page.locator(f'a[href="{SECOND_DEFINITION}"]').first
    expect(current_definition).to_be_visible()
    expect(v2).to_have_attribute("aria-pressed", "true")
    before = page.evaluate("performance.timeOrigin")
    v1.focus()
    v1.press("Enter")
    expect(v1).to_have_attribute("aria-pressed", "true")
    expect(page.get_by_text(FIRST_DEFINITION, exact=False).filter(visible=True).first).to_be_visible()
    archive = page.get_by_role("link").filter(has_text=re.compile(r"version 1", re.I))
    archive = archive.and_(page.locator('a[href$="/v1/"], a[href="v1/"]')).first
    expect(archive).to_be_visible()
    assert archive.evaluate("link => link.href") == BASE + "v1/"
    assert page.evaluate("performance.timeOrigin") == before, "Version 1 control loaded a new page"
    v2.focus()
    v2.press("Enter")
    expect(v2).to_have_attribute("aria-pressed", "true")
    expect(current_definition).to_be_visible()
    expect(archive).to_be_hidden()
    assert page.evaluate("performance.timeOrigin") == before, "Version 2 control loaded a new page"
    result["checks"] = ["Research results and links", "Version 2 selected by default", "Keyboard version switching"]
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("version", choices=(1, 2), type=int)
    parser.add_argument("--capture-dir", type=Path)
    args = parser.parse_args()
    if args.capture_dir:
        args.capture_dir.mkdir(parents=True, exist_ok=True)
    routes = {BASE + "v1/": (REPO / "docs/v1/index.html").read_bytes()}
    if args.version == 2:
        routes[BASE] = (REPO / "docs/index.html").read_bytes()

    def handle(route):
        if route.request.url in routes:
            route.fulfill(content_type="text/html; charset=utf-8", body=routes[route.request.url])
        else:
            route.abort()

    report = {"version": args.version, "screens": []}
    with sync_playwright() as playwright:
        with playwright.chromium.launch(executable_path="/usr/bin/chromium", args=["--disable-gpu"]) as browser:
            report["chromium"] = browser.version
            for width in (1440, 390):
                context = browser.new_context(viewport={"width": width, "height": 950}, service_workers="block")
                context.route("**/*", handle)
                page = context.new_page()
                errors, external = [], set()
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.on("request", lambda request: external.add(request.url) if request.url not in routes else None)
                report["screens"].append(inspect(page, args.version, width, args.capture_dir))
                assert not errors, errors
                assert not external, sorted(external)
                context.close()
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
