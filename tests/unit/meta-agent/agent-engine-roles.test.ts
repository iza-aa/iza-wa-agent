import { describe, it, expect, vi, beforeEach } from "vitest";

// Identitas dummy untuk uji peran (bukan nomor asli)
const SUPER_ADMIN_PHONE = "628123456789";
const MEMBER_PHONE = "628123456780";

// vi.mock factories are hoisted above every const, so the shared spies live here.
const {
  chatMock,
  buildContextMock,
  createDraftMock,
  getActiveDraftMock,
  executeConfirmedDraftMock,
  classifyDecisionMock,
} = vi.hoisted(() => ({
  chatMock: vi.fn(),
  buildContextMock: vi.fn(),
  createDraftMock: vi.fn(),
  getActiveDraftMock: vi.fn(),
  executeConfirmedDraftMock: vi.fn(),
  classifyDecisionMock: vi.fn(),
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
// Mock kelas di sini memakai function biasa, bukan arrow: kelasnya di-`new`-kan mesin,
// dan vitest 5 menolak `new` pada mock yang implementasinya arrow function.
vi.mock("../../../src/meta-agent/context-builder.js", () => ({
  ContextBuilder: vi.fn().mockImplementation(function () {
    return { buildContext: buildContextMock };
  }),
}));
vi.mock("../../../src/meta-agent/agy-connector.js", () => ({
  agyConnector: { chat: chatMock },
}));
// ConfirmationFlow di-mock seluruhnya: aturan yang mengamankan ada di sana dan diuji di
// confirmation-flow-roles.test.ts. Di sini yang diuji adalah pintu masuk mesin.
vi.mock("../../../src/meta-agent/confirmation-flow.js", () => ({
  ConfirmationFlow: vi.fn().mockImplementation(function () {
    return {
      createDraft: createDraftMock,
      getActiveDraft: getActiveDraftMock,
      executeConfirmedDraft: executeConfirmedDraftMock,
      classifyUserDecision: classifyDecisionMock,
      cancelActiveDraft: vi.fn().mockResolvedValue("dibatalkan"),
      formatDraftPreview: vi.fn().mockReturnValue("(pratinjau draf)"),
    };
  }),
}));

import { AgentEngine } from "../../../src/meta-agent/agent-engine.js";
import { googleSheetsService } from "../../../src/google/sheets.service.js";

// Transaksi dummy: secara default ini transaksi terakhir milik pengirim.
const OWN_LATEST = { id: "T026-H123", merchant: "Toko Dummy", total_amount: 15000, date: "2026-12-19" };

function makeEngine(confirmerIsSuperAdmin: boolean, trxRepoOverrides: Record<string, any> = {}) {
  const userRepo = {
    isSuperAdminAsync: vi.fn().mockResolvedValue(confirmerIsSuperAdmin),
    updateUserName: vi.fn().mockResolvedValue(undefined),
  };
  const trxRepo = {
    getWalletBalance: vi.fn().mockResolvedValue({ balance: 5000000 }),
    findTransactionByIdOrShortCode: vi.fn().mockResolvedValue(OWN_LATEST),
    getTransactionWithItems: vi.fn().mockResolvedValue({ trx: OWN_LATEST, items: [] }),
    getLatestTransaction: vi.fn().mockResolvedValue(OWN_LATEST),
    ...trxRepoOverrides,
  };
  const engine = new AgentEngine({} as any, trxRepo as any, userRepo as any, {} as any, {} as any);
  return { engine, userRepo, trxRepo };
}

function send(engine: AgentEngine, userPhone: string, messageText: string, interactiveButtonId?: string) {
  return engine.processIncomingMessage({ userPhone, userName: "Budi Test", messageText, interactiveButtonId });
}

// Jawaban AI untuk perintah yang khusus Super Admin: /edit, /transfer, /budget,
// /tagihan, /export, dan manajemen pengguna (/tambah, /blokir, /aktifkan, /peran).
// Draf penghapusan tidak ada di sini: diuji terpisah di bawah.
const ADMIN_ONLY_ANSWERS: Array<[string, Record<string, any>]> = [
  ["DRAFT_EDIT", { response_type: "DRAFT_EDIT", reply_text: "ubah?", edit_draft: { transaction_id: "T026-H123", changes: { total_amount: 15000 }, summary: "ubah nominal" } }],
  ["DRAFT_TRANSFER", { response_type: "DRAFT_TRANSFER", reply_text: "mutasi?", transfer_draft: { source_pocket: "Cash", target_pocket: "Mandiri", amount: 50000 } }],
  ["DRAFT_USER_ACTION", { response_type: "DRAFT_USER_ACTION", reply_text: "tambah?", user_draft: { action: "ADD", target_phone: "6281234567890" } }],
  ["DRAFT_BUDGET_ACTION", { response_type: "DRAFT_BUDGET_ACTION", reply_text: "budget?", budget_draft: { action: "SET", category: "Belanja", month: "2026-12", limit_amount: 500000 } }],
  ["DRAFT_BILL_ACTION", { response_type: "DRAFT_BILL_ACTION", reply_text: "tagihan?", bill_draft: { action: "ADD", bill_name: "Listrik", amount: 200000, due_day: 10 } }],
  ["EXPORT_PDF", { response_type: "EXPORT_PDF", reply_text: "laporan?" }],
];

describe("AgentEngine super-admin gates", () => {
  beforeEach(() => {
    // Nilai dari tes sebelumnya tidak boleh bocor ke tes berikutnya, jadi semuanya
    // di-reset, bukan sekadar di-clear.
    chatMock.mockReset();
    buildContextMock.mockReset();
    buildContextMock.mockResolvedValue("dummy context");
    createDraftMock.mockReset();
    getActiveDraftMock.mockReset();
    getActiveDraftMock.mockResolvedValue(null);
    executeConfirmedDraftMock.mockReset();
    classifyDecisionMock.mockReset();
    classifyDecisionMock.mockReturnValue({ type: "CONFIRM" });
    vi.mocked(googleSheetsService.syncFromSheetToDatabase).mockClear();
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

  it.each(ADMIN_ONLY_ANSWERS)("does not offer the %s answer to a member", async (_label, aiAnswer) => {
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

  it("does not look up the role for an ordinary answer", async () => {
    const { engine, userRepo } = makeEngine(false);
    chatMock.mockResolvedValue({ response_type: "ANSWER_QUERY", reply_text: "jawaban biasa", suggested_buttons: [] });
    const res = await send(engine, MEMBER_PHONE, "halo");
    expect(res.success).toBe(true);
    expect(res.reply).toBe("jawaban biasa");
    expect(userRepo.isSuperAdminAsync).not.toHaveBeenCalled();
  });

  it("still lets a member update their own name", async () => {
    const { engine, userRepo } = makeEngine(false);
    chatMock.mockResolvedValue({ response_type: "UPDATE_NAME", reply_text: "", new_name: "Budi Baru" });
    const res = await send(engine, MEMBER_PHONE, "panggil saya Budi Baru");
    expect(res.success).toBe(true);
    expect(res.reply).toContain("Nama Berhasil Diperbarui");
    expect(userRepo.updateUserName).toHaveBeenCalledWith(MEMBER_PHONE, "Budi Baru");
  });

  it("creates no draft when the role lookup itself fails", async () => {
    const { engine, userRepo } = makeEngine(true);
    userRepo.isSuperAdminAsync.mockRejectedValue(new Error("db down"));
    chatMock.mockResolvedValue(ADMIN_ONLY_ANSWERS[0][1]);
    await expect(send(engine, SUPER_ADMIN_PHONE, "ubah transaksi")).rejects.toThrow("db down");
    expect(createDraftMock).not.toHaveBeenCalled();
  });

  it("hands a confirmed pending draft to ConfirmationFlow and returns its verdict", async () => {
    const { engine } = makeEngine(false);
    const activeDraft = {
      id: "PA-TEST-001",
      user_phone: MEMBER_PHONE,
      user_name: "Budi Test",
      action_type: "DELETE_TRANSACTION",
      payload: { transaction_id: "T026-H120" },
      status: "PENDING",
    };
    getActiveDraftMock.mockResolvedValue(activeDraft);
    executeConfirmedDraftMock.mockResolvedValue({ success: false, replyText: "⚠️ ditolak saat konfirmasi" });

    const res = await send(engine, MEMBER_PHONE, "ya");

    expect(executeConfirmedDraftMock).toHaveBeenCalledWith(activeDraft, undefined, undefined);
    expect(res).toEqual({ reply: "⚠️ ditolak saat konfirmasi", success: false });
    expect(createDraftMock).not.toHaveBeenCalled();
  });

  it("confirms a pending draft through the pressed CONFIRM_ACTION button", async () => {
    const { engine } = makeEngine(false);
    const activeDraft = {
      id: "PA-TEST-001",
      user_phone: MEMBER_PHONE,
      user_name: "Budi Test",
      action_type: "CREATE_TRANSACTION",
      payload: { total_amount: 15000 },
      status: "PENDING",
    };
    getActiveDraftMock.mockResolvedValue(activeDraft);
    executeConfirmedDraftMock.mockResolvedValue({ success: true, replyText: "tersimpan" });

    const res = await send(engine, MEMBER_PHONE, "", "CONFIRM_ACTION");

    expect(executeConfirmedDraftMock).toHaveBeenCalledWith(activeDraft, undefined, undefined);
    expect(res).toEqual({ reply: "tersimpan", success: true });
    expect(createDraftMock).not.toHaveBeenCalled();
  });

  // /batal mengizinkan anggota mengurungkan transaksi terakhir miliknya sendiri. Lewat
  // AI, draf penghapusan ditawarkan kepada anggota hanya untuk transaksi itu; aturan yang
  // mengamankan tetap di ConfirmationFlow.executeConfirmedDraft.
  describe("DRAFT_DELETE (aturan /batal untuk anggota)", () => {
    const deleteAnswer = { response_type: "DRAFT_DELETE", reply_text: "hapus?", delete_draft: { transaction_id: "H123" } };

    it("offers the delete draft to a member when the target is their own latest transaction", async () => {
      const { engine, trxRepo } = makeEngine(false);
      chatMock.mockResolvedValue(deleteAnswer);
      const res = await send(engine, MEMBER_PHONE, "batalkan transaksi terakhir");
      expect(res.success).toBe(true);
      expect(trxRepo.getLatestTransaction).toHaveBeenCalledWith(MEMBER_PHONE);
      expect(createDraftMock).toHaveBeenCalledWith(MEMBER_PHONE, "Budi Test", "DELETE_TRANSACTION", expect.objectContaining({ transaction_id: "T026-H123" }));
      expect(res.buttons).toEqual([
        { id: "CONFIRM_ACTION", title: "🗑️ Ya, Hapus Sekarang" },
        { id: "CANCEL_ACTION", title: "❌ Batalkan" },
      ]);
    });

    it("refuses a member whose target is not their latest transaction, without offering a draft", async () => {
      const { engine } = makeEngine(false, { getLatestTransaction: vi.fn().mockResolvedValue({ id: "T026-H120" }) });
      chatMock.mockResolvedValue(deleteAnswer);
      const res = await send(engine, MEMBER_PHONE, "hapus H120");
      expect(res.success).toBe(false);
      expect(res.reply).toContain("transaksi terakhir milik sendiri");
      expect(res.buttons).toBeUndefined();
      expect(createDraftMock).not.toHaveBeenCalled();
    });

    it("refuses a member who has no transaction of their own, without offering a draft", async () => {
      const { engine } = makeEngine(false, { getLatestTransaction: vi.fn().mockResolvedValue(null) });
      chatMock.mockResolvedValue(deleteAnswer);
      const res = await send(engine, MEMBER_PHONE, "batalkan transaksi terakhir");
      expect(res.success).toBe(false);
      expect(res.reply).toContain("transaksi terakhir milik sendiri");
      expect(res.buttons).toBeUndefined();
      expect(createDraftMock).not.toHaveBeenCalled();
    });

    it("offers no delete draft to a message without a sender, without the lookup", async () => {
      // Tanpa nomor pengirim, pencarian transaksi terakhir akan menjawab transaksi
      // siapa pun; draf tidak boleh ditawarkan berdasarkan itu.
      const { engine, trxRepo } = makeEngine(false, { getLatestTransaction: vi.fn().mockResolvedValue(OWN_LATEST) });
      chatMock.mockResolvedValue(deleteAnswer);
      const res = await send(engine, "", "hapus H123");
      expect(res.success).toBe(false);
      expect(res.reply).toContain("transaksi terakhir milik sendiri");
      expect(trxRepo.getLatestTransaction).not.toHaveBeenCalled();
      expect(createDraftMock).not.toHaveBeenCalled();
    });

    it("says the transaction was not found, without a draft or a role lookup", async () => {
      const { engine, userRepo } = makeEngine(
        false,
        { findTransactionByIdOrShortCode: vi.fn().mockResolvedValue(null) },
      );
      chatMock.mockResolvedValue(deleteAnswer);
      const res = await send(engine, MEMBER_PHONE, "hapus H404");
      expect(res.success).toBe(false);
      expect(res.reply).toContain("tidak ditemukan");
      expect(res.buttons).toBeUndefined();
      expect(createDraftMock).not.toHaveBeenCalled();
      expect(userRepo.isSuperAdminAsync).not.toHaveBeenCalled();
    });

    it("lets a super admin delete any transaction without the latest-transaction lookup", async () => {
      const { engine, trxRepo } = makeEngine(true);
      chatMock.mockResolvedValue(deleteAnswer);
      const res = await send(engine, SUPER_ADMIN_PHONE, "hapus H123");
      expect(res.success).toBe(true);
      expect(trxRepo.getLatestTransaction).not.toHaveBeenCalled();
      expect(createDraftMock).toHaveBeenCalledWith(SUPER_ADMIN_PHONE, "Budi Test", "DELETE_TRANSACTION", expect.anything());
    });
  });

  // Tombol "Buat PDF" pada jawaban biasa mengarah ke ekspor PDF, yang khusus Super
  // Admin: kepada anggota tombol itu tidak ditawarkan, bukan ditolak setelah ditekan.
  describe("tombol Buat PDF pada jawaban biasa", () => {
    const PDF_BUTTON = { id: "GENERATE_PDF", title: "📄 Buat PDF" };
    const SHEET_BUTTON = { id: "SPREADSHEET", title: "📑 Spreadsheet" };
    const rekapAnswer = (suggested_buttons: Array<{ id: string; title: string }>) => ({
      response_type: "ANSWER_QUERY",
      reply_text: "rekap bulan ini",
      suggested_buttons,
    });

    it("sends a pressed button id to the AI as the text", async () => {
      const { engine } = makeEngine(false);
      chatMock.mockResolvedValue({ response_type: "ANSWER_QUERY", reply_text: "jawaban biasa", suggested_buttons: [] });
      const res = await send(engine, MEMBER_PHONE, "teks yang tidak dipakai", "GENERATE_PDF");
      expect(chatMock).toHaveBeenCalledTimes(1);
      expect(chatMock.mock.calls[0][1]).toBe("GENERATE_PDF");
      expect(res.success).toBe(true);
      expect(res.reply).toBe("jawaban biasa");
    });

    it("refuses a PDF request that arrived as a pressed button", async () => {
      const { engine } = makeEngine(false);
      chatMock.mockResolvedValue(ADMIN_ONLY_ANSWERS[5][1]);
      const res = await send(engine, MEMBER_PHONE, "rekap", "GENERATE_PDF");
      expect(res.success).toBe(false);
      expect(res.reply).toContain("hanya dapat dilakukan oleh Super Admin");
    });

    it("removes the PDF button from a member's answer", async () => {
      const { engine } = makeEngine(false);
      chatMock.mockResolvedValue(rekapAnswer([PDF_BUTTON, SHEET_BUTTON]));
      const res = await send(engine, MEMBER_PHONE, "rekap");
      expect(res.success).toBe(true);
      expect(res.reply).toBe("rekap bulan ini");
      expect(res.buttons).toEqual([SHEET_BUTTON]);
    });

    it("sends no buttons when the PDF button was the only one", async () => {
      const { engine } = makeEngine(false);
      chatMock.mockResolvedValue(rekapAnswer([PDF_BUTTON]));
      const res = await send(engine, MEMBER_PHONE, "rekap");
      expect(res.success).toBe(true);
      expect(res.buttons).toBeUndefined();
    });

    it("keeps the PDF button for a super admin", async () => {
      const { engine } = makeEngine(true);
      chatMock.mockResolvedValue(rekapAnswer([PDF_BUTTON, SHEET_BUTTON]));
      const res = await send(engine, SUPER_ADMIN_PHONE, "rekap");
      expect(res.success).toBe(true);
      expect(res.buttons).toEqual([PDF_BUTTON, SHEET_BUTTON]);
    });

    it("does not look up the role when the answer carries no PDF button", async () => {
      const { engine, userRepo } = makeEngine(false);
      chatMock.mockResolvedValue(rekapAnswer([SHEET_BUTTON]));
      const res = await send(engine, MEMBER_PHONE, "rekap");
      expect(res.success).toBe(true);
      expect(userRepo.isSuperAdminAsync).not.toHaveBeenCalled();
    });
  });
});
