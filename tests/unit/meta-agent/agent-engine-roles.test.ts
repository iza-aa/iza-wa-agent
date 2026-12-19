import { describe, it, expect, vi, beforeEach } from "vitest";

// Identitas dummy untuk uji peran (bukan nomor asli)
const SUPER_ADMIN_PHONE = "628123456789";
const MEMBER_PHONE = "628123456780";

// vi.mock factories are hoisted above every const, so the shared spies live here.
const { chatMock, buildContextMock, createDraftMock } = vi.hoisted(() => ({
  chatMock: vi.fn(),
  buildContextMock: vi.fn(),
  createDraftMock: vi.fn(),
}));

vi.mock("../../../src/google/sheets.service.js", () => ({
  googleSheetsService: {
    syncFromSheetToDatabase: vi.fn().mockResolvedValue(undefined),
  },
}));
vi.mock("../../../src/google/drive.service.js", () => ({ googleDriveService: {} }));
vi.mock("../../../src/services/pdf-report.service.js", () => ({ pdfReportService: {} }));
vi.mock("../../../src/ai/parsers/receipt-vision.parser.js", () => ({ parseReceiptVision: vi.fn() }));
vi.mock("../../../src/ai/parsers/audio.parser.js", () => ({ parseAudioVoiceNote: vi.fn() }));
vi.mock("../../../src/meta-agent/knowledge-loader.js", () => ({
  knowledgeLoader: { loadAllKnowledge: vi.fn().mockResolvedValue("dummy knowledge") },
}));
vi.mock("../../../src/meta-agent/context-builder.js", () => ({
  ContextBuilder: vi.fn().mockImplementation(() => ({ buildContext: buildContextMock })),
}));
vi.mock("../../../src/meta-agent/agy-connector.js", () => ({
  agyConnector: { chat: chatMock },
}));
vi.mock("../../../src/meta-agent/confirmation-flow.js", () => ({
  ConfirmationFlow: vi.fn().mockImplementation(() => ({
    createDraft: createDraftMock,
    getActiveDraft: vi.fn().mockResolvedValue(null),
    formatDraftPreview: vi.fn().mockReturnValue("(pratinjau draf)"),
  })),
}));

import { AgentEngine } from "../../../src/meta-agent/agent-engine.js";
import { googleSheetsService } from "../../../src/google/sheets.service.js";

function makeEngine(confirmerIsSuperAdmin: boolean) {
  const userRepo = {
    isSuperAdminAsync: vi.fn().mockResolvedValue(confirmerIsSuperAdmin),
  };
  const trxRepo = {
    getWalletBalance: vi.fn().mockResolvedValue({ balance: 5000000 }),
  };
  const engine = new AgentEngine({} as any, trxRepo as any, userRepo as any, {} as any, {} as any);
  return { engine, userRepo };
}

function send(engine: AgentEngine, userPhone: string, messageText: string) {
  return engine.processIncomingMessage({ userPhone, userName: "Budi Test", messageText });
}

// Jawaban AI yang menghasilkan draf untuk perintah khusus Super Admin
// (/hapus, /edit, /transfer, /tambah, /budget, /tagihan, /export).
const ADMIN_ONLY_ANSWERS: Array<[string, Record<string, any>]> = [
  ["DRAFT_DELETE", { response_type: "DRAFT_DELETE", reply_text: "hapus?", delete_draft: { transaction_id: "T026-H123" } }],
  ["DRAFT_EDIT", { response_type: "DRAFT_EDIT", reply_text: "ubah?", edit_draft: { transaction_id: "T026-H123", changes: { total_amount: 15000 }, summary: "ubah nominal" } }],
  ["DRAFT_TRANSFER", { response_type: "DRAFT_TRANSFER", reply_text: "mutasi?", transfer_draft: { source_pocket: "Cash", target_pocket: "Mandiri", amount: 50000 } }],
  ["DRAFT_USER_ACTION", { response_type: "DRAFT_USER_ACTION", reply_text: "tambah?", user_draft: { action: "ADD", target_phone: "6281234567890" } }],
  ["DRAFT_BUDGET_ACTION", { response_type: "DRAFT_BUDGET_ACTION", reply_text: "budget?", budget_draft: { action: "SET", category: "Belanja", month: "2026-12", limit_amount: 500000 } }],
  ["DRAFT_BILL_ACTION", { response_type: "DRAFT_BILL_ACTION", reply_text: "tagihan?", bill_draft: { action: "ADD", bill_name: "Listrik", amount: 200000, due_day: 10 } }],
  ["EXPORT_PDF", { response_type: "EXPORT_PDF", reply_text: "laporan?" }],
];

describe("AgentEngine super-admin gates", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    buildContextMock.mockResolvedValue("dummy context");
  });

  it.each(["/sync", "sync", "sinkronkan data"])('refuses "%s" from a member before any sync runs', async (text) => {
    const { engine } = makeEngine(false);
    const res = await send(engine, MEMBER_PHONE, text);
    expect(res.success).toBe(false);
    expect(res.reply).toContain("hanya dapat dilakukan oleh Super Admin");
    expect(googleSheetsService.syncFromSheetToDatabase).not.toHaveBeenCalled();
  });

  it.each(["/sync", "sync", "sinkronkan data"])('runs "%s" for a super admin', async (text) => {
    const { engine } = makeEngine(true);
    const res = await send(engine, SUPER_ADMIN_PHONE, text);
    expect(res.success).toBe(true);
    expect(res.reply).toContain("Sinkronisasi Berhasil");
    expect(googleSheetsService.syncFromSheetToDatabase).toHaveBeenCalledTimes(1);
  });

  it.each(ADMIN_ONLY_ANSWERS)("does not offer a %s draft to a member", async (_label, aiAnswer) => {
    const { engine } = makeEngine(false);
    chatMock.mockResolvedValue(aiAnswer);
    const res = await send(engine, MEMBER_PHONE, "permintaan dummy");
    expect(res.success).toBe(false);
    expect(res.reply).toContain("hanya dapat dilakukan oleh Super Admin");
    expect(res.buttons).toBeUndefined();
    expect(createDraftMock).not.toHaveBeenCalled();
  });

  it("still offers a transaction draft to a member", async () => {
    const { engine } = makeEngine(false);
    chatMock.mockResolvedValue({
      response_type: "DRAFT_TRANSACTION",
      reply_text: "catat?",
      transaction_draft: {
        merchant: "Toko Dummy",
        date: "2026-12-19",
        type: "expense",
        category: "Belanja Bulanan",
        subtotal: 15000,
        tax: 0,
        discount: 0,
        total_amount: 15000,
        payment_method: "Cash",
        items: [],
      },
    });
    const res = await send(engine, MEMBER_PHONE, "beli dummy 15rb");
    expect(res.success).toBe(true);
    expect(createDraftMock).toHaveBeenCalledWith(MEMBER_PHONE, "Budi Test", "CREATE_TRANSACTION", expect.objectContaining({ total_amount: 15000 }));
    expect(res.buttons).toEqual([
      { id: "CONFIRM_ACTION", title: "✅ Simpan Sekarang" },
      { id: "CANCEL_ACTION", title: "❌ Batalkan" },
    ]);
  });
});
