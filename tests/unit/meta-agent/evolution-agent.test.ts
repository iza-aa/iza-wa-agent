import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EvolutionApiClient } from "../../../src/meta-agent/evolution-api.client.js";

describe("Evolution API v2 Client Test Suite", () => {
  let client: EvolutionApiClient;
  const originalFetch = globalThis.fetch;

  // Kredensial dummy: nilai asli hanya ada di environment, tidak di kode.
  const API_KEY = "test-api-key";
  const INSTANCE = "test-instance";

  beforeEach(() => {
    client = new EvolutionApiClient(API_KEY, INSTANCE);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("should send text message successfully", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ status: "SUCCESS" }),
    });
    globalThis.fetch = mockFetch;

    const result = await client.sendTextMessage("6281427530000", "Halo dari Evolution API");
    expect(result).toBe(true);
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining(`/message/sendText/${INSTANCE}`),
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          apikey: API_KEY,
          "Content-Type": "application/json",
        }),
        body: JSON.stringify({
          number: "6281427530000",
          text: "Halo dari Evolution API",
        }),
      })
    );
  });

  it("should send WhatsApp Native List Menu via sendInteractiveButtons", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ status: "SUCCESS" }),
    });
    globalThis.fetch = mockFetch;

    const buttons = [
      { id: "CHECK_BALANCE", title: "📊 Cek Saldo" },
      { id: "GOOGLE_DRIVE", title: "📁 Google Drive" },
      { id: "SPREADSHEET", title: "📑 Spreadsheet" },
    ];

    const result = await client.sendInteractiveButtons(
      "6281427530000",
      "Silakan pilih aksi:",
      buttons,
      "Menu Utama"
    );

    expect(result).toBe(true);
    // Verified sendList called
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining(`/message/sendList/${INSTANCE}`),
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          number: "6281427530000",
          title: "Menu Utama",
          description: "Silakan pilih aksi:",
          buttonText: "📋 Buka Menu",
          footerText: "IZA Executive Assistant",
          sections: [
            {
              title: "Pilihan Aksi",
              rows: [
                {
                  rowId: "CHECK_BALANCE",
                  title: "📊 Cek Saldo",
                  description: "Cek saldo kas tunai & rekening",
                },
                {
                  rowId: "GOOGLE_DRIVE",
                  title: "📁 Google Drive",
                  description: "Buka folder Google Drive nota",
                },
                {
                  rowId: "SPREADSHEET",
                  title: "📑 Spreadsheet",
                  description: "Buka Google Spreadsheet kas",
                },
              ],
            },
          ],
        }),
      })
    );
  });

  it("should send typing presence indicator", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ status: "SUCCESS" }),
    });
    globalThis.fetch = mockFetch;

    const result = await client.sendPresence("6281427530000", "composing");
    expect(result).toBe(true);
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining(`/chat/sendPresence/${INSTANCE}`),
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          number: "6281427530000",
          presence: "composing",
        }),
      })
    );
  });

  it("does not send anything while the API is not configured", async () => {
    const mockFetch = vi.fn();
    globalThis.fetch = mockFetch;

    const result = await new EvolutionApiClient("", "").sendTextMessage("6281427530000", "Halo");

    expect(result).toBe(false);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
