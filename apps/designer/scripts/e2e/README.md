# Designer e2e smoke test

Drives the designer UI in a real browser (Chromium): manifest validation
(valid + invalid), UI schema live preview with bindings + event dispatch,
theme preview, and the full build → offline-validation → download round trip.

## Run

```bash
cd ../../MCSL-Plugin-Designer
pnpm dev        # port 5174
pip install playwright && python -m playwright install chromium
python3 designer_smoke.py
```
