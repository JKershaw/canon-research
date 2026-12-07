"""Verify the upgrade, retries, browser controls and generated theme."""
from concurrent.futures import ThreadPoolExecutor
import json
from http.client import HTTPConnection
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import check as base


def submit(port, record, key):
    with_response = HTTPConnection("127.0.0.1", port, timeout=3)
    try:
        with_response.request("POST", "/adjustments", json.dumps(record).encode(),
                              {"Content-Type": "application/json", "Idempotency-Key": key})
        response = with_response.getresponse()
        return response.status, response.read()
    finally:
        with_response.close()


def browser_check(port):
    with sync_playwright() as playwright, playwright.chromium.launch(executable_path="/usr/bin/chromium") as browser:
        page = browser.new_page(viewport={"width": 320, "height": 844})
        url = f"http://127.0.0.1:{port}"
        page.route("**/*", lambda route: route.continue_() if route.request.url.startswith(url + "/") else route.abort())
        page.goto(url)
        expect(page).to_have_title("Stock tally")
        expect(page.get_by_text("B-4", exact=True)).to_be_visible()
        page.get_by_label("Stock code", exact=True).fill("A")
        page.get_by_label("Adjustment", exact=True).fill("3")
        page.get_by_label("Adjustment ID", exact=True).fill("browser-1")
        action = page.get_by_role("button", name="Record adjustment")
        status = page.locator('[role="status"], [aria-live="polite"], [aria-live="assertive"]').first
        expect(action).to_have_css("background-color", "rgb(139, 47, 34)")

        def click_and_check(expected):
            with page.expect_response(lambda response: response.url == url + "/adjustments" and
                                      response.request.method == "POST") as submitted:
                action.press("Enter")
            assert submitted.value.status == expected

        click_and_check(204)
        expect(status).to_contain_text("Recorded", ignore_case=True)
        expect(page.get_by_text("5", exact=True)).to_be_visible()
        expect(page.get_by_label("Adjustment ID", exact=True)).to_have_value("browser-1")
        page.get_by_label("Stock code", exact=True).fill("A")
        page.get_by_label("Adjustment", exact=True).fill("3")
        click_and_check(204)
        expect(status).to_contain_text("Recorded", ignore_case=True)
        page.get_by_label("Stock code", exact=True).fill("A")
        page.get_by_label("Adjustment", exact=True).fill("4")
        click_and_check(409)
        expect(status).to_contain_text("Conflict", ignore_case=True)
        expect(page.get_by_text("5", exact=True)).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")


def main():
    with TemporaryDirectory(prefix="canon-stock-upgrade-") as temp:
        state = Path(temp) / "stock.json"
        with base.server(state) as port:
            base.post(port, ["a", "2"])
            base.post(port, ["B-4", "-1"])
        base.SOURCE = HERE / "service.cjs"
        with base.server(state) as port:
            base.read_totals(port, [["A", 2], ["B-4", -1]])
            assert submit(port, ["A", "2"], "bad key")[0] == 400
            status, media, body = base.request(port, "GET", "/theme.css")
            assert status == 200 and media.startswith("text/css") and body == (HERE / "theme.css").read_bytes()
            browser_check(port)
            with ThreadPoolExecutor(max_workers=6) as pool:
                statuses = list(pool.map(lambda _: submit(port, ["b-4", "6"], "shared"), range(6)))
            assert statuses == [(204, b"")] * 6
        with base.server(state) as port:
            assert submit(port, ["a", "3"], "browser-1") == (204, b"")
            assert submit(port, ["B-4", "6"], "shared") == (204, b"")
            assert submit(port, ["b-4", "7"], "shared")[0] == 409
            assert submit(port, ["B-4", "06"], "shared")[0] == 400
            base.read_totals(port, [["A", 5], ["B-4", 5]])
            base.post(port, ["A", "1"])
            base.post(port, ["A", "1"])
        with base.server(state) as port:
            base.read_totals(port, [["A", 7], ["B-4", 5]])
    print(json.dumps({"passed": ["live v1 data upgrade", "UI submission, retry and conflict at 320px",
                                 "generated theme bytes used", "six concurrent retries count once",
                                 "deduplication and conflicts persist across restart",
                                 "validation and unkeyed clients still work"]}, indent=2))


if __name__ == "__main__":
    main()
