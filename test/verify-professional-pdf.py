"""Optional physical PDF regression; requires PyMuPDF.
Run the professional-pdf.test.mjs fixture with SMARTDATA_PDF_TEST_OUTPUT,
then run this script against the generated test-inventory PDF.
"""
import re
import sys
import fitz

doc = fitz.open(sys.argv[1])
all_ids = []
for number, page in enumerate(doc, 1):
    text = page.get_text()
    assert f"Page {number} of {len(doc)}" in text
    ids = re.findall(r"PRD-(\d{4})", text)
    all_ids.extend(map(int, ids))
    if ids:
        match = re.search(r"Data Table(?: — Continued)? \| Rows ([\d,]+) to ([\d,]+)", text)
        assert match
        assert int(match[1].replace(",", "")) == int(ids[0]) - 1000
        assert int(match[2].replace(",", "")) == int(ids[-1]) - 1000
        words = page.get_text("words")
        for w in words:
            if not re.fullmatch(r"PRD-\d{4}", w[4]):
                continue
            i = int(w[4][4:]) - 1001
            aligned = sorted((z for z in words if abs(z[1] - w[1]) < .5), key=lambda z: z[0])
            actual = [z[4] for z in aligned if z[0] > 250 and z[4] not in ("In", "Stock", "Low")]
            expected = ["$12.71" if i % 2 else "$6.40", "$10.27", "125", "9" if i == 51 else "0" if i == 52 else "45", "80", "20"]
            assert actual == expected, (number, i, actual, expected)
    for x0, y0, x1, y1, *_ in page.get_text("words"):
        assert x0 >= 27.5 and x1 <= page.rect.width - 27.5
        assert y0 >= 24 and y1 <= page.rect.height - 5
assert all_ids == list(range(1001, 2001)), all_ids
print(f"Verified {len(doc)} PDF pages; 1,000 ordered IDs; 6,000 numeric cells aligned with their source row; page ranges and footers; all text within page margins.")
