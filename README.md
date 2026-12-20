# SmartFind — AI-Powered Campus Lost & Found System

SmartFind helps students report lost or found belongings, discover potential matches via AI semantic matching (`all-MiniLM-L6-v2`), verify ownership through private proof claims, and complete physical handovers with short-lived OTP verification.

## Repository Structure

```text
SmartFind/
├── frontend/      # React + TypeScript + Vite + Tailwind CSS
├── backend/       # Node.js + Express + TypeScript + Prisma + PostgreSQL
├── ai-service/    # Python + FastAPI + Sentence Transformers (CPU)
├── docs/          # OpenAPI contract and architecture docs
├── .env.example   # Shared environment variable reference
└── README.md
```

## Architecture Overview

- **Public API**: Only the Express backend (`/api/v1`) is exposed to the frontend and clients.
- **Database**: PostgreSQL managed via Prisma ORM (`backend/prisma/schema.prisma`).
- **AI Service**: Internal FastAPI service generating 384-d `all-MiniLM-L6-v2` embeddings on CPU. If unavailable, report creation and keyword search continue functioning normally.
- **Image Storage**: Supabase Storage via backend-authorized signed upload URLs (max 3 images per report).
- **API Contract**: Documented in [`docs/openapi.yaml`](docs/openapi.yaml).

## Local Development Commands

### 1. Database
Ensure PostgreSQL is running and `backend/.env` has a valid `DATABASE_URL`:
```bash
cd backend
npm install
npx prisma generate
npx prisma migrate dev
```

### 2. Backend (`http://localhost:4000`)
```bash
cd backend
npm run dev
```

### 3. AI Service (`http://localhost:8000`)
```bash
cd ai-service
python -m venv .venv
# Windows PowerShell: .venv\Scripts\Activate.ps1
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

### 4. Frontend (`http://localhost:5173`)
```bash
cd frontend
npm install
npm run dev
```

