# Relationship safety review — v1.0.14

The reported Olist screenshot contains 13 candidates, including six many-to-many overlaps. This is not proof that the upload failed: all nine tables were processed. Direct many-to-many joins must remain disabled to prevent multiplying order totals.

- Seven lookup links can be shown as verified where key uniqueness and coverage pass existing checks.
- Order items, payments and reviews are separate facts. Once the server has successfully built its verified order-level model, their three cross-fact candidates are annotated with that orders bridge. Business insights already aggregates each fact separately by order ID. No raw many-to-many join is enabled.
- Three postal-code relationships are geographic comparisons, not entity identity. They cannot enrich source rows even if both sides happen to be unique. Shared key frequency previews remain available.
- Other unresolved many-to-many candidates stay blocked for review.
- Relationship cards distinguish these categories, show shorter table names with original filenames in details, keep row and distinct-key coverage separate, and avoid cramped status text.
- New offline reports preserve the same safe terminology; historical snapshots cannot be assumed to have an already verified order bridge.

Verification: a synthetic nine-table Olist-style ZIP produces 13 candidates (7 lookup, 3 bridge, 3 geography), with correct order, sales, payment and review totals and filtered totals. A unique-postal-code fixture cannot leak seller attributes; a fixture without the verified order hub cannot receive bridge status. The historical Olist HTML fixture is checked for preserved data and renderability, not treated as fresh raw data. The actual uploaded ZIP in the screenshot was not provided for a full rerun. After deployment, re-import that ZIP for new server metadata. No storage schema changes or paid infrastructure required.
