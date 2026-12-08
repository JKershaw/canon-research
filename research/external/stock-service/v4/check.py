"""Check durable state adoption using files written by the accepted v2 service."""
import argparse
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import check as base

SNAPSHOT = {
    'format': 'canon-durable-state', 'schema': 'stock-tally', 'version': 1,
    'state': {'totals': [['A', 0], ['USB-C', 5]], 'keys': [['old-ack', 'USB-C', 5]]},
}


def keyed(port, code, units):
    connection = HTTPConnection('127.0.0.1', port, timeout=3)
    try:
        connection.request('POST', '/adjustments', json.dumps([code, units]),
                           {'Content-Type': 'application/json', 'Idempotency-Key': 'old-ack'})
        response = connection.getresponse()
        return response.status, response.read()
    finally:
        connection.close()


def run_service(state, *args):
    return subprocess.run(['node', str(HERE / 'service.cjs'), *args], cwd=state.parent,
                          env={'PATH': os.environ['PATH'], 'PORT': '0', 'STOCK_FILE': str(state)},
                          capture_output=True, timeout=5)


def check_state(file):
    for _ in range(2):
        with base.server(file) as port:
            base.read_totals(port, SNAPSHOT['state']['totals'])
            assert keyed(port, 'usb-c', '5') == (204, b'')
            assert keyed(port, 'USB-C', '6')[0] == 409
            status, _, body = base.request(port, 'GET', '/totals?code=usb-c')
            assert status == 200 and json.loads(body) == [['USB-C', 5]], (status, body)
            base.read_totals(port, SNAPSHOT['state']['totals'])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--fixture-only', action='store_true')
    args = parser.parse_args()
    with TemporaryDirectory(prefix='canon-durable-stock-') as directory:
        temp = Path(directory)
        state = temp / 'accepted-v2.json'
        base.SOURCE = HERE.parent / 'v2' / 'service.cjs'
        with base.server(state) as port:
            base.post(port, ['A', '0'])
            assert keyed(port, 'usb-c', '5') == (204, b'')
            base.read_totals(port, SNAPSHOT['state']['totals'])
        raw = state.read_bytes()
        assert raw.splitlines() == [
            b'{"format":"stock-tally-v2","magic":"c1e7a9f04b2d5e83"}',
            b'["A",0]', b'["USB-C",5,"old-ack"]',
        ]
        if args.fixture_only:
            print('Verified the v2-written fixture and keyed record against the adoption contract.')
            return

        base.SOURCE = HERE / 'service.cjs'
        check_state(state)
        saved = state.read_bytes()
        exported = run_service(state, 'export')
        assert exported.returncode == 0 and exported.stdout.endswith(b'\n'), exported.stderr
        assert json.loads(exported.stdout) == SNAPSHOT
        assert state.read_bytes() == saved

        imported = temp / 'handoff.json'
        imported.write_bytes(exported.stdout)
        check_state(imported)

        invalid = temp / 'unrecognised.json'
        for data in (b'unknown', b'unknown\n', json.dumps(dict(SNAPSHOT, version=2)).encode(),
                     raw + b'["INVALID"]\n'):
            invalid.write_bytes(data)
            result = run_service(invalid)
            assert result.returncode != 0 and result.stderr and b'LISTENING' not in result.stdout
            assert invalid.read_bytes() == data
    print('Passed v2 adoption, restart and keyed retries, filtered totals, snapshot export/import, and state rejection.')


if __name__ == '__main__':
    main()
