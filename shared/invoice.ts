import { z } from "zod";

export const ExtractedFieldSchema = z.object({
  value: z.string().nullable(),
  confidence: z.number().min(0).max(1),
  evidence: z.string(),
});

export const LineItemSchema = z.object({
  description: z.string(),
  quantity: z.number().nullable(),
  unitPrice: z.number().nullable(),
  amount: z.number().nullable(),
});

export const InvoiceExtractionSchema = z.object({
  vendor: ExtractedFieldSchema,
  invoiceNumber: ExtractedFieldSchema,
  invoiceDate: ExtractedFieldSchema,
  dueDate: ExtractedFieldSchema,
  lineItems: z.array(LineItemSchema),
  subtotal: z.number().nullable(),
  tax: z.number().nullable(),
  total: z.number().nullable(),
  currency: z.string().nullable(),
});

export type InvoiceExtraction = z.infer<typeof InvoiceExtractionSchema>;

export function createEmptyInvoice(): InvoiceExtraction {
  const field = () => ({ value: null, confidence: 0, evidence: "" });
  return {
    vendor: field(), invoiceNumber: field(), invoiceDate: field(), dueDate: field(),
    lineItems: [], subtotal: null, tax: null, total: null, currency: null,
  };
}

export interface InvoiceAudit {
  flags: string[];
  duplicate: boolean;
}

function normalizedKey(value: string | null): string {
  return value?.trim().toLocaleLowerCase().replace(/\s+/g, " ") ?? "";
}

export function auditInvoice(
  invoice: InvoiceExtraction,
  previouslySeen: Array<{ vendor: string; invoiceNumber: string }> = [],
): InvoiceAudit {
  const flags: string[] = [];

  const requiredFields: Array<[string, InvoiceExtraction["vendor"]]> = [
    ["Vendor", invoice.vendor],
    ["Invoice number", invoice.invoiceNumber],
    ["Invoice date", invoice.invoiceDate],
  ];

  for (const [label, field] of requiredFields) {
    if (!field.value?.trim()) {
      flags.push(`${label} is missing; check the original document.`);
    } else if (field.confidence < 0.65) {
      flags.push(`${label} has low extraction confidence; verify it.`);
    }
  }

  for (const [label, amount] of [
    ["Subtotal", invoice.subtotal], ["Tax", invoice.tax], ["Total", invoice.total],
  ] as const) {
    if (amount === null) flags.push(`${label} is missing; check the original document.`);
  }

  if (!invoice.currency || !/^[A-Z]{3}$/.test(invoice.currency)) {
    flags.push("Currency is missing or invalid; use a three-letter currency code.");
  }

  for (const [label, field] of [["Invoice date", invoice.invoiceDate], ["Due date", invoice.dueDate]] as const) {
    if (field.value) {
      const date = new Date(`${field.value}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(field.value) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== field.value) {
        flags.push(`${label} is not a valid YYYY-MM-DD date.`);
      }
    }
  }

  if (invoice.lineItems.length === 0) {
    flags.push("No line items were found; check the original document.");
  }
  invoice.lineItems.forEach((item, index) => {
    if (!item.description.trim() || item.amount === null) {
      flags.push(`Line ${index + 1} is missing a description or amount.`);
    }
    if (item.quantity !== null && item.unitPrice !== null && item.amount !== null &&
      Math.abs(item.quantity * item.unitPrice - item.amount) > 0.02) {
      flags.push(`Line ${index + 1}: quantity times unit price does not match the amount.`);
    }
  });

  if (
    invoice.subtotal !== null &&
    invoice.tax !== null &&
    invoice.total !== null &&
    Math.abs(invoice.subtotal + invoice.tax - invoice.total) > 0.02
  ) {
    flags.push("Subtotal plus tax does not match the invoice total.");
  }

  const lineAmounts = invoice.lineItems.map((item) => item.amount);
  if (
    invoice.subtotal !== null &&
    lineAmounts.length > 0 &&
    lineAmounts.every((amount): amount is number => amount !== null) &&
    Math.abs(lineAmounts.reduce((sum, amount) => sum + amount, 0) - invoice.subtotal) > 0.02
  ) {
    flags.push("Line item amounts do not add up to the subtotal.");
  }

  const vendor = normalizedKey(invoice.vendor.value);
  const invoiceNumber = normalizedKey(invoice.invoiceNumber.value);
  const duplicate =
    vendor.length > 0 &&
    invoiceNumber.length > 0 &&
    previouslySeen.some(
      (seen) =>
        normalizedKey(seen.vendor) === vendor &&
        normalizedKey(seen.invoiceNumber) === invoiceNumber,
    );

  if (duplicate) {
    flags.push("This vendor and invoice number were already reviewed in this session.");
  }

  return { flags, duplicate };
}

export const SAMPLE_INVOICE: InvoiceExtraction = {
  vendor: { value: "Northstar Office Supplies", confidence: 0.98, evidence: "Northstar Office Supplies" },
  invoiceNumber: { value: "NS-10482", confidence: 0.97, evidence: "Invoice No. NS-10482" },
  invoiceDate: { value: "2026-11-18", confidence: 0.96, evidence: "Invoice date: 18 Nov 2026" },
  dueDate: { value: "2026-12-18", confidence: 0.95, evidence: "Payment due: 18 Dec 2026" },
  lineItems: [
    { description: "Recycled paper, box of 5", quantity: 4, unitPrice: 18.5, amount: 74 },
    { description: "Black toner cartridge", quantity: 2, unitPrice: 62.5, amount: 125 },
  ],
  subtotal: 199,
  tax: 39.8,
  total: 238.8,
  currency: "GBP",
};
