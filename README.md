# The Invoice That Almost Got Paid: Karthik Reddy

## The problem, in my words

Clerks need invoice data extracted from PDFs and scans without mistaking an AI guess for a verified fact. This demo shows extracted fields, the evidence text and confidence, basic arithmetic and duplicate checks, and keeps a person responsible for reviewing the source.

## Questions I asked (and the answers), and questions I'd still ask

This is a challenge prototype; no council contact or real invoice data was available. I would ask:

- Which invoice formats, languages, currencies, and maximum document sizes are common?
- What counts as a duplicate (supplier plus invoice number, or also amount/date)?
- Which accounting system must receive reviewed data, and what export format does it accept?
- May invoice text be sent to an external AI provider? What retention, residency, and access rules apply?
- What confidence threshold and approval/audit trail are required?
- Who can use the tool, and how should access and retention be controlled?

## Assumptions I made

- Use synthetic invoices for the demo; never upload real council invoices without approval.
- English-language PDFs and common image formats are enough to demonstrate the flow.
- Invoice numbers are compared within a single browser session using normalized supplier and invoice number.
- A clerk, not the AI, decides whether the invoice is correct. There is no payment or accounting integration.
- Free-tier service quotas can change. When AI is not configured or available, the app reports that rather than pretending extraction succeeded.

## What I built and how to run it

### Stack and design

- React + TypeScript + Vite frontend.
- PDF.js extracts selectable PDF text; Tesseract.js runs OCR in the browser for image files and scanned PDF pages.
- `frontend/` contains the UI and browser document processing; `backend/` contains extraction logic and tests.
- A TypeScript Vercel serverless function sends extracted text to the Gemini API. The API key remains server-side.
- `shared/` contains the invoice response schema used by both sides. A tiny root `api/` adapter exposes the backend handler using Vercel's expected function route.
- Zod validates the AI response. Deterministic checks flag missing fields, low-confidence critical fields, arithmetic differences, and session duplicates.
- All extracted fields, currency, and line items are editable. A blank manual-entry flow and extraction retry remain available if AI is unavailable.
- PDFs use a PDF.js-rendered first-page image for the inline preview, with a separate link to open the full original PDF. No embedded native PDF viewer is required.
- Additional checks cover invalid dates, currency-code format, incomplete line items, and quantity-times-price mismatches. Evidence not found in the submitted text lowers the field's confidence to zero; matching an excerpt is not proof that the field is correct.
- JSON export includes corrections, original AI extraction when present, source filename, review confirmation, and outstanding flags. Editing any field clears review confirmation. `paymentApproved` is always `false`.
- No database, invoice storage, authentication, payment action, or persistence between sessions.

### Local setup

1. Install Node.js 22 (the version used for local verification).
2. Run `npm ci` to install the locked dependencies.
3. Copy `.env.example` to `.env.local` and set `GEMINI_API_KEY` to a Gemini API key. Optionally set `GEMINI_MODEL`; the default is `gemini-3.5-flash-lite`. Google rejected the former `gemini-2.5-flash` default as unavailable to new users during live configuration testing. Confirm the selected model's free-tier availability for your project in AI Studio; model availability alone does not establish free generation quota.
4. Run `npm run dev` and open the URL printed by Vite, normally `http://localhost:5173`. Vite serves both the frontend and the existing extraction handler locally; no second server or Vercel account is needed for local development. Restart after changing environment variables.
5. Upload a synthetic invoice, or choose **Load sample data** or **Enter manually**. Sample and manual entry do not require a key. PDFs are limited to 10 pages, files to 10 MB, and extracted text to 30,000 characters. OCR is English-only and downloads worker/language assets on first use, so it requires network access. Local OCR checks were performed in Chromium; other browsers and devices remain unverified.
6. Run `npm test` and `npm run build`.

The sample-data button exercises the review interface without a document or AI call. A real extraction needs a configured API key and remaining free-tier quota.

### Free-tier deployment

1. Push this folder's contents to your own Git repository and import it into a personal Vercel Hobby project. This downloaded folder did not contain Git history during verification.
2. Set **Root Directory** to the repository root, not `frontend`. Use the Vite preset, build command `npm run build`, and output directory `frontend/dist`. These build/output settings are already configured in `vercel.json`.
3. Use Node.js 22 in project settings. Add `GEMINI_API_KEY` to the server environment and optionally `GEMINI_MODEL`. Never put the key in a `VITE_` variable, source file, screenshot, or Git commit. Verify free quota is available for that model/key/region separately from Vercel hosting.
4. Deploy. The root `api/extract.ts` adapter exposes the backend at `/api/extract`, with a 30-second execution budget and a 25-second provider timeout. No separate backend hosting or database is required.
5. Test the public deployment with a synthetic PDF and image. If you add the key after deployment, redeploy. Check that reviewers can access the URL without your Vercel login.

Check current Vercel Hobby eligibility, quotas, and terms before deploying. Gemini usage has independent quotas and terms; there is no paid fallback. The public API has no application authentication or durable rate limiter, so an exposed link can consume the provider quota. Restrict sharing and configure appropriate platform protections before wider use. This is a challenge demo, not a production payment service.

## How I checked it works

See [verification-log.md](./verification-log.md). The Production build and all 25 tests passed locally. Browser checks exercised synthetic digital PDF extraction, PNG OCR, scanned-PDF OCR, editable fields, flags, duplicate detection, manual entry, JSON export, and responsive widths. Live Gemini extraction succeeded locally for both the deliberately incorrect and correct synthetic PDFs using `gemini-3.5-flash-lite`. Public Vercel deployment has not yet been verified.

## How I used AI tools

An AI coding assistant helped with architecture, implementation, regression tests, local browser checks, and documentation. Mocked provider tests are distinguished from live AI verification. AI-extracted values and confidence scores are not treated as authoritative or calibrated probabilities.

## What I'd do next with more time

- Test OCR and model extraction against a council-approved, anonymized invoice set and record field-level errors.
- Add authentication, access controls, retention policies, and an approved model/data-processing arrangement before any real invoice use.
- Integrate with the council's accounting workflow only after defining duplicate rules and audit requirements.
- Add stronger duplicate detection against a trusted existing invoice register, rather than only the current browser session.

## Submission summary

LedgerCheck is an invoice-review prototype for PDFs and scanned images. It combines browser-side text extraction/OCR with server-side Gemini extraction, then applies deterministic checks for missing fields, inconsistent amounts, and session duplicates. Reviewers can compare the source, correct every field and line item, and export a review record that never authorizes payment. The project is configured for a single Vercel deployment; live AI requires a privately configured Gemini key and available quota. See the verification log for completed checks and remaining limitations.

A public deployment URL and demo video have not been recorded in this repository yet.
