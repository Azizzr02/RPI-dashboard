# Backend

FastAPI backend for the BMS dashboard.

## Setup

1) Create a virtual environment

```bash
python -m venv venv
venv\Scripts\activate
```

2) Install dependencies

```bash
pip install -r requirements.txt
```

3) Run the server

```bash
python -m uvicorn api.main:app --host 0.0.0.0 --port 8000 --reload
```

## Environment

Set the CAN interface in `backend/core/bms_config.py` or use an env file if you have one.
