# SmartFind Architecture & Shared Contract (Phase 1)

## 1. Service Boundaries

- **Frontend (`frontend/`)**: React + Vite SPA. Communicates exclusively with Express `/api/v1` using HTTP-only session cookies (`credentials: 'include'`). Never holds Supabase service keys or calls the AI service directly.
- **Backend (`backend/`)**: Node.js + Express + TypeScript + Prisma + PostgreSQL. Public API gateway, session auth (`Argon2id` + SHA-256 hashed session tokens in DB), authorization, Supabase Storage signed upload authorization, matching orchestration, ownership verification, OTP handover transactions, and notifications.
- **AI Service (`ai-service/`)**: Internal Python FastAPI microservice running `sentence-transformers/all-MiniLM-L6-v2` on CPU (`GET /health`, `POST /embed`, `POST /similarity`). Only called by the Express backend.

## 2. Shared Data & API Conventions

- **Base Path**: `/api/v1`
- **Success Envelope**: `{ "success": true, "data": ..., "meta"?: { "page", "limit", "total", "totalPages" } }`
- **Error Envelope**: `{ "success": false, "error": { "code": "...", "message": "...", "details"?: ... } }`
- **Session Auth**: HTTP-only cookie (`smartfind_sid`), `SameSite=Lax`, `Secure` in production. Public registration always sets `role = STUDENT`.
- **Categories**: `ELECTRONICS`, `ID_CARDS`, `WALLETS`, `KEYS`, `BAGS`, `BOOKS`, `CLOTHING`, `ACCESSORIES`, `OTHER`.

## 3. Privacy & Security Rules

1. `ItemReport.privateDetails` on `FOUND` reports is returned only to the report author and `ADMIN` users; omitted from public browse and non-author detail views.
2. `OwnershipClaim` records (`privateProof`, `supportingEvidence`, `additionalDetails`) are visible only to the claimant, the target `FOUND` report author, and `ADMIN` users.
3. AI matching (`0.65 * semantic + 0.20 * category + 0.10 * location + 0.05 * date`) provides heuristic ranking only and never auto-approves claims.
4. If the AI service is unavailable, report CRUD and PostgreSQL keyword search remain operational.
5. Handover OTPs are cryptographically random, stored only as hashes (`otpHash`), expire in 10 minutes, lock after 5 failed attempts, and complete inside a Prisma `$transaction` that marks the handover `COMPLETED` and resolves the related report(s).

## 4. Developer B Frontend Integration Notes

- **Pagination Metadata (`meta`)**: Paginated endpoints (`GET /api/v1/reports` and `GET /api/v1/reports/:id/matches`) return `{ success: true, data: [...], meta: { page, limit, total, totalPages } }`. The Phase 1 helper `apiRequest<T>` in `frontend/src/lib/api.ts` currently returns only `payload.data` and drops `payload.meta`; add a companion `apiRequestWithMeta<T, M>` helper before wiring paginated browse and match views.

