"""Verify the v3 exact stock-code filter over HTTP, a v2 state upgrade and the browser."""
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import check as base  # noqa: E402  (v1 helpers)
from importlib import util
spec = util.spec_from_file_location("v2check", HERE.parent / "v2" / "check.py")
v2 = util.module_from_spec(spec)
spec.loader.exec_module(v2)
CHROMIUM = os.environ.get("CHROMIUM", "/usr/bin/chromium")


def totals(port, query):
    status, media, body = base.request(port, "GET", "/totals" + query)
    return status, media.split(";")[0], body


def ok(port, query, expected):
    status, media, body = totals(port, query)
    assert (status, media) == (200, "application/json"), (query, status, media)
    assert json.loads(body) == expected, (query, body)


def api_checks(port):
    ok(port, "", [["A", 5], ["B-4", 0], ["Z9", -3]])
    ok(port, "?code=B-4", [["B-4", 0]])
    ok(port, "?code=b-4", [["B-4", 0]])
    ok(port, "?code=z9", [["Z9", -3]])
    ok(port, "?code=%61", [["A", 5]])
    ok(port, "?code=Q", [])
    ok(port, "?code=B", [])
    ok(port, "?other=1", [["A", 5], ["B-4", 0], ["Z9", -3]])
    ok(port, "?code=A&other=1", [["A", 5]])
    for bad in ("?code=", "?code=-A", "?code=ABCDEFGHI", "?code=A&code=B", "?code=A%20", "?code=%FF", "?code=A*"):
        assert totals(port, bad)[0] == 400, bad
    ok(port, "", [["A", 5], ["B-4", 0], ["Z9", -3]])
    return 18


def browser_check(port):
    with sync_playwright() as playwright, playwright.chromium.launch(executable_path=CHROMIUM) as browser:
        page = browser.new_page(viewport={"width": 320, "height": 844})
        url = f"http://127.0.0.1:{port}"
        page.route("**/*", lambda route: route.continue_() if route.request.url.startswith(url + "/") else route.abort())
        page.goto(url)
        expect(page.get_by_text("Z9", exact=True)).to_be_visible()
        status = page.locator('[role="status"], [aria-live="polite"], [aria-live="assertive"]').first
        field = page.get_by_label("Filter stock code", exact=True)
        apply = page.get_by_role("button", name="Apply filter")
        assert page.locator("[data-primary-action]").count() == 1
        expect(page.locator("[data-primary-action]")).to_have_text("Record adjustment")
        field.fill("b-4")
        apply.click()
        expect(page.get_by_text("B-4", exact=True)).to_be_visible()
        expect(page.get_by_text("Z9", exact=True)).to_have_count(0)
        page.get_by_label("Stock code", exact=True).fill("b-4")
        page.get_by_label("Adjustment", exact=True).fill("2")
        page.get_by_label("Adjustment ID", exact=True).fill("filter-1")
        with page.expect_response(lambda r: r.url.startswith(url + "/totals?code=")):
            page.get_by_role("button", name="Record adjustment").click()
        expect(status).to_contain_text("Recorded", ignore_case=True)
        expect(page.get_by_text("2", exact=True)).to_be_visible()
        expect(page.get_by_text("Z9", exact=True)).to_have_count(0)
        field.fill("-bad")
        apply.click()
        expect(status).to_contain_text("Invalid stock code", ignore_case=True)
        expect(page.get_by_text("B-4", exact=True)).to_be_visible()
        field.fill("QQ")
        apply.click()
        expect(page.get_by_text("No matching stock", exact=False).first).to_be_visible()
        expect(page.get_by_text("B-4", exact=True)).to_have_count(0)
        page.get_by_role("button", name="Show all").click()
        expect(field).to_have_value("")
        expect(page.get_by_text("Z9", exact=True)).to_be_visible()
        expect(page.get_by_text("B-4", exact=True)).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    return 1


def main():
    with TemporaryDirectory(prefix="canon-stock-filter-") as temp:
        state = Path(temp) / "stock.json"
        base.SOURCE = HERE.parent / "v2" / "service.cjs"
        with base.server(state) as port:
            assert v2.submit(port, ["a", "5"], "k-1") == (204, b"")
            base.post(port, ["B-4", "2"])
            base.post(port, ["b-4", "-2"])
            base.post(port, ["z9", "-3"])
        base.SOURCE = HERE / "service.cjs"
        with base.server(state) as port:
            api = api_checks(port)
            assert v2.submit(port, ["A", "5"], "k-1") == (204, b"")
            assert v2.submit(port, ["A", "6"], "k-1")[0] == 409
            ui = browser_check(port)
        with base.server(state) as port:
            ok(port, "?code=b-4", [["B-4", 2]])
            ok(port, "?code=A", [["A", 5]])
    print(json.dumps({"apiRequests": api, "browserScenarios": ui,
                      "passed": ["v2 keyed state opens under v3", "exact case-insensitive filter",
                                 "unseen code returns []", "invalid, empty and repeated filters 400",
                                 "unfiltered view unchanged", "UI filter, refresh, empty and reset at 320px",
                                 "filtered totals survive restart"]}, indent=2))


if __name__ == "__main__":
    main()
