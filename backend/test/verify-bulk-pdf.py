"""Verify the PDF emitted by bulk-pdf.test.mjs (KEEP_BULK_TEST=1).
Usage: python verify-bulk-pdf.py PATH EXPECTED_ROWS ID|PRD
Requires PyMuPDF. Checks every printed ID in order without a full-document array.
"""
import re
import sys
import fitz

path, expected, prefix = sys.argv[1:]
assert prefix in {"ID", "PRD"}
n = 0
with fitz.open(path) as doc:
    for page in doc:
        for number in re.findall(r"\b" + prefix + r"-(\d+)\b", page.get_text()):
            n += 1
            assert int(number) == n, (page.number + 1, n, number)
    assert n == int(expected), (n, expected)
    print(f"Verified all {n:,} sequential IDs across {len(doc):,} pages.")
