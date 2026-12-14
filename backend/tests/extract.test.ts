import type { VercelRequest, VercelResponse } from "@vercel/node";
import { afterEach, describe, expect, it, vi } from "vitest";
import handler from "../extract";
import { SAMPLE_INVOICE } from "../../shared/invoice";

const text = "Northstar Office Supplies Invoice No. NS-10482 Invoice date: 18 Nov 2026 Payment due: 18 Dec 2026";

async function request(body: unknown = { text }, method = "POST") {
  const res = {
    setHeader: vi.fn(),
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  };
  await handler({ method, body } as VercelRequest, res as unknown as VercelResponse);
  return res;
}

function providerResponse(data: unknown = SAMPLE_INVOICE) {
  return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(data) }] } }] });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("invoice extraction API", () => {
  it("rejects unsupported methods", async () => {
    const res = await request(undefined, "GET");
    expect(res.status).toHaveBeenCalledWith(405);
    expect(res.setHeader).toHaveBeenCalledWith("Allow", "POST");
  });

  it.each([{ text: "short" }, { text: "x".repeat(30_001) }, {}, null])("rejects invalid input %j", async (body) => {
    expect((await request(body)).status).toHaveBeenCalledWith(400);
  });

  it("reports missing server credentials without calling the provider", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect((await request()).status).toHaveBeenCalledWith(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns validated invoice data and sends the key only to the provider", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubEnv("GEMINI_MODEL", "");
    const fetchMock = vi.fn().mockResolvedValue(providerResponse());
    vi.stubGlobal("fetch", fetchMock);
    const res = await request();
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(SAMPLE_INVOICE);
    expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
    expect(fetchMock.mock.calls[0][0]).toContain("/models/gemini-3.5-flash-lite:generateContent");
    expect(fetchMock.mock.calls[0][1].headers["x-goog-api-key"]).toBe("test-key");
  });

  it("lowers confidence when evidence does not exist in the source", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(providerResponse({
      ...SAMPLE_INVOICE, vendor: { value: "Invented", confidence: 0.99, evidence: "Imaginary source" },
    })));
    const res = await request();
    expect(res.json.mock.calls[0][0].vendor.confidence).toBe(0);
  });

  it.each([429, 500])("handles provider HTTP %i", async (status) => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status })));
    expect((await request()).status).toHaveBeenCalledWith(status === 429 ? 429 : 502);
  });

  it.each([{}, { candidates: [] }, { candidates: [{ content: { parts: [{ text: "not json" }] } }] },
    { candidates: [{ content: { parts: [{ text: "{}" }] } }] }])("rejects malformed provider data %j", async (payload) => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(payload)));
    expect((await request()).status).toHaveBeenCalledWith(502);
  });

  it("handles network failure", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Offline")));
    expect((await request()).status).toHaveBeenCalledWith(502);
  });

  it("aborts a slow provider and returns a timeout error", async () => {
    vi.useFakeTimers();
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(new Error("Aborted")));
    })));
    const pending = request();
    await vi.advanceTimersByTimeAsync(25_000);
    expect((await pending).status).toHaveBeenCalledWith(504);
  });
});