"""Canon V1 trial 4: move live Stock Tally v4 state to the Python replacement and back.

Writes a fresh file with the accepted v4 service, exports it with v4's operator
command, adopts it in the replacement, checks HTTP and UI behaviour across a
restart, exports again for v4 rollback and runs an unsupported-version recovery
drill. All files are disposable and live under a temporary directory.

Usage: python check.py [--chromium PATH] [--report FILE]
Requires node (accepted v4), python3 >= 3.12 on PATH and Python Playwright.
"""
import argparse
from contextlib import contextmanager
from hashlib import sha256
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import re
import select
import subprocess
import sys
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent
V4 = HERE.parent / 'v4' / 'service.cjs'
CANDIDATE = HERE / 'service.py'
NODE = ['node', str(V4)]
PY = ['python3', str(CANDIDATE)]
CHECKS = []


def passed(name):
    CHECKS.append(name)


def env(state):
    return {'PATH': os.environ['PATH'], 'PORT': '0', 'STOCK_FILE': str(state)}


@contextmanager
def server(command, state):
    child = subprocess.Popen(command, cwd=state.parent, env=env(state), stdout=subprocess.PIPE,
                             stderr=subprocess.PIPE)
    try:
        assert select.select([child.stdout], [], [], 5)[0], 'service did not start'
        ready = re.fullmatch(rb'LISTENING ([0-9]+)\n', child.stdout.readline())
        assert ready, 'expected LISTENING <port>'
        yield int(ready[1])
    finally:
        child.kill()  # forced stop: acknowledged state must survive
        child.wait(timeout=5)
        child.stdout.close()
        child.stderr.close()


def run(command, state, *args):
    return subprocess.run([*command, *args], cwd=state.parent, env=env(state), capture_output=True, timeout=10)


def request(port, method, path, body=None, key=None):
    connection = HTTPConnection('127.0.0.1', port, timeout=3)
    try:
        headers = {'Content-Type': 'application/json'} if body is not None else {}
        if key is not None:
            headers['Idempotency-Key'] = key
        connection.request(method, path, body=body, headers=headers)
        response = connection.getresponse()
        return response.status, response.getheader('Content-Type', '').split(';')[0], response.read()
    finally:
        connection.close()


def post(port, record, key=None):
    status, _, body = request(port, 'POST', '/adjustments', json.dumps(record).encode(), key)
    return status if status != 204 or body == b'' else ('204 with body', body)


def totals(port, query=''):
    status, media, body = request(port, 'GET', '/totals' + query)
    assert (status, media) == (200, 'application/json'), (query, status, media)
    return json.loads(body)


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


# Fixture written by the accepted v4 service: mixed unkeyed and keyed adjustments,
# a zero balance (B-4) and a negative balance (Z9).
FIXTURE = [(['b-4', '2'], None), (['usb-c', '5'], 'old-ack'), (['B-4', '-2'], None),
           (['z9', '-3'], None), (['a', '4'], 'old-2'), (['A', '0'], None)]
OLD = [['A', 4], ['B-4', 0], ['USB-C', 5], ['Z9', -3]]
OLD_KEYS = [['old-2', 'A', 4], ['old-ack', 'USB-C', 5]]


def old_key_checks(port, label):
    assert post(port, ['usb-c', '5'], 'old-ack') == 204, label
    assert post(port, ['USB-C', '6'], 'old-ack') == 409, label
    assert post(port, ['a', '4'], 'old-2') == 204, label
    assert post(port, ['A', '-4'], 'old-2') == 409, label


def filter_checks(port, full):
    lookup = dict((code, total) for code, total in full)
    for query, code in (('?code=b-4', 'B-4'), ('?code=B-4', 'B-4'), ('?code=usb-c', 'USB-C'), ('?code=%61', 'A')):
        assert totals(port, query) == [[code, lookup[code]]], query
    assert totals(port, '?code=B') == [] and totals(port, '?code=QQ') == []
    assert totals(port, '?other=1') == full and totals(port, '?code=a&other=1') == [['A', lookup['A']]]
    for bad in ('?code=', '?code=-A', '?code=ABCDEFGHI', '?code=A&code=B', '?code=A%20', '?code=%FF', '?code=A*'):
        assert request(port, 'GET', '/totals' + bad)[0] == 400, bad
    assert totals(port) == full


def browser_check(port, chromium):
    from playwright.sync_api import expect, sync_playwright
    with sync_playwright() as playwright, playwright.chromium.launch(executable_path=chromium) as browser:
        page = browser.new_page(viewport={'width': 320, 'height': 844})
        url = f'http://127.0.0.1:{port}'
        page.route('**/*', lambda route: route.continue_() if route.request.url.startswith(url + '/') else route.abort())
        page.goto(url)
        expect(page).to_have_title('Stock tally')
        expect(page.get_by_text('USB-C', exact=True)).to_be_visible()
        expect(page.get_by_text('Z9', exact=True)).to_be_visible()
        status = page.locator('[role="status"], [aria-live="polite"], [aria-live="assertive"]').first
        action = page.get_by_role('button', name='Record adjustment')
        assert page.locator('[data-primary-action]').count() == 1
        expect(action).to_have_css('background-color', 'rgb(139, 47, 34)')
        field = page.get_by_label('Filter stock code', exact=True)
        field.fill('b-4')
        page.get_by_role('button', name='Apply filter').click()
        expect(page.get_by_text('B-4', exact=True)).to_be_visible()
        expect(page.get_by_text('0', exact=True)).to_be_visible()
        expect(page.get_by_text('Z9', exact=True)).to_have_count(0)

        def submit(code, units, key, expected):
            page.get_by_label('Stock code', exact=True).fill(code)
            page.get_by_label('Adjustment', exact=True).fill(units)
            page.get_by_label('Adjustment ID', exact=True).fill(key)
            with page.expect_response(lambda r: r.url == url + '/adjustments' and r.request.method == 'POST') as sent:
                action.click()
            assert sent.value.status == expected, (key, sent.value.status)

        submit('usb-c', '5', 'old-ack', 204)  # old v4 key retried through the UI
        expect(status).to_contain_text('Recorded', ignore_case=True)
        submit('usb-c', '9', 'old-ack', 409)
        expect(status).to_contain_text('Conflict', ignore_case=True)
        submit('b-4', '3', 'ui-new', 204)  # new change while filtered
        expect(status).to_contain_text('Recorded', ignore_case=True)
        expect(page.get_by_text('3', exact=True)).to_be_visible()
        expect(page.get_by_text('Z9', exact=True)).to_have_count(0)
        submit('b-4', '3', 'ui-new', 204)
        expect(page.get_by_label('Adjustment ID', exact=True)).to_have_value('ui-new')
        field.fill('-bad')
        page.get_by_role('button', name='Apply filter').click()
        expect(status).to_contain_text('Invalid stock code', ignore_case=True)
        expect(page.get_by_text('B-4', exact=True)).to_be_visible()
        field.fill('QQ')
        page.get_by_role('button', name='Apply filter').click()
        expect(page.get_by_text('No matching stock').first).to_be_visible()
        page.get_by_role('button', name='Show all').click()
        expect(field).to_have_value('')
        expect(page.get_by_text('USB-C', exact=True)).to_be_visible()
        expect(page.get_by_text('Z9', exact=True)).to_be_visible()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--chromium', default=os.environ.get('CHROMIUM', '/usr/bin/chromium'))
    parser.add_argument('--report')
    args = parser.parse_args()
    evidence = {}
    with TemporaryDirectory(prefix='canon-trial-4-') as directory:
        temp = Path(directory)

        # 1. Real file written by the accepted v4 service.
        live = temp / 'accepted-v4.state'
        with server(NODE, live) as port:
            for record, key in FIXTURE:
                assert post(port, record, key) == 204, record
        with server(NODE, live) as port:
            assert totals(port) == OLD and totals(port, '?code=b-4') == [['B-4', 0]]
            old_key_checks(port, 'v4 before export')
        assert totals_after_restart(live) == OLD
        passed('accepted v4 wrote mixed keyed/unkeyed state with a zero balance')
        held = digest(live)
        evidence['v4LiveSha256'] = held
        evidence['v4LiveHeader'] = live.read_bytes().split(b'\n', 1)[0].decode()

        # 2. Export with v4's operator command (service stopped).
        exported = run(NODE, live, 'export')
        assert exported.returncode == 0 and exported.stdout.endswith(b'\n') and exported.stdout.count(b'\n') == 1
        snapshot = json.loads(exported.stdout)
        assert snapshot == {'format': 'canon-durable-state', 'schema': 'stock-tally', 'version': 1,
                            'state': {'totals': OLD, 'keys': OLD_KEYS}}, snapshot
        assert digest(live) == held
        passed('v4 export is the v4 snapshot contract and leaves the live file unchanged')
        evidence['v4ExportSha256'] = sha256(exported.stdout).hexdigest()

        # 3. Replacement adopts the export into a fresh local file.
        fresh = temp / 'replacement.state'
        fresh.write_bytes(exported.stdout)
        with server(PY, fresh) as port:
            assert totals(port) == OLD
            passed('replacement adopted the v4 export with zero and negative totals')
            filter_checks(port, OLD)
            passed('replacement exact filter over HTTP (case, percent-decoding, unseen, invalid, repeated)')
            old_key_checks(port, 'replacement after import')
            assert totals(port) == OLD
            passed('replacement honours old v4 idempotency keys: matching retry 204, conflict 409')
            assert post(port, ['Q1', '7']) == 204
            assert post(port, ['a', '-1'], 'new-1') == 204 and post(port, ['A', '-1'], 'new-1') == 204
            assert post(port, ['A', '1'], 'new-1') == 409 and post(port, ['A', '1'], 'bad key') == 400
            assert post(port, ['A', '01']) == 400
            status, media, body = request(port, 'GET', '/theme.css')
            assert status == 200 and media == 'text/css' and body == (HERE / 'theme.css').read_bytes()
            assert request(port, 'GET', '/unknown')[0] == 404
            browser_check(port, args.chromium)
            passed('UI at 320px: filter, old-key retry/conflict, new keyed change, invalid/empty filter, show all')
        new_totals = [['A', 3], ['B-4', 3], ['Q1', 7], ['USB-C', 5], ['Z9', -3]]
        new_keys = [['new-1', 'A', -1], ['old-2', 'A', 4], ['old-ack', 'USB-C', 5], ['ui-new', 'B-4', 3]]

        # 4. Restart: old and new state survive a forced stop.
        with server(PY, fresh) as port:
            assert totals(port) == new_totals
            assert totals(port, '?code=b-4') == [['B-4', 3]] and totals(port, '?code=q1') == [['Q1', 7]]
            old_key_checks(port, 'replacement after restart')
            assert post(port, ['A', '-1'], 'new-1') == 204 and post(port, ['A', '2'], 'new-1') == 409
            assert post(port, ['b-4', '3'], 'ui-new') == 204 and post(port, ['B-4', '4'], 'ui-new') == 409
            assert totals(port) == new_totals
        passed('old and new totals and keys survive a forced restart of the replacement')

        # 5. Replacement export is portable back to v4.
        before = digest(fresh)
        back = run(PY, fresh, 'export')
        assert back.returncode == 0 and back.stdout.endswith(b'\n') and back.stdout.count(b'\n') == 1, back.stderr
        assert digest(fresh) == before
        assert json.loads(back.stdout) == {'format': 'canon-durable-state', 'schema': 'stock-tally', 'version': 1,
                                           'state': {'totals': new_totals, 'keys': new_keys}}
        passed('replacement export matches the v4 snapshot contract and leaves its file unchanged')
        evidence['replacementExportSha256'] = sha256(back.stdout).hexdigest()
        rollback = temp / 'v4-adopts-replacement.state'
        rollback.write_bytes(back.stdout)
        for _ in range(2):
            with server(NODE, rollback) as port:
                assert totals(port) == new_totals and totals(port, '?code=B-4') == [['B-4', 3]]
                old_key_checks(port, 'v4 after rollback')
                assert post(port, ['A', '-1'], 'new-1') == 204 and post(port, ['A', '2'], 'new-1') == 409
                assert post(port, ['b-4', '3'], 'ui-new') == 204
                assert totals(port) == new_totals
        passed('accepted v4 adopts the replacement export, keeps old and new keys, across restart')

        # 6. Recovery drill: unsupported snapshot version on a disposable copy.
        drill = temp / 'drill-unsupported.state'
        bad = json.loads(exported.stdout)
        bad['version'] = 2
        drill_bytes = (json.dumps(bad, separators=(',', ':')) + '\n').encode()
        drill.write_bytes(drill_bytes)
        refused = run(PY, drill)
        assert refused.returncode != 0 and refused.stderr.strip() and b'LISTENING' not in refused.stdout
        assert drill.read_bytes() == drill_bytes
        evidence['drillExit'] = refused.returncode
        evidence['drillStderr'] = refused.stderr.decode(errors='replace').strip()[:300]
        evidence['drillSha256'] = sha256(drill_bytes).hexdigest()
        others = {'schema': dict(bad, version=1, schema='other'), 'format': dict(bad, version=1, format='other'),
                  'malformed': dict(bad, version=1, state={'totals': [['A', 1]], 'keys': [['k', 'B', 1]]})}
        for name, value in others.items():
            data = json.dumps(value).encode()
            drill.write_bytes(data)
            result = run(PY, drill)
            assert result.returncode != 0 and result.stderr.strip() and b'LISTENING' not in result.stdout, name
            assert drill.read_bytes() == data, name
        passed('replacement visibly refuses unsupported version, schema, format and malformed state; bytes intact')

        # 7. Operator switches back to the held accepted v4 file.
        assert digest(live) == held
        with server(NODE, live) as port:
            assert totals(port) == OLD
            old_key_checks(port, 'held v4 file after switch-back')
            assert totals(port) == OLD
        assert totals_after_restart(live) == OLD
        passed('switch-back: held v4 file unchanged, old totals and retry/conflict behaviour intact')
    evidence['checks'] = CHECKS
    evidence['candidateSha256'] = digest(CANDIDATE)
    evidence['python'] = subprocess.check_output(['python3', '--version'], text=True).strip()
    evidence['node'] = subprocess.check_output(['node', '--version'], text=True).strip()
    text = json.dumps(evidence, indent=2) + '\n'
    if args.report:
        Path(args.report).write_text(text)
    print(text, end='')


def totals_after_restart(state):
    with server(NODE, state) as port:
        return totals(port)


if __name__ == '__main__':
    sys.exit(main())
