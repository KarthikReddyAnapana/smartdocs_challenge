import { useEffect, useMemo, useState } from "react";
import type { ChangeEvent } from "react";
import {
  auditInvoice,
  createEmptyInvoice,
  InvoiceExtractionSchema,
  SAMPLE_INVOICE,
} from "../../shared/invoice";
import type { InvoiceExtraction } from "../../shared/invoice";

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ACCEPTED_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];

function money(value: number | null, currency: string | null): string {
  if (value === null) return "Not found";
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: currency || "GBP",
    }).format(value);
  } catch {
    return `${currency || ""} ${value.toFixed(2)}`.trim();
  }
}

function App() {
  const [invoice, setInvoice] = useState<InvoiceExtraction | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [seen, setSeen] = useState<Array<{ vendor: string; invoiceNumber: string }>>([]);
  const [previewUrl, setPreviewUrl] = useState("");
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState("");
  const [verified, setVerified] = useState(false);
  const [editedFields, setEditedFields] = useState<string[]>([]);
  const [originalInvoice, setOriginalInvoice] = useState<InvoiceExtraction | null>(null);
  const [source, setSource] = useState<"sample" | "manual" | "ai">("manual");

  function markEdited(key: string) {
    setVerified(false);
    setEditedFields((previous) => previous.includes(key) ? previous : [...previous, key]);
  }

  function resetReview() {
    setVerified(false);
    setEditedFields([]);
    setOriginalInvoice(null);
  }

  function startManual() {
    if (invoice) remember(invoice);
    resetReview();
    setSource("manual");
    setInvoice(createEmptyInvoice());
    setError("");
    setNotice("Manual entry. No AI extraction was used for these fields.");
  }

  useEffect(() => {
    if (!file) {
      setPreviewUrl("");
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const audit = useMemo(
    () => (invoice ? auditInvoice(invoice, seen) : null),
    [invoice, seen],
  );
  const hasFlags = Boolean(audit?.flags.length);

  function remember(invoiceData: InvoiceExtraction) {
    const vendor = invoiceData.vendor.value?.trim();
    const invoiceNumber = invoiceData.invoiceNumber.value?.trim();
    if (vendor && invoiceNumber) {
      setSeen((previous) => [...previous, { vendor, invoiceNumber }]);
    }
  }

  function loadSample() {
    if (invoice) remember(invoice);
    resetReview();
    setSource("sample");
    setFile(null);
    setInvoice(SAMPLE_INVOICE);
    setError("");
    setNotice("Sample data only — no document or AI service was used.");
  }

  async function handleUpload(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0];
    event.target.value = "";
    if (!selected) return;
    if (!ACCEPTED_TYPES.includes(selected.type)) {
      setError("Choose a PDF, JPG, PNG, or WebP invoice.");
      return;
    }
    if (selected.size > MAX_FILE_BYTES) {
      setError("This demo supports files up to 10 MB.");
      return;
    }

    if (invoice) remember(invoice);
    setFile(selected);
    await processFile(selected);
  }

  async function processFile(selected: File) {
    setError("");
    setNotice("");
    setPdfPreviewUrl("");
    setInvoice(null);
    resetReview();
    setBusy(true);
    try {
      setProgress("Preparing document reader...");
      const { readInvoiceText } = await import("./lib/document");
      const text = await readInvoiceText(selected, setProgress, setPdfPreviewUrl);
      if (text.trim().length < 20) {
        throw new Error("Could not read enough text. Try a clearer scan or enter the fields manually.");
      }
      if (text.length > 30_000) throw new Error("This invoice contains too much text. Use a shorter document (30,000 characters maximum).");

      setProgress("Sending extracted text for AI review…");
      const response = await fetch("/api/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
        signal: AbortSignal.timeout(35_000),
      });
      const body: unknown = await response.json().catch(() => {
        throw new Error("The extraction service is unavailable. Retry or use manual entry.");
      });
      if (!response.ok) {
        const message =
          typeof body === "object" && body !== null && "error" in body &&
          typeof body.error === "string"
            ? body.error
            : "Invoice extraction failed.";
        throw new Error(message);
      }

      const result = InvoiceExtractionSchema.safeParse(body);
      if (!result.success) throw new Error("The extraction response was not in the expected format.");
      setInvoice(result.data);
      setOriginalInvoice(result.data);
      setSource("ai");
      setNotice("Extraction complete. Check every field against the original before using it.");
    } catch (caught) {
      setError(caught instanceof DOMException && caught.name === "TimeoutError"
        ? "The extraction request timed out. Retry or use manual entry."
        : caught instanceof Error ? caught.message : "Could not process this invoice.");
    } finally {
      setBusy(false);
      setProgress("");
    }
  }

  function updateField(
    key: "vendor" | "invoiceNumber" | "invoiceDate" | "dueDate",
    value: string,
  ) {
    markEdited(key);
    setInvoice((current) =>
      current
        ? { ...current, [key]: { ...current[key], value: value || null } }
        : current,
    );
  }

  function updateAmount(key: "subtotal" | "tax" | "total", value: string) {
    const amount = value.trim() === "" ? null : Number(value);
    if (amount !== null && !Number.isFinite(amount)) return;
    markEdited(key);
    setInvoice((current) => (current ? { ...current, [key]: amount } : current));
  }

  function updateLine(index: number, key: "description" | "quantity" | "unitPrice" | "amount", value: string) {
    const updated = key === "description" ? value : value.trim() === "" ? null : Number(value);
    if (typeof updated === "number" && !Number.isFinite(updated)) return;
    markEdited(`lineItems.${index}.${key}`);
    setInvoice((current) => current ? {
      ...current,
      lineItems: current.lineItems.map((item, position) => position === index ? { ...item, [key]: updated } : item),
    } : current);
  }

  function exportJson() {
    if (!invoice) return;
    const output = {
      ...invoice,
      review: {
        automatedFlags: audit?.flags ?? [],
        clerkVerified: verified,
        source,
        sourceFile: file?.name ?? null,
        exportedAt: new Date().toISOString(),
        editedFields,
        originalExtraction: originalInvoice,
        paymentApproved: false,
        note: "AI extraction is not payment approval.",
      },
    };
    const blob = new Blob([JSON.stringify(output, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${(invoice.invoiceNumber.value || "invoice").replace(/[^a-zA-Z0-9._-]/g, "_")}-review.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#" aria-label="LedgerCheck home">
          <span className="brand-mark">L</span>
          <span>ledgercheck</span>
        </a>
        <span className="topbar-note"><span className="status-dot" /> Review workspace</span>
      </header>

      <main className="main-content">
        <section className="intro">
          <p className="eyebrow">INVOICE INTAKE / DEMO</p>
          <h1>Invoice review</h1>
          <p className="intro-copy">
            Extract invoice data, check the numbers, and keep a person in control.
          </p>
        </section>

        <section className="workspace" aria-label="Invoice review workspace">
          <div className="left-column">
            <section className="card upload-card">
              <div className="section-heading">
                <div>
                  <p className="step-label">STEP 01</p>
                  <h2>Bring in an invoice</h2>
                </div>
                <span className="file-limit">PDF or image · 10 MB max</span>
              </div>
              <label className="dropzone" htmlFor="invoice-file">
                <span className="upload-icon" aria-hidden="true">↑</span>
                <span className="drop-title">{file ? file.name : "Choose a file to review"}</span>
                <span className="drop-hint">PDF, JPG, PNG or WebP</span>
                <span className="browse-button">Select invoice</span>
                <input
                  id="invoice-file"
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                  onChange={handleUpload}
                  disabled={busy}
                />
              </label>
              <div className="upload-actions">
                <button className="text-button" type="button" onClick={loadSample} disabled={busy}>
                  Load sample data
                </button>
                <span>Files are processed in this session only.</span>
              </div>
              <div className="upload-actions">
                <button className="text-button" type="button" onClick={startManual} disabled={busy}>Enter manually</button>
                {file && <button className="text-button" type="button" onClick={() => processFile(file)} disabled={busy}>Retry extraction</button>}
              </div>
              {busy && (
                <div className="progress-message" role="status">
                  <span className="spinner" /> {progress}
                </div>
              )}
              {error && <div className="message error-message" role="alert">{error}</div>}
              {notice && <div className="message notice-message" role="status">{notice}</div>}
            </section>

            {previewUrl && file && (
              <section className="card document-card">
                <div className="section-heading">
                  <div>
                    <p className="step-label">SOURCE DOCUMENT</p>
                    <h2>{file.name}</h2>
                  </div>
                  <span className="source-tag">Local preview</span>
                </div>
                {file.type === "application/pdf" ? (
                  <>
                    {pdfPreviewUrl
                      ? <img src={pdfPreviewUrl} className="document-preview image-preview" alt="First page of invoice PDF" />
                      : <p className="no-items">PDF preview unavailable.</p>}
                    <a className="text-button" href={previewUrl} target="_blank" rel="noopener noreferrer">Open original PDF</a>
                  </>
                ) : (
                  <img className="document-preview image-preview" src={previewUrl} alt="Uploaded invoice" />
                )}
              </section>
            )}

            <section className="privacy-note">
              <span className="lock-icon" aria-hidden="true">◇</span>
              <p><strong>Demo privacy:</strong> OCR happens in your browser. Extracted text is sent to the configured AI provider for analysis. Don’t upload real supplier invoices without approval.</p>
            </section>
          </div>

          <div className="right-column">
            <section className="card result-card">
              <div className="section-heading result-heading">
                <div>
                  <p className="step-label">STEP 02</p>
                  <h2>Review extracted details</h2>
                </div>
                {invoice && (
                  <span className={`review-pill ${hasFlags ? "needs-review" : "checks-pass"}`}>
                    {hasFlags ? "Needs a closer look" : "No automated flags"}
                  </span>
                )}
              </div>

              {!invoice ? (
                <div className="empty-state">
                  <div className="empty-illustration" aria-hidden="true">
                    <span className="paper-line line-one" />
                    <span className="paper-line line-two" />
                    <span className="paper-line line-three" />
                    <span className="paper-check">✓</span>
                  </div>
                  <h3>Your review starts here</h3>
                  <p>Upload an invoice or load sample data to see extracted fields and checks.</p>
                </div>
              ) : (
                <>
                  {audit && (
                    <div className={`audit-summary ${hasFlags ? "audit-alert" : "audit-ok"}`}>
                      <strong>{hasFlags ? "Human review required" : "Automated checks passed"}</strong>
                      <p>
                        {hasFlags
                          ? "Resolve or verify the flags below against the source document."
                          : "No issues were detected by these basic checks. A clerk must still verify the invoice."}
                      </p>
                      {audit.flags.length > 0 && (
                        <ul>
                          {audit.flags.map((flag) => <li key={flag}>{flag}</li>)}
                        </ul>
                      )}
                    </div>
                  )}

                  <div className="field-grid">
                    <label className="field">
                      <span>Currency</span>
                      <input maxLength={3} placeholder="GBP" value={invoice.currency ?? ""} onChange={(event) => {
                        markEdited("currency");
                        const currency = event.target.value.toUpperCase().replace(/[^A-Z]/g, "");
                        setInvoice((current) => current ? { ...current, currency: currency || null } : current);
                      }} />
                    </label>
                    <label className="field">
                      <span>Vendor</span>
                      <input value={invoice.vendor.value ?? ""} onChange={(event) => updateField("vendor", event.target.value)} />
                      <small>{editedFields.includes("vendor") ? "Edited · " : ""}{invoice.vendor.confidence < 0.65 ? "Low confidence · " : ""}Original source: {invoice.vendor.evidence || "not provided"}</small>
                    </label>
                    <label className="field">
                      <span>Invoice number</span>
                      <input value={invoice.invoiceNumber.value ?? ""} onChange={(event) => updateField("invoiceNumber", event.target.value)} />
                      <small>{editedFields.includes("invoiceNumber") ? "Edited · " : ""}{invoice.invoiceNumber.confidence < 0.65 ? "Low confidence · " : ""}Original source: {invoice.invoiceNumber.evidence || "not provided"}</small>
                    </label>
                    <label className="field">
                      <span>Invoice date</span>
                      <input value={invoice.invoiceDate.value ?? ""} onChange={(event) => updateField("invoiceDate", event.target.value)} placeholder="YYYY-MM-DD" />
                      <small>Source: {invoice.invoiceDate.evidence || "not provided"}</small>
                    </label>
                    <label className="field">
                      <span>Due date</span>
                      <input value={invoice.dueDate.value ?? ""} onChange={(event) => updateField("dueDate", event.target.value)} placeholder="YYYY-MM-DD" />
                      <small>Source: {invoice.dueDate.evidence || "not provided"}</small>
                    </label>
                  </div>

                  <div className="line-items">
                    <div className="subheading">
                      <h3>Line items</h3>
                      <span>{invoice.lineItems.length} found</span>
                    </div>
                    {invoice.lineItems.length === 0 ? (
                      <p className="no-items">No line items were confidently extracted.</p>
                    ) : (
                      <div className="table-scroll">
                        <table>
                          <thead><tr><th>Description</th><th>Qty</th><th>Unit price</th><th>Amount</th><th><span className="sr-only">Actions</span></th></tr></thead>
                          <tbody>
                            {invoice.lineItems.map((item, index) => (
                              <tr key={index}>
                                <td><input aria-label={`Line ${index + 1} description`} value={item.description} onChange={(event) => updateLine(index, "description", event.target.value)} /></td>
                                <td><input aria-label={`Line ${index + 1} quantity`} type="number" step="any" value={item.quantity ?? ""} onChange={(event) => updateLine(index, "quantity", event.target.value)} /></td>
                                <td><input aria-label={`Line ${index + 1} unit price`} type="number" step="0.01" value={item.unitPrice ?? ""} onChange={(event) => updateLine(index, "unitPrice", event.target.value)} /></td>
                                <td><input aria-label={`Line ${index + 1} amount`} type="number" step="0.01" value={item.amount ?? ""} onChange={(event) => updateLine(index, "amount", event.target.value)} /></td>
                                <td><button className="text-button" type="button" title="Remove line" aria-label={`Remove line ${index + 1}`} onClick={() => {
                                  markEdited("lineItems");
                                  setInvoice((current) => current ? { ...current, lineItems: current.lineItems.filter((_, position) => position !== index) } : current);
                                }}>Remove</button></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                    <button className="text-button add-line" type="button" onClick={() => {
                      markEdited("lineItems");
                      setInvoice((current) => current ? { ...current, lineItems: [...current.lineItems, { description: "", quantity: null, unitPrice: null, amount: null }] } : current);
                    }}>Add line item</button>
                  </div>
                  <div className="totals">
                    <label>
                      <span>Subtotal</span>
                      <input type="number" step="0.01" value={invoice.subtotal ?? ""} onChange={(event) => updateAmount("subtotal", event.target.value)} />
                    </label>
                    <label>
                      <span>Tax</span>
                      <input type="number" step="0.01" value={invoice.tax ?? ""} onChange={(event) => updateAmount("tax", event.target.value)} />
                    </label>
                    <label className="total-field">
                      <span>Total <small>{invoice.currency || ""}</small></span>
                      <input type="number" step="0.01" value={invoice.total ?? ""} onChange={(event) => updateAmount("total", event.target.value)} />
                    </label>
                  </div>
                  <p className="review-total">Invoice total: {money(invoice.total, invoice.currency)}</p>
                  <label className="verification-control">
                    <input type="checkbox" checked={verified} onChange={(event) => setVerified(event.target.checked)} />
                    <span>I checked the fields and any flags against the source document.</span>
                  </label>
                  <button className="export-button" type="button" onClick={exportJson}>
                    Export reviewed data <span aria-hidden="true">↓</span>
                  </button>
                  <p className="approval-disclaimer">Export is a review record only. It does not approve or initiate payment.</p>
                </>
              )}
            </section>
          </div>
        </section>
        <footer className="page-footer">
          <span>LEDGERCHECK · EARLY CAREERS CHALLENGE DEMO</span>
          <span>AI extraction can be wrong. Always verify against the original.</span>
        </footer>
      </main>
    </div>
  );
}

export default App;
