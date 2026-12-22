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
WEBSITE_RECORD = GITHUB + "/blob/main/research/external/canon-website/"
RESEARCH_RECORD = GITHUB + "/blob/afade9199e6d723864e2a0033452f8e83716c3f4/"
TRACE_LINKS = [
    RESEARCH_RECORD + "canon/definition/spec.json#L32-L35",
    RESEARCH_RECORD + "research/self/module-scope/C7/lab.cjs#L178-L188",
    RESEARCH_RECORD + "research/self/module-scope/C7/modules.json",
]
BUILDS = {
    1: ("v1/", "docs/v1/index.html"),
    2: ("v2.html", "docs/v2.html"),
    3: ("v3.html", "docs/v3.html"),
    4: ("v4.html", "docs/v4.html"),
    5: ("v5.html", "research/external/canon-website/v5/index.html"),
    6: ("v6.html", "docs/v6.html"),
    7: ("v7.html", "docs/v7.html"),
    8: ("v8.html", "docs/v8.html"),
}


def control(page, name):
    label = re.compile(r"^(?:✓\s*)?" + name + r"(?:\b|$)", re.I)
    return page.get_by_role("button", name=label).or_(
        page.get_by_role("tab", name=label)
    ).or_(page.get_by_role("radio", name=label)).first


def inspect_navigation(page, first_link):
    navigation = page.get_by_role("navigation").first
    targets = [navigation.get_by_role("link", name=name, exact=True).bounding_box() for name in (first_link, "Evidence")]
    assert all(box["height"] >= 44 and box["width"] >= 44 for box in targets), "Navigation touch target is below 44 pixels"
    assert abs(targets[0]["y"] - targets[1]["y"]) < 5, "Navigation wraps"


def inspect_comparison(page, width, height):
    cta = page.get_by_role("link", name="See what changed", exact=True)
    assert (cta.get_attribute("href") or "").startswith("#"), "The primary action leaves the page"
    assert cta.bounding_box()["y"] < height, "The primary action is below the first screen"
    if width == 390:
        for phrase in (r"Canon has a website|one.sentence definition", r"knowledge[ -]base|team wiki"):
            matches = page.get_by_text(re.compile(phrase, re.I)).filter(visible=True).all()
            assert any(0 <= loc.bounding_box()["y"] < height for loc in matches), f"First screen misses {phrase}"

    inspect_navigation(page, "Experiment")
    cta.press("Enter")
    assert page.evaluate("location.hash") == cta.get_attribute("href"), "Primary action missed the comparison"

    def version_control(name):
        return page.get_by_role("button", name=name, exact=True).or_(
            page.get_by_role("tab", name=name, exact=True)
        ).or_(page.get_by_role("radio", name=name, exact=True)).first

    def selected(button):
        assert button.evaluate("""el => el.checked || ['aria-pressed', 'aria-selected', 'aria-checked']
            .some(name => el.getAttribute(name) === 'true')"""), "No accessible selection state"

    def evidence_links(version, archive):
        hrefs = page.locator("a[href]").filter(visible=True).evaluate_all("links => links.map(link => link.href)")
        assert BASE + archive in hrefs, f"Version {version} archive link is missing or incorrect"
        assert all(WEBSITE_RECORD + f"v{version}/" + file in hrefs for file in ("definition.txt", "browser.json")), \
            f"Version {version} evidence links are missing"

    first, second = version_control("Version 1"), version_control("Version 2")
    selected(first)
    assert all(button.bounding_box()["height"] >= 44 for button in (first, second))
    def document_position(label):
        heading = page.get_by_role("heading", name=re.compile(r"^" + label + r"\b", re.I)).first
        return heading.evaluate("""el => {
            const {x, y} = el.getBoundingClientRect();
            return {x: x + scrollX, y: y + scrollY};
        }""")

    definition, outcome = document_position("Definition"), document_position("Observed result")
    if width >= 1000:
        assert abs(definition["y"] - outcome["y"]) < 5 and definition["x"] < outcome["x"], \
            "Desktop comparison should show the definition beside the result"
    else:
        assert definition["y"] < outcome["y"] and abs(definition["x"] - outcome["x"]) < 10, \
            "Mobile comparison should stack the definition above the result"
    expect(page.get_by_text(FIRST_DEFINITION, exact=True).filter(visible=True).first).to_be_visible()
    evidence_links(1, "v1/")
    before = page.evaluate("performance.timeOrigin")
    second.press("Enter")
    selected(second)
    expect(second).to_be_focused()
    evidence_links(2, "v2.html")
    first.press("Enter")
    selected(first)
    expect(first).to_be_focused()
    expect(page.get_by_text(FIRST_DEFINITION, exact=True).filter(visible=True).first).to_be_visible()
    assert page.evaluate("performance.timeOrigin") == before, "Comparison reloaded the page"
    for url in TRACE_LINKS:
        expect(page.locator(f'a[href="{url}"]').filter(visible=True).first).to_be_visible()
    body = page.locator("main").inner_text()
    assert "exploratory" in body.lower() and re.search(r"independen", body, re.I)
    assert re.search(r"\b(?:seven|7) module checks\b", body, re.I)
    return ["Primary action and mobile first-screen example", "Navigation touch targets",
            "Responsive comparison and keyboard controls", "Verified archive and evidence links"]


def inspect_milestones(page, version):
    inspect_navigation(page, "Milestones")
    width = page.viewport_size["width"]
    if version >= 6:
        header = page.get_by_role("banner")
        wordmark = header.get_by_text("Canon", exact=True).first
        milestones_link = header.get_by_role("link", name="Milestones", exact=True)
        expect(wordmark).to_be_visible()
        wordmark_box = wordmark.bounding_box()
        link_box = milestones_link.bounding_box()
        assert abs((wordmark_box["y"] + wordmark_box["height"] / 2) - (link_box["y"] + link_box["height"] / 2)) < 5, \
            "The wordmark and navigation must stay in one row"
    if version >= 5:
        preview = page.get_by_role("complementary", name="Now and next").or_(
            page.get_by_role("region", name="Now and next")
        ).first
        expect(preview).to_contain_text(re.compile(r"exploratory", re.I))
        expect(preview).to_contain_text("v0.1")
        if width in (1440, 390):
            box = preview.bounding_box()
            assert box["y"] >= 0 and box["y"] + box["height"] <= page.viewport_size["height"], \
                "The complete Now and next preview should fit in the first viewport"
        if version >= 7:
            assert preview.evaluate("el => el.closest('section').nextElementSibling?.id") == "demo", \
                "The example should directly follow the opening"
            assert page.locator("#demo").evaluate("el => el.nextElementSibling?.id") == "milestones", \
                "The roadmap should directly follow the example"
        else:
            assert preview.evaluate("el => el.closest('section').nextElementSibling?.id") == "milestones", \
                "The first section after the hero should be the roadmap"
    cta = page.get_by_role("link", name="Explore the milestones", exact=True).first
    assert cta.get_attribute("href") == "#milestones"
    box = cta.bounding_box()
    assert box["height"] >= 44 and box["y"] + box["height"] <= page.viewport_size["height"]
    cta.press("Enter")
    assert page.evaluate("location.hash") == "#milestones"
    milestones = page.locator("#milestones").inner_text()
    names = ["Where we are", "Canon v0.1", "Rebuild an existing application",
             "Evolve it through the definition", "Prove it at scale"]
    positions = [milestones.casefold().find(name.casefold()) for name in names]
    assert min(positions) >= 0 and positions == sorted(positions), "Missing or misordered milestone"
    assert re.search(r"100,?000 source syntax tokens", milestones, re.I)
    assert "pending" in milestones.lower() and "independent rebuild" in milestones.lower()

    hrefs = page.locator("a[href]").filter(visible=True).evaluate_all("links => links.map(link => link.href)")
    expected_links = TRACE_LINKS + [
        WEBSITE_RECORD + f"v{version}/definition.txt",
        RESEARCH_RECORD + "canon/definition/spec.json",
        GITHUB + "/blob/main/research/done.md",
        GITHUB + "/blob/review/canon-v0.1/research/v0.1.md#release-gate",
        BASE + "v3.html",
    ]
    if version >= 7:
        expected_links.append(GITHUB + "/blob/main/research/roadmap.md")
    assert all(url in hrefs for url in expected_links), "A research, definition, or archive link is missing"
    history = page.get_by_role("link", name=re.compile(r"Website rebuild history", re.I)).first
    expect(history).to_be_visible()
    assert history.evaluate("link => link.href") == BASE + "v3.html"
    for role in ("button", "radio", "tab"):
        assert page.get_by_role(role, name=re.compile(r"\bVersion [12]\b", re.I)).count() == 0, \
            "The homepage still has comparison controls"
    body = page.locator("main").inner_text()
    assert re.search(r"\b(?:seven|7) module checks\b", body, re.I) and "exploratory" in body.lower()
    checks = ["Keyboard navigation and milestone order", "Release status and agreed target",
              "Separate definitions and evidence links", "Archived comparison linked"]
    if version >= 5:
        checks.append("Example and roadmap follow the hero" if version >= 7 else "The roadmap directly follows the hero")
        if width in (1440, 390):
            checks.append("Now and next fits in the first viewport")
    if version >= 6:
        checks.append("The wordmark and navigation share one row")
    return checks


def inspect_demo(page, version, capture_dir, width):
    page.emulate_media(reduced_motion="reduce")
    page.goto(BASE + BUILDS[version][0], wait_until="load")
    cta = page.get_by_role("link", name="Try a definition change", exact=True)
    assert cta.get_attribute("href") == "#demo"
    box = cta.bounding_box()
    assert min(box["height"], box["width"]) >= 44 and box["y"] + box["height"] <= page.viewport_size["height"]
    cta.press("Enter")
    assert page.evaluate("location.hash") == "#demo"
    demo = page.locator("#demo")
    table = demo.get_by_role("table", name="Check the same baskets")
    announcement = demo.locator('[aria-live="polite"], [role="status"]').first
    low, high = (control(page, f"£{value} threshold") for value in (30, 50))

    def choice_box(choice):
        return choice.evaluate("el => el.labels?.[0]?.getBoundingClientRect().toJSON()") or choice.bounding_box()

    for choice in (low, high):
        dimensions = choice_box(choice)
        assert dimensions and min(dimensions["height"], dimensions["width"]) >= 44, "Threshold target is too small"

    def selected(choice):
        return choice.evaluate("""el => el.checked || ['aria-pressed', 'aria-selected', 'aria-checked']
            .some(name => el.getAttribute(name) === 'true')""")

    def outcomes(amount, middle):
        rows = table.get_by_role("row").filter(has=page.get_by_text(re.compile(r"^£(?:20|40|60)$")))
        expect(rows).to_have_count(3)
        for row, basket, delivery in zip((rows.nth(i) for i in range(3)), (20, 40, 60),
                                          ("Delivery charged", middle, "Free delivery"), strict=True):
            expect(row).to_contain_text(f"£{basket}")
            expect(row).to_contain_text(delivery)
        inclusive_rule = re.compile(rf"(?:£{amount}\s+or more|at least\s+£{amount}|at or above\s+£{amount})", re.I)
        expect(demo).to_contain_text(inclusive_rule, use_inner_text=True)
        if version >= 8 and width == 390:
            boxes = [choice_box(low), choice_box(high), table.bounding_box()]
            assert all(box and box["y"] >= 0 and box["y"] + box["height"] <= page.viewport_size["height"]
                       for box in boxes), "Show both choices and the complete table together on a phone"

    assert selected(low) and not selected(high), "Incorrect default threshold"
    outcomes(30, "Free delivery")
    high.press("Space")
    assert selected(high) and not selected(low), "Revised threshold was not selected"
    expect(high).to_be_focused()
    outcomes(50, "Delivery charged")
    expect(announcement).to_contain_text("£50")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "The revised table overflows"
    if capture_dir:
        demo.screenshot(path=str(capture_dir / f"canon-v{version}-demo-{width}.png"))
    low.press("Space")
    assert selected(low) and not selected(high)
    expect(low).to_be_focused()
    outcomes(30, "Free delivery")
    expect(announcement).to_contain_text("£30")
    checks = ["Both demo rules, three shared inputs, and restored original outcomes",
              "Keyboard selection, focus, and a live result announcement"]
    if version >= 8 and width == 390:
        checks.append("Both threshold controls and all results share one phone screen")
    return checks


def inspect_demo_without_scripts(page, version):
    page.goto(BASE + BUILDS[version][0], wait_until="load")
    demo = page.locator("#demo")
    expect(demo).to_be_visible()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "The static example overflows"
    for phrase in ("£30", "£50", "£40", "Free delivery", "Delivery charged"):
        expect(demo).to_contain_text(re.compile(re.escape(phrase), re.I), use_inner_text=True)
    assert not any(control(page, f"£{value} threshold").count() for value in (30, 50)), \
        "Inoperative threshold controls are available without JavaScript"


def inspect(page, version, width, capture_dir):
    page.goto(BASE + BUILDS[version][0], wait_until="load")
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

    if version >= 4:
        result["checks"] = inspect_milestones(page, version)
        if version >= 7:
            result["checks"].extend(inspect_demo(page, version, capture_dir, width))
        return result

    if version == 3:
        result["checks"] = inspect_comparison(page, width, page.viewport_size["height"])
        return result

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
    parser.add_argument("version", choices=tuple(BUILDS), type=int)
    parser.add_argument("--capture-dir", type=Path)
    args = parser.parse_args()
    if args.capture_dir:
        args.capture_dir.mkdir(parents=True, exist_ok=True)
    routes = {BASE + route: (REPO / filename).read_bytes() for route, filename in BUILDS.values()}

    def handle(route):
        if route.request.url in routes:
            route.fulfill(content_type="text/html; charset=utf-8", body=routes[route.request.url])
        else:
            route.abort()

    report = {"version": args.version, "screens": []}
    with sync_playwright() as playwright:
        with playwright.chromium.launch(executable_path="/usr/bin/chromium", args=["--disable-gpu"]) as browser:
            report["chromium"] = browser.version
            for width in ((1440, 390, 320) if args.version >= 3 else (1440, 390)):
                height = 844 if args.version >= 3 and width < 500 else (900 if args.version >= 5 else 950)
                context = browser.new_context(viewport={"width": width, "height": height}, service_workers="block")
                context.route("**/*", handle)
                page = context.new_page()
                errors, external = [], set()
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.on("request", lambda request: external.add(request.url) if request.url not in routes else None)
                report["screens"].append(inspect(page, args.version, width, args.capture_dir))
                assert not errors, errors
                assert not external, sorted(external)
                context.close()
            if args.version >= 7:
                context = browser.new_context(viewport={"width": 320, "height": 844}, java_script_enabled=False)
                context.route("**/*", handle)
                inspect_demo_without_scripts(context.new_page(), args.version)
                report["withoutJavaScript"] = "The static example explains both thresholds without inoperative controls"
                context.close()
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
