# Bottleneck Calculator prototype

Static site, no build step, no CDN. Serve this folder over HTTP (fetch of the
parts JSON will not work from a file:// page in most browsers):

    python3 -m http.server 8765 --directory ~/workspace/bottleneck-calculator/site

Then open http://127.0.0.1:8765/

Features: searchable CPU/GPU comboboxes (3,120 core parts), brand chips,
resolution/RAM/PSU/refresh, advanced options (storage/fans adjust the rough
power allowance; the rest are recorded notes with no numeric effect), compare
two builds by specifications and rough power, best-match pending state,
shareable validated URL state, recent-checks history, dark/light theme.

Data: data/parts.search.json plus the static API under api/v1/ (meta,
hardware, cpus, gpus), rebuilt by ../scripts/build_static_api.py. TechAPI
CC BY-SA 4.0, attribution in the footer and in every API file.
Performance verdicts are intentionally pending: computeModel() in app.js is
the single plug-in point for licensed UL data or a measured validation set.
No bottleneck percentage or FPS is invented.

Tests: node --check app.js; see ../CODE-AUDIT-FIXES-2026-12-18.md for the
audit, fixes and test evidence.
