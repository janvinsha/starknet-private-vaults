"""Runs the NAV program on the sample input and checks its output against the fixture.

The fixture output is what the strategy server computes for the same input, so this keeps
the Cairo program and the TypeScript hashing in step.
"""

import json
import pathlib
import subprocess
import sys

PRIME = 2**251 + 17 * 2**192 + 1
root = pathlib.Path(__file__).resolve().parent.parent

run = subprocess.run(
    [
        "scarb",
        "execute",
        "--arguments-file",
        "fixtures/sample_input.json",
        "--print-program-output",
    ],
    cwd=root,
    check=True,
    capture_output=True,
    text=True,
)
lines = run.stdout.splitlines()
start = lines.index("Program output:") + 1
got = []
for line in lines[start:]:
    try:
        got.append(int(line.strip()) % PRIME)
    except ValueError:
        break
expected = [int(x, 16) for x in json.loads((root / "fixtures/sample_output.json").read_text())]
if got != expected:
    print("NAV program output does not match the fixture", file=sys.stderr)
    print("got:     ", [hex(x) for x in got], file=sys.stderr)
    print("expected:", [hex(x) for x in expected], file=sys.stderr)
    sys.exit(1)
print(f"NAV program output matches the fixture ({len(got)} felts)")
