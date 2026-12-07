"""Exercise the frozen service over HTTP and across forced process restarts."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from hashlib import sha256
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import re
import select
import subprocess
from tempfile import TemporaryDirectory


SOURCE = Path(__file__).with_name('service.cjs')


@contextmanager
def server(state_file):
    config = {'PATH': os.environ['PATH'], 'PORT': '0', 'STOCK_FILE': str(state_file)}
    child = subprocess.Popen(['node', str(SOURCE)], cwd=state_file.parent, env=config, stdout=subprocess.PIPE)
    try:
        assert select.select([child.stdout], [], [], 5)[0], 'Service did not start'
        ready = re.fullmatch(rb'LISTENING ([0-9]+)\n', child.stdout.readline())
        assert ready, 'Expected LISTENING <port>'
        yield int(ready[1])
    finally:
        child.kill()
        child.wait(timeout=5)
        child.stdout.close()


def request(port, method, path, data=None):
    connection = HTTPConnection('127.0.0.1', port, timeout=3)
    try:
        headers = {'Content-Type': 'application/json'} if data is not None else {}
        connection.request(method, path, body=data, headers=headers)
        response = connection.getresponse()
        return response.status, response.getheader('Content-Type', ''), response.read()
    finally:
        connection.close()


def read_totals(port, expected):
    status, content_type, data = request(port, 'GET', '/totals')
    assert status == 200 and content_type.split(';')[0] == 'application/json', (status, content_type)
    assert json.loads(data) == expected, data


def post(port, record):
    status, _, body = request(port, 'POST', '/adjustments', json.dumps(record).encode())
    assert (status, body) == (204, b''), (status, body)


def main():
    with TemporaryDirectory(prefix='canon-stock-service-') as temp:
        state = Path(temp) / 'stock.json'
        with server(state) as port:
            read_totals(port, [])
            assert request(port, 'GET', '/unknown')[0] == 404
            post(port, ['b-4', '2'])
            post(port, ['A', '-1'])
            post(port, ['B-4', '-2'])
        expected = [['A', -1], ['B-4', 0]]
        with server(state) as port:
            read_totals(port, expected)
            for bad in (b'broken', b'["A","01"]', b'["\xff","1"]', b' ' * 1025):
                assert request(port, 'POST', '/adjustments', bad)[0] == 400
            read_totals(port, expected)
        with server(state) as port:
            read_totals(port, expected)
            with ThreadPoolExecutor(max_workers=6) as pool:
                list(pool.map(lambda _: post(port, ['a', '1']), range(6)))
        with server(state) as port:
            read_totals(port, [['A', 5], ['B-4', 0]])
    print(json.dumps({
        'runtime': subprocess.check_output(['node', '--version'], text=True).strip(),
        'sourceSha256': sha256(SOURCE.read_bytes()).hexdigest(),
        'passed': ['empty state and route handling', 'inventory totals after forced restart',
                   'invalid records preserve durable state', 'concurrent acknowledgements survive restart'],
    }, indent=2))


if __name__ == '__main__':
    main()
