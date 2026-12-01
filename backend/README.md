# Backend (FastAPI — Phase 13)

FastAPI service providing nearest-available ambulance assignment (`POST /api/dispatch/nearest`), AI demand forecasting (`GET /api/ai/demand`), analytics & audit summary (`GET /api/analytics/summary`), and OSRM routing proxy (`GET /api/routing/corridor`).

## Run server & tests

```powershell
cd "C:\Users\satya\Lifesaver complete app\Lifesaver-complete\backend"
python -m pytest -q
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```
