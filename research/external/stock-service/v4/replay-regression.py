"""Run an earlier Stock Tally evaluator against the v4 source."""
import argparse
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
import sys

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('version', choices=['v1', 'v2', 'v3'])
args = parser.parse_args()
here = Path(__file__).resolve().parent
root = here.parent
file = root / 'check.py' if args.version == 'v1' else root / args.version / 'check.py'
spec = spec_from_file_location('v4_regression_' + args.version, file)
evaluator = module_from_spec(spec)
sys.path.insert(0, str(root))
spec.loader.exec_module(evaluator)
if args.version == 'v1':
    evaluator.SOURCE = here / 'service.cjs'
else:
    evaluator.HERE = here
evaluator.main()
