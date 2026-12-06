"""Run the pinned Harbour source slice and the rebuild with the same offline DOM observations."""

import argparse
import json
from pathlib import Path
import sys

from playwright.sync_api import sync_playwright


WORKSPACE = "A team/test"
ISSUE = "TEST-12"
EXTERNAL = "https://example.com/issues/12"
QUEUED_WARNING = "A runner has never polled this queue."
STAMP = "2026-02-12T10:00:00.000Z"
ROWS = [
    {
        "id": "a", "issueTitle": "Compare <two> queues", "promptName": "Review",
        "issueIdentifier": ISSUE, "issueUrl": EXTERNAL, "issueSource": "git hub",
        "target": "local", "repo": "samples/queue", "dispatchedAt": STAMP,
        "prompt": " \n One visible line <draft> \n HIDDEN-FIXTURE-LINE",
        "consumerPollWarning": QUEUED_WARNING, "kind": "review", "model": "test-model",
        "harness": "test-harness", "followUpTo": "older", "force": True,
    },
    {"id": "b", "promptName": "Backfill", "dispatchedAt": STAMP,
     "prompt": "X" * 154, "issueIdentifier": "TEST-13"},
    {"id": "c", "promptName": "Prompt", "kind": "research", "dispatchedAt": STAMP},
]


def extract(path, spans):
    lines = path.read_text().splitlines(keepends=True)
    return "".join("".join(lines[start - 1:end]) for start, end in spans)


def prepare_reference(source):
    return [
        extract(source / "common.js", [(38, 46), (58, 60), (75, 80), (364, 371), (402, 407), (433, 502)]),
        extract(source / "dispatch.js", [(686, 699), (704, 714)]),
    ]


def evaluate(browser, reference, candidate, mode, width, outcomes):
    page = browser.new_page(
        viewport={"width": width, "height": 780}, locale="en-US", timezone_id="UTC", offline=True,
    )
    unexpected = []
    page.on("pageerror", lambda error: unexpected.append(str(error)))
    page.set_content('<main class="queue-list"></main>')
    page.evaluate(r"""
      () => {
        window.calls = [];
        window.fixture = [];
        window.readFixture = async workspace => {
          calls.push(workspace);
          if (fixture === null) throw new Error('fixture read failure');
          return fixture;
        };
        window.api = async (path, options) => {
          const match = path.match(/^\/workspace\/(.+)\/api\/dispatch$/);
          if (!match || options.on401 !== false) throw new Error('unexpected reference request');
          return { items: await readFixture(decodeURIComponent(match[1])) };
        };
      }
    """)
    if mode == "upstream":
        for script in reference:
            page.add_script_tag(content=script)
        page.evaluate("(workspace) => window.refresh = () => refreshQueueList(workspace)", WORKSPACE)
        rows = page.locator(".queue-item")
    else:
        page.add_script_tag(content=candidate)
        page.evaluate("""workspace => window.refresh = QueueSlice.mountQueue(
            document.querySelector('main'), { workspace, readQueue: readFixture })""", WORKSPACE)
        rows = page.locator("li > section").and_(page.get_by_role("region"))

    def update(data):
        page.evaluate("async data => { window.fixture = data; await window.refresh(); }", data)

    def visible(text):
        return page.get_by_text(text, exact=False).first.is_visible()

    def present(row, text):
        assert text in row.inner_text(), text

    def absent(row, text):
        assert text not in row.inner_text(), text

    update(ROWS + [{"id": "d", "dispatchedAt": STAMP}])
    assert rows.count() == 4, "expected a row for each input"
    main, second, third, fourth = [rows.nth(i) for i in range(4)]
    present(main, "Compare <two> queues")
    present(second, "Backfill")
    present(third, "Prompt")
    present(fourth, "Prompt")
    if mode == "rebuild":
        assert page.get_by_role("region", name="Compare <two> queues").count() == 1
    outcomes["row count, order and title fallbacks"] = True

    links = [a.get_attribute("href") for a in main.get_by_role("link").all()]
    assert EXTERNAL in links
    assert "/workspace/A%20team%2Ftest/task/TEST-12?source=git%20hub" in links
    assert second.get_by_role("link").count() == 1
    present(second, "TEST-13")
    assert third.get_by_role("link").count() == 0
    outcomes["issue navigation and absent links"] = True

    missing = []
    for row, labels in (
        (main, ("Review", "harbour", "samples/queue", "test-model", "test-harness", "follow-up", "force")),
        (second, ("cli",)),
        (third, ("research",)),
    ):
        rendered = row.inner_text().casefold()
        missing.extend(label for label in labels if label.casefold() not in rendered)
    date_text = main.inner_text()
    assert any(marker in date_text for marker in ("10:00", "10 AM")), date_text
    outcomes["execution details and local time"] = True if not missing else {"missing labels": missing}

    present(main, "One visible line <draft>")
    absent(main, "HIDDEN-FIXTURE-LINE")
    present(second, "X" * 139 + "…")
    absent(second, "X" * 140)
    outcomes["plain preview, hidden lines and truncation"] = True

    present(main, QUEUED_WARNING)
    absent(second, QUEUED_WARNING)
    update([{**ROWS[0], "consumerPollWarning": None}])
    assert rows.count() == 1
    absent(rows.first, QUEUED_WARNING)
    outcomes["visible warning and removal on refresh"] = True

    update([])
    assert rows.count() == 0
    assert visible("empty")
    outcomes["successful empty read"] = True

    update(None)
    assert visible("failed") or visible("could not") or visible("unable"), "missing load failure"
    assert rows.count() == 0
    update([ROWS[2]])
    assert rows.count() == 1
    present(rows.first, "Prompt")
    assert not (visible("failed") or visible("could not") or visible("unable")), "stale load error"
    outcomes["failed read and next-read recovery"] = True
    assert page.evaluate("window.calls") == [WORKSPACE] * 5
    assert not unexpected, unexpected
    outcomes["one workspace read per refresh and no page errors"] = True
    page.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("--candidate", type=Path)
    parser.add_argument("--chromium", default="/usr/bin/chromium")
    args = parser.parse_args()

    reference = prepare_reference(args.source)
    candidate = args.candidate.read_text() if args.candidate else None
    result = {}
    failures = []
    with sync_playwright() as playwright:
        with playwright.chromium.launch(executable_path=args.chromium, args=["--disable-gpu"]) as browser:
            result["chromium"] = browser.version
            for mode in ("upstream", "rebuild") if candidate else ("upstream",):
                result[mode] = {}
                for width in (1000, 390):
                    outcomes = result[mode][width] = {}
                    try:
                        evaluate(browser, reference, candidate, mode, width, outcomes)
                        for group, outcome in outcomes.items():
                            if outcome is not True:
                                failures.append({"implementation": mode, "width": width, "group": group, "observation": outcome})
                    except Exception as error:
                        failures.append({"implementation": mode, "width": width, "error": str(error)})
    result["failures"] = failures
    print(json.dumps(result, indent=2))
    return bool(failures)


if __name__ == "__main__":
    sys.exit(main())
