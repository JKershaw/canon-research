"""Check the node-package-v1 renderer against the accepted Stock Tally and Stock Service packages."""

from contextlib import contextmanager
from hashlib import sha256
import json
import os
from pathlib import Path
import platform
import re
import select
import shutil
import signal
import subprocess
import sys
from tempfile import TemporaryDirectory
import time

HERE = Path(__file__).resolve().parent
EXTERNAL = HERE.parents[1]
RENDERER = HERE / 'render_package.py'
TALLY = EXTERNAL / 'stock-tally'
SERVICE = EXTERNAL / 'stock-service'
PROJECTS = {
    'stock-tally': TALLY / 'runtimes' / 'node' / 'package.json',
    'stock-service': SERVICE / 'v4' / 'package.json',
}
VALID = json.loads((HERE / 'inputs' / 'stock-service.json').read_text())
INVALID = {
    'dependencies member': (HERE / 'fixtures' / 'invalid-dependencies.json').read_bytes(),
    'devDependencies member': json.dumps(dict(VALID, devDependencies={})).encode(),
    'private false': json.dumps(dict(VALID, private=False)).encode(),
    'missing test': json.dumps({k: v for k, v in VALID.items() if k != 'test'}).encode(),
    'node as string': json.dumps(dict(VALID, node='24')).encode(),
    'node as boolean': json.dumps(dict(VALID, node=True)).encode(),
    'unsupported node major': json.dumps(dict(VALID, node=23)).encode(),
    'scoped name': json.dumps(dict(VALID, name='@canon/stock-service')).encode(),
    'parent main path': json.dumps(dict(VALID, main='../service.cjs')).encode(),
    'multi-line start': json.dumps(dict(VALID, start='node service.cjs\nrm -rf x')).encode(),
    'duplicate name': b'{"name":"a","name":"b","private":true,"main":"a.cjs","node":24,"start":"node a.cjs","test":"node a.cjs"}',
    'non-object': b'[]',
}


def digest(data):
    return sha256(data).hexdigest()


def render(path):
    return subprocess.run([sys.executable, '-I', str(RENDERER), str(path)], capture_output=True, timeout=10)


def npm_env(home, **extra):
    return {'PATH': os.environ['PATH'], 'HOME': str(home), 'npm_config_cache': str(home / 'npm-cache'),
            'npm_config_update_notifier': 'false', **extra}


def npm(directory, home, *args, stdin=b'', **extra):
    return subprocess.run(['npm', '--silent', *args], cwd=directory, input=stdin, capture_output=True,
                          env=npm_env(home, **extra), timeout=120)


@contextmanager
def npm_server(directory, home, state_file):
    """The published Stock Service lifecycle, started through npm start."""
    child = subprocess.Popen(['npm', '--silent', 'start'], cwd=directory, stdout=subprocess.PIPE,
                             env=npm_env(home, PORT='0', STOCK_FILE=str(state_file)), start_new_session=True)
    try:
        assert select.select([child.stdout], [], [], 10)[0], 'Service did not start'
        ready = re.fullmatch(rb'LISTENING ([0-9]+)\n', child.stdout.readline())
        assert ready, 'Expected LISTENING <port>'
        yield int(ready[1])
    finally:
        os.killpg(child.pid, signal.SIGKILL)
        child.wait(timeout=5)
        child.stdout.close()


def main():
    result = {'tooling': {'python': platform.python_version(), 'node': subprocess.run(
        ['node', '--version'], capture_output=True, text=True).stdout.strip(), 'npm': subprocess.run(
        ['npm', '--version'], capture_output=True, text=True).stdout.strip(), 'platform': platform.platform()},
        'renderSha256': digest(RENDERER.read_bytes()), 'contractSha256': digest((HERE / 'node-package-v1.md').read_bytes()),
        'projects': {}, 'checks': []}
    checks = result['checks']
    rendered = {}

    started = time.perf_counter()
    for project in PROJECTS:
        runs = [render(HERE / 'inputs' / f'{project}.json') for _ in range(2)]
        assert all(run.returncode == 0 and run.stderr == b'' for run in runs), runs
        assert runs[0].stdout == runs[1].stdout, project
        rendered[project] = runs[0].stdout
    elapsed = time.perf_counter() - started
    result['repeatedRender'] = {'processes': 4, 'wallSeconds': round(elapsed, 3), 'modelCalls': 0}
    checks.append('two separate renders per project gave identical bytes')

    for project, accepted in PROJECTS.items():
        data = rendered[project]
        same = json.loads(data) == json.loads(accepted.read_bytes())
        assert same, project
        result['projects'][project] = {
            'inputSha256': digest((HERE / 'inputs' / f'{project}.json').read_bytes()),
            'outputSha256': digest(data), 'acceptedSha256': digest(accepted.read_bytes()),
            'semanticMatch': same, 'byteMatch': data == accepted.read_bytes(),
            'accepted': str(accepted.relative_to(EXTERNAL.parents[1])),
        }
    checks.append('each rendered manifest semantically equals its accepted package.json')

    with TemporaryDirectory(prefix='canon-node-package-format-') as directory:
        for project in PROJECTS:
            value = json.loads((HERE / 'inputs' / f'{project}.json').read_bytes())
            compact = Path(directory) / f'{project}.json'
            compact.write_bytes(json.dumps(dict(reversed(value.items())), separators=(',', ':')).encode())
            run = render(compact)
            assert run.returncode == 0 and run.stdout == rendered[project], project
    checks.append('compact, reordered copies of both inputs rendered the same bytes')

    changed = [render(HERE / 'fixtures' / 'stock-tally-renamed.json') for _ in range(2)]
    assert all(run.returncode == 0 for run in changed) and changed[0].stdout == changed[1].stdout
    before, after = json.loads(rendered['stock-tally']), json.loads(changed[0].stdout)
    differing = sorted(key for key in before if before[key] != after[key])
    assert differing == ['name'] and after['name'] == 'canon-stock-tally-cli', differing
    result['change'] = {'member': 'name', 'from': before['name'], 'to': after['name'],
                        'outputSha256': digest(changed[0].stdout), 'differingMembers': differing}
    checks.append('the rename input changed only the name member, deterministically')

    with TemporaryDirectory(prefix='canon-node-package-') as directory:
        temp = Path(directory)
        refused = {}
        for label, data in INVALID.items():
            path = temp / 'invalid.json'
            path.write_bytes(data)
            run = render(path)
            assert run.returncode == 2 and run.stdout == b'' and run.stderr.startswith(b'render_package: '), label
            refused[label] = run.stderr.decode().split(': ', 2)[2].strip()
        result['invalid'] = refused
        checks.append(f'{len(refused)} invalid inputs refused with exit 2 and no output')

        home = temp / 'home'
        home.mkdir()
        tally = temp / 'tally'
        tally.mkdir()
        (tally / 'package.json').write_bytes(rendered['stock-tally'])
        shutil.copy(TALLY / 'runtimes' / 'node' / 'smoke.test.cjs', tally)
        shutil.copy(TALLY / 'v2' / 'node' / 'stock-tally.cjs', tally)
        test = npm(tally, home, 'test')
        assert test.returncode == 0, test
        start = npm(tally, home, 'start', stdin=b'["a","1"]\n["A","-1"]\n')
        assert (start.returncode, start.stdout, start.stderr) == (0, b'[["A",0]]\n', b''), start
        csv = npm(tally, home, 'start', '--', '--format=csv', stdin=b'["a","1"]\n')
        direct = subprocess.run(['node', 'stock-tally.cjs', '--format=csv'], cwd=tally, input=b'["a","1"]\n',
                                capture_output=True, timeout=10)
        assert csv.returncode == 0 and (csv.stdout, csv.stderr) == (direct.stdout, direct.stderr), csv
        bad = npm(tally, home, 'start', stdin=b'not json\n')
        assert bad.returncode != 0, bad
        checks.append('Stock Tally: npm test passed; npm start grouped stdin, matched direct CSV output and failed on bad input')

        (tally / 'package.json').write_bytes(changed[0].stdout)
        renamed = npm(tally, home, 'test')
        assert renamed.returncode == 0, renamed
        checks.append('Stock Tally: npm test passed with the renamed manifest')

        (temp / 'v2').mkdir()
        shutil.copy(SERVICE / 'check.py', temp)
        shutil.copy(SERVICE / 'v2' / 'service.cjs', temp / 'v2')
        service = temp / 'v4'
        service.mkdir()
        for name in ('check.py', 'service.cjs'):
            shutil.copy(SERVICE / 'v4' / name, service)
        (service / 'package.json').write_bytes(rendered['stock-service'])
        test = npm(service, home, 'test')
        assert test.returncode == 0, test
        result['stockServiceTestStdout'] = test.stdout.decode().strip()
        sys.path.insert(0, str(temp))
        import check as base  # the copied published Stock Service check
        state = temp / 'state' / 'stock.json'
        state.parent.mkdir()
        for expected in ([], [['A', 2]]):
            with npm_server(service, home, state) as port:
                base.read_totals(port, expected)
                if not expected:
                    base.post(port, ['a', '2'])
                    base.read_totals(port, [['A', 2]])
        checks.append('Stock Service: v4 npm test passed; npm start served loopback totals and kept them across a restart')

    print(json.dumps(result, indent=2))


if __name__ == '__main__':
    main()
