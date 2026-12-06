"""Characterize what the queue shows when two refresh calls resolve out of order."""

import argparse
import json
from pathlib import Path
import runpy

from playwright.sync_api import sync_playwright


fixtures = runpy.run_path(str(Path(__file__).with_name("check-browser.py")))
observation = """
async () => {
  const older = window.refresh();
  const newer = window.refresh();
  if (window.pending.length !== 2) throw new Error('expected two reads in flight');
  const common = {dispatchedAt:'2026-02-12T10:00:00.000Z'};
  window.pending[1]([{...common, id:'new', promptName:'New result'}]);
  await newer;
  const afterNewer = document.querySelector('main').innerText;
  window.pending[0]([{...common, id:'old', promptName:'Old result'}]);
  await older;
  const afterOlder = document.querySelector('main').innerText;
  return {
    newerShownFirst: afterNewer.includes('New result'),
    olderOverwroteNewer: afterOlder.includes('Old result') && !afterOlder.includes('New result'),
    finalShowsNewer: afterOlder.includes('New result'),
  };
}
"""


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("--candidate", type=Path)
    args = parser.parse_args()
    scripts = {"upstream": fixtures["prepare_reference"](args.source)}
    if args.candidate:
        scripts["rebuild"] = [args.candidate.read_text()]
    results = {}
    with sync_playwright() as playwright:
        with playwright.chromium.launch(executable_path="/usr/bin/chromium", args=["--disable-gpu"]) as browser:
            for mode, source in scripts.items():
                page = browser.new_page(offline=True)
                page.set_content('<main class="queue-list"></main>')
                page.evaluate("""
                  () => {
                    window.pending = [];
                    window.readFixture = () => new Promise(resolve => pending.push(resolve));
                    window.api = async () => ({ items: await readFixture() });
                  }
                """)
                for script in source:
                    page.add_script_tag(content=script)
                if mode == "upstream":
                    page.evaluate("() => window.refresh = () => refreshQueueList('sample')")
                else:
                    page.evaluate("""() => window.refresh = QueueSlice.mountQueue(
                        document.querySelector('main'), { workspace: 'sample', readQueue: readFixture })""")
                try:
                    results[mode] = page.evaluate(observation)
                except Exception as error:
                    # Serializing/debouncing overlapping requests is an observable result too.
                    results[mode] = {"scenarioError": str(error).splitlines()[0]}
                page.close()
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
