# Internal Purchase Order (PO) Approval Tool

**Admission Number:** 23JE1032  
**Name:** Thummala Thivikram 

---

## Live URL & Test Logins

- **Live App URL:** https://two3je1032-mcaffeine-fde-frontend.onrender.com
- **Backend API URL:** https://two3je1032-mcaffeine-fde-backend.onrender.com
- **Health Check:** https://two3je1032-mcaffeine-fde-backend.onrender.com/health

### Test Users

#### Creators
- **creator1** 
  - username: **creator1**
  - email: creator1@pepbrands.internal
  - password: **Creator1@2026**
- **creator2** 
  - username: **creator2**
  - email: creator2@pepbrands.internal
  - password: **Creator2@2026**

#### Approvers
- **approver1** 
  - username: **approver1**
  - email: approver1@pepbrands.internal
  - password: **Approver1@2026**

#### Lead (Creator + Approver)
- **lead1** 
  - username: **lead1**
  - email: lead1@pepbrands.internal
  - password: **Lead1@2026**

## Part 1 Status (Digital PDF Reading)

- **Level 1 (Header & Totals Extraction) — Implemented:** Uploads a digital PDF (max 5 MB), extracts **po_number**, **po_date** (normalized to ISO YYYY-MM-DD, displayed as DD-MM-YYYY), **vendor_name**, and **document_total** (handling ₹, Rs., INR, and Indian commas), saves extraction_method (**text_layer**), and opens the editable review form.
- **Level 2 (Line Items Extraction) — Implemented:** Coordinate-aware table parser (**pdfjs-dist**) extracts **sku**, **description** (merging wrapped continuation lines such as MC-027 in sample_1_digital.pdf), **quantity**, **unit_price**, and **line_total** into an editable table.
- **Server-Side Checks (1–5) — Implemented:** Validates required fields, positive numbers, line maths (qty × unit_price = line_total within ₹1), PO maths (sum of line totals = document_total within ₹1, or "Line items not checked" warning when 0 lines exist), and DB **UNIQUE** duplicate po_number rejection (**409**, without exposing owner or contents).
- **Garbled / Scanned PDFs (sample_4_garbled.pdf) — Fallback to Manual Entry:** Detected by the text-readability gate (**manual_unreadable**). The original PDF is stored in Supabase Storage so the creator can open it while entering PO details manually; no garbage text is filled into the form. OCR is skipped.

---

## How to Run Locally

### Prerequisites
- **Node.js 18+** and **npm** (tested on Node 22)
- **Git**
- A **Supabase** project with:
  - PostgreSQL **Session Pooler** connection string (DATABASE_URL)
  - A **private** Storage bucket (SUPABASE_BUCKET)

### 1. Clone the Repository
```bash
git clone https://github.com/<your-username>/23JE1032_mCaffeine_FDE.git
cd 23JE1032_mCaffeine_FDE
```

### 2. Backend Installation & Setup
```bash
cd backend
npm install
npm run db:setup # Initialize the database tables + seed the test users
npm run dev
```

*Run the automated tests:*
```bash
npm test
```

### 3. Frontend Installation & Setup
Open a new terminal from the project root:
```bash
cd frontend
npm install
npm run dev          
```

---

## Architecture & Upload Request Journey

### System Architecture
```mermaid
flowchart LR
    Browser["Browser (React + Vite)"] -- "1. HTTPS + JWT" --> Backend["Backend (Express on Render)"]
    Backend -- "2. Upload PDF / Signed URL" --> Storage["Supabase Private Storage"]
    Backend -- "3. SQL Transactions" --> DB["Supabase PostgreSQL"]
    Backend -- "4. JSON + Signed PDF URL" --> Browser
```

### Upload Request Journey (browser → backend → storage → database → response)
```mermaid
sequenceDiagram
    participant B as Browser (React)
    participant S as Backend (Express)
    participant O as Storage (Supabase Bucket)
    participant D as Database (Supabase Postgres)

    B->>S: POST /api/pos/upload (JWT + PDF <= 5 MB)
    S->>S: authenticate, requireRole(CREATOR), multer RAM buffer, %PDF- check
    S->>S: pdfParser (readability gate + L1/L2) + validatePo
    S->>D: Pre-check po_number exists?
    alt Duplicate po_number
        D-->>S: Exists
        S-->>B: 409 Conflict (skips storage upload)
    else New PO or unreadable PDF
        S->>O: uploadPdf(buffer)
        O-->>S: storageKey
        S->>D: BEGIN -> INSERT purchase_orders + po_line_items -> COMMIT
        Note over S,D: On 23505/error: ROLLBACK + deletePdf(storageKey)
        S->>O: getSignedPdfUrl(storageKey, 300s)
        O-->>S: signed pdf_url
        S-->>B: 201 Created { po, line_items, actions, pdf_url, validation }
    end
```

1. **Browser → Backend:** Creator picks a PDF in **UploadPoModal**. **Express** verifies JWT + **CREATOR** role, buffers the file in RAM via **multer** (max 5 MB, no disk writes), checks %PDF- bytes, parses text with **pdfjs-dist**, and runs **validatePo**.
2. **Duplicate Pre-check → Storage:** If a PO number was extracted, the backend checks **purchase_orders** first and returns **409** immediately on duplicates without uploading to storage; otherwise **uploadPdf** stores the PDF in the private Supabase bucket.
3. **Database → Rollback Safety:** A PostgreSQL transaction inserts the **DRAFT** into **purchase_orders** (NULL fields if **manual_unreadable**) and **po_line_items**. If the insert fails (e.g., race-condition **23505**), the transaction rolls back and **deletePdf** removes the uploaded file.
4. **Backend → Browser Response:** The backend generates a 5-minute signed URL, attaches **validation** errors/warnings, and returns **201** so **PODetail** opens with highlighted errors or manual entry.

---

## PDF Readability Gate & Adding OCR

### Detecting Readable vs. Unreadable PDFs
In **pdfParser.js**, using **pdfjs-dist**, individual text tokens are extracted with their (x, y) page coordinates, grouping tokens whose y-coordinates sit within 3 points of each other and sorting them left-to-right by x to reconstruct clean visual lines. The reconstructed text is classified as readable only if it passes all four checks (otherwise it falls back to **manual_unreadable** with empty fields):

1. **Minimum length:** At least 40 non-whitespace characters (filters blank/scanned image PDFs).
2. **Character sanity:** At least 90% printable ASCII or ₹ (catches garbled font encodings like sample_4_garbled.pdf).
3. **Word density:** At least 15 alphanumeric words.
4. **Domain relevance:** At least 3 PO anchor keywords (purchase order, po, date, vendor, supplier, total, qty, quantity, price, rate, amount, sku, description).

On **sample_4_garbled.pdf**, the text layer contains garbled symbols (printableRatio: 0.113, wordCount: 3, anchorHits: 0), so it is flagged as **manual_unreadable** and returns null data instead of filling the form with garbage.

### Adding OCR to the App
When **checkReadability** returns false (unreadable PDF), we can render each PDF page as a PNG image (using **pdfjs-dist** with **@napi-rs/canvas** or **pdftoppm**), run OCR (like **tesseract.js** or a vision API) to extract the text lines, and pass them straight into our existing parsePoHeader, parseLineItems, and validatePo pipeline. Existing validator then runs all 5 checks (required fields, valid numbers, line-item math, PO total math, and duplicate PO number checks) automatically and flags any errors for manual review before submission.

---

## Access Control (401 / 403 / 404) & Where Checks Live

| Status | Meaning | Where Enforced |
| --- | --- | --- |
| **401** | Missing or invalid JWT token | **authenticate** (middleware.js) |
| **403** | Wrong role, or approving/rejecting own PO (**lead1**) | **requireRole** (middleware.js) & self-check (poRoutes.js) |
| **404** | PO missing, or belongs to another creator | **canViewPo** & owner checks (poRoutes.js) |

**Why 404 over 403:** Hides whether another creator's PO ID exists.

**State & Audit Rules (poRoutes.js & schema.sql):**
- Creators can edit/submit only **DRAFT** or **REJECTED** POs (**409** if locked; **400** if validation fails on submit).
- Approvers can decide only **SUBMITTED** POs with a non-empty reject reason (**400** if blank). Approve/reject run inside a transaction with an atomic conditional update (**409** on duplicate decision) and append to **po_actions** (no update/delete routes).

---

## Key Decisions & Libraries

### Libraries Used
- **@supabase/supabase-js** (^2.49.1) — Uploads PO PDFs to a private Supabase Storage bucket, generates short-lived signed URLs, and deletes orphaned files on rollback.
- **bcryptjs** (^2.4.3) — Hashes seeded user passwords and verifies credentials during login.
- **cors** (^2.8.5) — Configures Cross-Origin Resource Sharing so the deployed React frontend can call the Express API.
- **dotenv** (^16.4.7) — Loads environment variables (DATABASE_URL, JWT_SECRET, Supabase keys) from .env in local development.
- **express** (^4.21.2) — Powers the REST API server, routing, JSON parsing, and centralized error handling.
- **jsonwebtoken** (^9.0.2) — Signs and verifies Bearer JWT tokens for stateless authentication.
- **multer** (^1.4.5-lts.1) — Parses multipart/form-data PDF uploads directly into RAM (memoryStorage(), 5 MB max) without touching local disk.
- **pdfjs-dist** (^4.10.38) — Extracts text items and (x, y) coordinates from digital PDFs for garble detection, header fields, and wrapped line items.
- **pg** (^8.13.3) — Connects to Supabase PostgreSQL via connection pooling and runs parameterized SQL transactions.
- **pino** (^9.6.0) — Emits structured JSON logs with ISO timestamps while redacting auth headers and passwords.

### Key Decisions
- **No starter template used** — built from scratch with **React 19 + Vite 6**  and **Node.js + Express** .
- **PostgreSQL (pg) + Supabase Session Pooler:** Used raw parameterized SQL with transactions and a **UNIQUE(po_number)** constraint. Switched to Supabase's **Session Pooler** URI so IPv4-only environments (Render free tier) connect reliably.
- **Exact money & ISO dates (validator.js):** Stored po_date as **DATE** (YYYY-MM-DD, shown as DD-MM-YYYY) and money as **NUMERIC(14,2)**, performing all math checks in **integer paise** (parseMoneyToPaise, ₹1 = 100 paise tolerance) to avoid floating-point errors.
- **Private Supabase Storage (@supabase/supabase-js) + multer:** **memoryStorage()** keeps uploads off disk (5 MB max); authorized GET /api/pos/:id requests generate **5-minute signed URLs**.
- **Coordinate-aware PDF parsing (pdfjs-dist):** Preserves (x, y) positions so side-by-side headers (PO Number / PO Date), wrapped descriptions (MC-027), and rows without SKUs parse cleanly; pdfDoc.destroy() frees buffers after each request.
- **Auth, Logging & Tests:** **bcryptjs**, **jsonwebtoken**, **pino** (ISO-timestamped JSON logs with auth/password redaction; no stack traces returned to clients), and Node's built-in **node:test** (validator.test.js, pdfParser.test.js, workflow.test.js).

---

## Known Limitations & Next Steps

### Known Limitations
- **No OCR:** Scanned or garbled-text PDFs (sample_4_garbled.pdf) require manual entry via the stored original PDF.
- **Template assumptions:** The table parser relies on a single header row (SKU / Description / Qty / Unit Price / Amount); other layouts (such as sample_4's boxed header + Sr. column) or multi-page tables with repeated headers would need additional parser rules or manual edits.
- **Free-tier cold starts & pausing:** Render free tier sleeps after inactivity (~30–60s first request), and Supabase free tier pauses after ~7 days without activity (resume from the Supabase dashboard if paused).
- **No Draft deletion:** Unfinished drafts and their stored PDFs remain in PostgreSQL/Storage until completed.

### Next Steps
- Add **OCR fallback** (**tesseract.js** / cloud OCR) for scanned/garbled PDFs and extend header/column rules for boxed templates.
- Add **DELETE /api/pos/:id** for creators to discard abandoned DRAFTs (cleaning up the Supabase Storage object).
- Add **pagination and search** on GET /api/pos as PO volume grows for better performance.