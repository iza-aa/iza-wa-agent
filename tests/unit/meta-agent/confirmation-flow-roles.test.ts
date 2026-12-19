import { describe, it, expect, vi, beforeEach } from "vitest";
import { ConfirmationFlow } from "../../../src/meta-agent/confirmation-flow.js";
import { PendingActionRecord } from "../../../src/db/repositories/pending-action.repository.js";

vi.mock("../../../src/google/sheets.service.js", () => ({
  googleSheetsService: {
    appendTransaction: vi.fn().mockResolvedValue({ updatedRange: "Transaksi!A2:L2", rowIndex: 2 }),
    updateTransactionRow: vi.fn().mockResolvedValue(true),
    deleteTransactionRow: vi.fn().mockResolvedValue(true),
    ensureSheetInitialized: vi.fn().mockResolvedValue(undefined),
    setupDashboardTab: vi.fn().mockResolvedValue(undefined),
  },
}));

// Identitas dummy untuk uji peran (bukan nomor asli)
const SUPER_ADMIN_PHONE = "628123456789";
const MEMBER_PHONE = "628123456780";
const TARGET_PHONE = "6281234567890";
const DRAFT_ID = "PA-TEST-001";

function buildDraft(actionType: string, userPhone: string, payload: Record<string, any>): PendingActionRecord {
  return {
    id: DRAFT_ID,
    user_phone: userPhone,
    user_name: "Budi Test",
    action_type: actionType,
    payload,
    status: "PENDING",
  };
}

const USER_ACTIONS: Array<[string, Record<string, any>]> = [
  ["ADD", { action: "ADD", target_phone: TARGET_PHONE, target_name: "Budi Test", role: "member", summary: "dummy" }],
  ["BLOCK", { action: "BLOCK", target_phone: TARGET_PHONE, summary: "dummy" }],
  ["UNBLOCK", { action: "UNBLOCK", target_phone: TARGET_PHONE, summary: "dummy" }],
  ["CHANGE_ROLE", { action: "CHANGE_ROLE", target_phone: TARGET_PHONE, role: "super_admin", summary: "dummy" }],
];

// Empat jenis aksi pertama memakai perintah langsung yang khusus Super Admin
// (/edit, /transfer, /budget, /tagihan, manajemen pengguna); baris terakhir adalah
// jenis aksi yang belum dikenal, yang harus ikut ditolak supaya cabang baru nanti
// tertutup. Draf penghapusan diuji terpisah: /batal mengizinkan anggota mengurungkan
// transaksi terakhir miliknya sendiri.
const ADMIN_ACTION_TYPES: Array<[string, Record<string, any>]> = [
  ["EDIT_TRANSACTION", { transaction_id: "T026-H123", changes: { total_amount: 15000 }, summary: "ubah nominal" }],
  ["TRANSFER_BALANCE", { source_pocket: "Cash", target_pocket: "Mandiri", amount: 50000, notes: "dummy" }],
  ["MANAGE_BUDGET", { action: "SET", category: "Belanja", month: "2026-12", limit_amount: 500000 }],
  ["MANAGE_BILL", { action: "ADD", bill_name: "Listrik", amount: 200000, due_day: 10 }],
  ["SOMETHING_NEW", { anything: "dummy" }],
];

describe("ConfirmationFlow super-admin action guard", () => {
  let mockPendingRepo: any;
  let mockUserRepo: any;
  let mockTrxRepo: any;
  let mockBudgetRepo: any;
  let mockBillRepo: any;

  beforeEach(() => {
    mockPendingRepo = {
      confirmAction: vi.fn().mockResolvedValue(true),
      cancelAction: vi.fn().mockResolvedValue(true),
    };
    mockUserRepo = {
      isSuperAdminAsync: vi.fn().mockImplementation(async (p: string) => p === SUPER_ADMIN_PHONE),
      upsertUser: vi.fn().mockResolvedValue({}),
      setUserStatus: vi.fn().mockResolvedValue(true),
      setUserRole: vi.fn().mockResolvedValue({}),
    };
    mockTrxRepo = {
      generateTransactionId: vi.fn().mockResolvedValue("T026-H123"),
      createTransaction: vi.fn().mockResolvedValue({ id: "T026-H123", merchant: "Toko Dummy" }),
      updateTransaction: vi.fn().mockResolvedValue({ id: "T026-H123" }),
      getTransactionWithItems: vi.fn().mockResolvedValue({ trx: { id: "T026-H123" }, items: [] }),
      deleteTransaction: vi.fn().mockResolvedValue({ merchant: "Toko Dummy", total_amount: 15000 }),
      updateGSheetRow: vi.fn().mockResolvedValue(true),
      getWalletBalance: vi.fn().mockResolvedValue({ balance: 5000000 }),
      // Dasar aturan /batal untuk draf penghapusan: transaksi terakhir milik pengirim,
      // dan penyelesaian ID (bisa kode pendek) ke transaksi yang dituju.
      getLatestTransaction: vi.fn().mockResolvedValue({ id: "T026-H123", merchant: "Toko Dummy", total_amount: 15000 }),
      findTransactionByIdOrShortCode: vi.fn().mockResolvedValue({ id: "T026-H123", merchant: "Toko Dummy", total_amount: 15000 }),
    };
    mockBudgetRepo = {
      upsertBudget: vi.fn().mockResolvedValue({}),
      deleteBudget: vi.fn().mockResolvedValue(true),
    };
    mockBillRepo = {
      createBill: vi.fn().mockResolvedValue({}),
      deleteBill: vi.fn().mockResolvedValue(true),
    };
  });

  function makeFlow(): ConfirmationFlow {
    return new ConfirmationFlow(mockPendingRepo, mockTrxRepo, mockUserRepo, mockBudgetRepo, mockBillRepo);
  }

  it.each(ADMIN_ACTION_TYPES)("refuses a %s draft confirmed by a member and cancels the draft", async (actionType, payload) => {
    const res = await makeFlow().executeConfirmedDraft(buildDraft(actionType, MEMBER_PHONE, payload));
    expect(res.success).toBe(false);
    expect(res.replyText).toContain("hanya dapat dikonfirmasi oleh Super Admin");
    expect(mockUserRepo.isSuperAdminAsync).toHaveBeenCalledWith(MEMBER_PHONE);
    expect(mockPendingRepo.cancelAction).toHaveBeenCalledWith(DRAFT_ID, MEMBER_PHONE);
    expect(mockPendingRepo.confirmAction).not.toHaveBeenCalled();
    expect(mockTrxRepo.deleteTransaction).not.toHaveBeenCalled();
    expect(mockTrxRepo.updateTransaction).not.toHaveBeenCalled();
    expect(mockTrxRepo.createTransaction).not.toHaveBeenCalled();
    expect(mockUserRepo.upsertUser).not.toHaveBeenCalled();
    expect(mockUserRepo.setUserStatus).not.toHaveBeenCalled();
    expect(mockUserRepo.setUserRole).not.toHaveBeenCalled();
    expect(mockBudgetRepo.upsertBudget).not.toHaveBeenCalled();
    expect(mockBillRepo.createBill).not.toHaveBeenCalled();
  });

  it.each(USER_ACTIONS)("refuses a MANAGE_USER %s draft confirmed by a member and cancels the draft", async (_action, payload) => {
    const res = await makeFlow().executeConfirmedDraft(buildDraft("MANAGE_USER", MEMBER_PHONE, payload));
    expect(res.success).toBe(false);
    expect(res.replyText).toContain("hanya dapat dikonfirmasi oleh Super Admin");
    expect(mockUserRepo.isSuperAdminAsync).toHaveBeenCalledWith(MEMBER_PHONE);
    expect(mockPendingRepo.cancelAction).toHaveBeenCalledWith(DRAFT_ID, MEMBER_PHONE);
    expect(mockPendingRepo.confirmAction).not.toHaveBeenCalled();
    expect(mockUserRepo.upsertUser).not.toHaveBeenCalled();
    expect(mockUserRepo.setUserStatus).not.toHaveBeenCalled();
    expect(mockUserRepo.setUserRole).not.toHaveBeenCalled();
  });

  it("executes a DELETE_TRANSACTION draft confirmed by a super admin", async () => {
    const res = await makeFlow().executeConfirmedDraft(
      buildDraft("DELETE_TRANSACTION", SUPER_ADMIN_PHONE, { transaction_id: "T026-H123", merchant: "Toko Dummy", total_amount: 15000 })
    );
    expect(res.success).toBe(true);
    expect(res.replyText).toContain("Transaksi Berhasil Dihapus");
    // Saldo kas tetap dicetak untuk Super Admin.
    expect(res.replyText).toContain("Saldo Kas Terkini");
    expect(mockTrxRepo.getWalletBalance).toHaveBeenCalledTimes(1);
    expect(mockTrxRepo.deleteTransaction).toHaveBeenCalledWith("T026-H123");
    expect(mockPendingRepo.confirmAction).toHaveBeenCalledWith(DRAFT_ID, SUPER_ADMIN_PHONE);
    expect(mockPendingRepo.cancelAction).not.toHaveBeenCalled();
    // Super Admin boleh menghapus transaksi siapa pun: tidak perlu mencari transaksi
    // terakhir milik pengirim.
    expect(mockTrxRepo.getLatestTransaction).not.toHaveBeenCalled();
  });

  // /batal di command.handler.ts mengizinkan anggota mengurungkan transaksi terakhir
  // miliknya sendiri. Draf penghapusan mengikuti aturan yang sama: boleh kalau targetnya
  // transaksi terakhir pengirim, ditolak kalau bukan.
  describe("DELETE_TRANSACTION dari anggota (aturan /batal)", () => {
    const deletePayload = { transaction_id: "T026-H123", merchant: "Toko Dummy", total_amount: 15000 };

    it("lets a member delete their own latest transaction, also by short code", async () => {
      const res = await makeFlow().executeConfirmedDraft(
        buildDraft("DELETE_TRANSACTION", MEMBER_PHONE, { ...deletePayload, transaction_id: "H123" })
      );
      expect(res.success).toBe(true);
      expect(res.replyText).toContain("Transaksi Berhasil Dihapus");
      // /saldo adalah perintah Super Admin dan balasan /batal tidak membawa saldo:
      // anggota yang mengurungkan transaksinya tidak melihat saldo kas.
      expect(res.replyText).not.toContain("Saldo Kas Terkini");
      expect(mockTrxRepo.getWalletBalance).not.toHaveBeenCalled();
      expect(mockTrxRepo.getLatestTransaction).toHaveBeenCalledWith(MEMBER_PHONE);
      expect(mockTrxRepo.findTransactionByIdOrShortCode).toHaveBeenCalledWith("H123");
      expect(mockTrxRepo.deleteTransaction).toHaveBeenCalledWith("H123");
      expect(mockPendingRepo.confirmAction).toHaveBeenCalledWith(DRAFT_ID, MEMBER_PHONE);
      expect(mockPendingRepo.cancelAction).not.toHaveBeenCalled();
    });

    it.each([
      ["missing", { merchant: "Toko Dummy", total_amount: 15000 }],
      ["empty", { transaction_id: "", merchant: "Toko Dummy", total_amount: 15000 }],
    ])("refuses a member delete draft whose transaction id is %s, and cancels the draft", async (_case, payload) => {
      const res = await makeFlow().executeConfirmedDraft(buildDraft("DELETE_TRANSACTION", MEMBER_PHONE, payload));
      expect(res.success).toBe(false);
      expect(mockTrxRepo.findTransactionByIdOrShortCode).not.toHaveBeenCalled();
      expect(mockTrxRepo.getLatestTransaction).not.toHaveBeenCalled();
      expect(mockTrxRepo.deleteTransaction).not.toHaveBeenCalled();
      expect(mockPendingRepo.confirmAction).not.toHaveBeenCalled();
      expect(mockPendingRepo.cancelAction).toHaveBeenCalledWith(DRAFT_ID, MEMBER_PHONE);
    });

    it("refuses a member when neither lookup returns a transaction id", async () => {
      // Dua baris tanpa id tidak boleh dianggap "transaksi yang sama".
      mockTrxRepo.findTransactionByIdOrShortCode.mockResolvedValue({ merchant: "Toko Dummy" });
      mockTrxRepo.getLatestTransaction.mockResolvedValue({ merchant: "Toko Dummy" });
      const res = await makeFlow().executeConfirmedDraft(buildDraft("DELETE_TRANSACTION", MEMBER_PHONE, deletePayload));
      expect(res.success).toBe(false);
      expect(mockTrxRepo.deleteTransaction).not.toHaveBeenCalled();
      expect(mockPendingRepo.cancelAction).toHaveBeenCalledWith(DRAFT_ID, MEMBER_PHONE);
    });

    it("refuses a member delete draft that carries no sender, without any lookup", async () => {
      // Tanpa nomor pengirim, "transaksi terakhir" berarti transaksi terakhir siapa pun.
      const res = await makeFlow().executeConfirmedDraft(buildDraft("DELETE_TRANSACTION", "", deletePayload));
      expect(res.success).toBe(false);
      expect(mockTrxRepo.getLatestTransaction).not.toHaveBeenCalled();
      expect(mockTrxRepo.deleteTransaction).not.toHaveBeenCalled();
      expect(mockPendingRepo.cancelAction).toHaveBeenCalledWith(DRAFT_ID, "");
    });

    it("refuses a member deleting a transaction that is not their latest, and cancels the draft", async () => {
      mockTrxRepo.findTransactionByIdOrShortCode.mockResolvedValue({ id: "T026-H120" });
      const res = await makeFlow().executeConfirmedDraft(buildDraft("DELETE_TRANSACTION", MEMBER_PHONE, deletePayload));
      expect(res.success).toBe(false);
      expect(res.replyText).toContain("transaksi terakhir milik sendiri");
      expect(mockTrxRepo.deleteTransaction).not.toHaveBeenCalled();
      expect(mockPendingRepo.confirmAction).not.toHaveBeenCalled();
      expect(mockPendingRepo.cancelAction).toHaveBeenCalledWith(DRAFT_ID, MEMBER_PHONE);
    });

    it("refuses a member deleting a transaction that cannot be found", async () => {
      mockTrxRepo.findTransactionByIdOrShortCode.mockResolvedValue(null);
      const res = await makeFlow().executeConfirmedDraft(buildDraft("DELETE_TRANSACTION", MEMBER_PHONE, deletePayload));
      expect(res.success).toBe(false);
      expect(mockTrxRepo.deleteTransaction).not.toHaveBeenCalled();
      expect(mockPendingRepo.confirmAction).not.toHaveBeenCalled();
      expect(mockPendingRepo.cancelAction).toHaveBeenCalledWith(DRAFT_ID, MEMBER_PHONE);
    });

    it("refuses a member who has no transaction of their own", async () => {
      mockTrxRepo.getLatestTransaction.mockResolvedValue(null);
      const res = await makeFlow().executeConfirmedDraft(buildDraft("DELETE_TRANSACTION", MEMBER_PHONE, deletePayload));
      expect(res.success).toBe(false);
      expect(mockTrxRepo.deleteTransaction).not.toHaveBeenCalled();
      expect(mockPendingRepo.confirmAction).not.toHaveBeenCalled();
      expect(mockPendingRepo.cancelAction).toHaveBeenCalledWith(DRAFT_ID, MEMBER_PHONE);
    });

    it("deletes nothing when the latest-transaction lookup fails", async () => {
      mockTrxRepo.getLatestTransaction.mockRejectedValue(new Error("db down"));
      const res = await makeFlow().executeConfirmedDraft(buildDraft("DELETE_TRANSACTION", MEMBER_PHONE, deletePayload));
      expect(res.success).toBe(false);
      expect(mockTrxRepo.deleteTransaction).not.toHaveBeenCalled();
      expect(mockPendingRepo.confirmAction).not.toHaveBeenCalled();
    });
  });

  it("refuses, without any write, when the role lookup itself fails", async () => {
    mockUserRepo.isSuperAdminAsync.mockRejectedValue(new Error("db down"));
    const res = await makeFlow().executeConfirmedDraft(
      buildDraft("EDIT_TRANSACTION", SUPER_ADMIN_PHONE, { transaction_id: "T026-H123", changes: { total_amount: 15000 }, summary: "ubah nominal" })
    );
    expect(res.success).toBe(false);
    expect(mockTrxRepo.updateTransaction).not.toHaveBeenCalled();
    expect(mockTrxRepo.deleteTransaction).not.toHaveBeenCalled();
    expect(mockUserRepo.setUserRole).not.toHaveBeenCalled();
    expect(mockPendingRepo.confirmAction).not.toHaveBeenCalled();
    // Draf dibiarkan menggantung sampai kedaluwarsa: pembatalan pun adalah tulisan.
    expect(mockPendingRepo.cancelAction).not.toHaveBeenCalled();
  });

  it("executes an EDIT_TRANSACTION draft confirmed by a super admin", async () => {
    const res = await makeFlow().executeConfirmedDraft(
      buildDraft("EDIT_TRANSACTION", SUPER_ADMIN_PHONE, { transaction_id: "T026-H123", changes: { total_amount: 15000 }, summary: "ubah nominal" })
    );
    expect(res.success).toBe(true);
    expect(res.replyText).toContain("Transaksi Berhasil Diperbarui");
    expect(mockTrxRepo.updateTransaction).toHaveBeenCalledWith("T026-H123", { total_amount: 15000 });
    expect(mockPendingRepo.confirmAction).toHaveBeenCalledWith(DRAFT_ID, SUPER_ADMIN_PHONE);
  });

  it("executes a TRANSFER_BALANCE draft confirmed by a super admin", async () => {
    const res = await makeFlow().executeConfirmedDraft(
      buildDraft("TRANSFER_BALANCE", SUPER_ADMIN_PHONE, { source_pocket: "Cash", target_pocket: "Mandiri", amount: 50000, notes: "dummy" })
    );
    expect(res.success).toBe(true);
    expect(res.replyText).toContain("Mutasi Saldo Berhasil");
    expect(mockTrxRepo.createTransaction).toHaveBeenCalledTimes(2);
    expect(mockPendingRepo.confirmAction).toHaveBeenCalledWith(DRAFT_ID, SUPER_ADMIN_PHONE);
  });

  it("executes a MANAGE_BUDGET draft confirmed by a super admin", async () => {
    const res = await makeFlow().executeConfirmedDraft(
      buildDraft("MANAGE_BUDGET", SUPER_ADMIN_PHONE, { action: "SET", category: "Belanja", month: "2026-12", limit_amount: 500000 })
    );
    expect(res.success).toBe(true);
    expect(res.replyText).toContain("Batas Anggaran Berhasil Disimpan");
    expect(mockBudgetRepo.upsertBudget).toHaveBeenCalledWith("Belanja", "2026-12", 500000);
    expect(mockPendingRepo.confirmAction).toHaveBeenCalledWith(DRAFT_ID, SUPER_ADMIN_PHONE);
  });

  it("executes a MANAGE_BILL draft confirmed by a super admin", async () => {
    const res = await makeFlow().executeConfirmedDraft(
      buildDraft("MANAGE_BILL", SUPER_ADMIN_PHONE, { action: "ADD", bill_name: "Listrik", amount: 200000, due_day: 10 })
    );
    expect(res.success).toBe(true);
    expect(res.replyText).toContain("Tagihan Rutin Berhasil Didaftarkan");
    expect(mockBillRepo.createBill).toHaveBeenCalledWith({ bill_name: "Listrik", amount: 200000, due_day: 10 });
    expect(mockPendingRepo.confirmAction).toHaveBeenCalledWith(DRAFT_ID, SUPER_ADMIN_PHONE);
  });

  it("executes a MANAGE_USER BLOCK draft confirmed by a super admin", async () => {
    const res = await makeFlow().executeConfirmedDraft(
      buildDraft("MANAGE_USER", SUPER_ADMIN_PHONE, { action: "BLOCK", target_phone: TARGET_PHONE, summary: "dummy" })
    );
    expect(res.success).toBe(true);
    expect(res.replyText).toContain("Berhasil Dinonaktifkan/Diblokir");
    expect(mockUserRepo.isSuperAdminAsync).toHaveBeenCalledWith(SUPER_ADMIN_PHONE);
    expect(mockUserRepo.setUserStatus).toHaveBeenCalledWith(TARGET_PHONE, "blocked");
    expect(mockPendingRepo.confirmAction).toHaveBeenCalledWith(DRAFT_ID, SUPER_ADMIN_PHONE);
  });

  it("executes a MANAGE_USER UNBLOCK draft confirmed by a super admin", async () => {
    const res = await makeFlow().executeConfirmedDraft(
      buildDraft("MANAGE_USER", SUPER_ADMIN_PHONE, { action: "UNBLOCK", target_phone: TARGET_PHONE, summary: "dummy" })
    );
    expect(res.success).toBe(true);
    expect(res.replyText).toContain("Berhasil Diaktifkan Kembali");
    expect(mockUserRepo.setUserStatus).toHaveBeenCalledWith(TARGET_PHONE, "active");
    expect(mockPendingRepo.confirmAction).toHaveBeenCalledWith(DRAFT_ID, SUPER_ADMIN_PHONE);
  });

  it("executes a MANAGE_USER CHANGE_ROLE draft confirmed by a super admin", async () => {
    const res = await makeFlow().executeConfirmedDraft(
      buildDraft("MANAGE_USER", SUPER_ADMIN_PHONE, { action: "CHANGE_ROLE", target_phone: TARGET_PHONE, role: "super_admin", summary: "dummy" })
    );
    expect(res.success).toBe(true);
    expect(res.replyText).toContain("Peran Pengguna Berhasil Diperbarui");
    expect(mockUserRepo.setUserRole).toHaveBeenCalledWith(TARGET_PHONE, "super_admin");
    expect(mockPendingRepo.confirmAction).toHaveBeenCalledWith(DRAFT_ID, SUPER_ADMIN_PHONE);
  });

  it("still lets a member confirm a CREATE_TRANSACTION draft", async () => {
    const res = await makeFlow().executeConfirmedDraft(
      buildDraft("CREATE_TRANSACTION", MEMBER_PHONE, {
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
        raw_text: "beli dummy",
      })
    );
    expect(res.success).toBe(true);
    expect(res.replyText).toContain("Catatan Berhasil Disimpan");
    expect(mockTrxRepo.createTransaction).toHaveBeenCalled();
    expect(mockPendingRepo.confirmAction).toHaveBeenCalledWith(DRAFT_ID, MEMBER_PHONE);
    expect(mockPendingRepo.cancelAction).not.toHaveBeenCalled();
  });
});
