import { describe, it, expect, vi, beforeEach } from "vitest";
import { CommandHandler } from "../../../src/bot/handlers/command.handler.js";

vi.mock("../../../src/google/sheets.service.js", () => ({
  googleSheetsService: {
    appendTransaction: vi.fn().mockResolvedValue({ updatedRange: "Transaksi!A2:L2", rowIndex: 2 }),
    deleteTransactionRow: vi.fn().mockResolvedValue(true),
    ensureSheetInitialized: vi.fn().mockResolvedValue(undefined),
    setupDashboardTab: vi.fn().mockResolvedValue(undefined),
  },
}));

// Identitas dummy untuk uji peran (bukan nomor asli)
const SUPER_ADMIN_PHONE = "628123456789";
const MEMBER_PHONE = "628123456780";
const TARGET_PHONE = "6281234567890";

// Gerbang Super Admin menolak dengan pesan yang menyebut perintah yang diketik.
const gateRefusal = (cmd: string) => "⚠️ Perintah `" + cmd + "` hanya dapat dijalankan oleh Super Admin.";

// Tes ini mengunci gerbang: perintah manajemen pengguna dan /hapus hanya untuk
// Super Admin, dan seorang anggota ditolak sebelum ada satu pun tulisan ke repo.
describe("CommandHandler: perintah yang hanya untuk Super Admin", () => {
  let mockUserRepo: any;
  let mockTrxRepo: any;

  beforeEach(() => {
    mockUserRepo = {
      isSuperAdminAsync: vi.fn().mockImplementation(async (p: string) => p === SUPER_ADMIN_PHONE),
      upsertUser: vi.fn().mockResolvedValue({}),
      setUserStatus: vi.fn().mockResolvedValue({ affectedUsers: [{ phone_number: TARGET_PHONE, name: "Budi Test" }] }),
      setUserRole: vi.fn().mockResolvedValue({ phone_number: TARGET_PHONE, name: "Budi Test", role: "super_admin" }),
      // /tambah membaca chat_logs lewat (userRepo as any).supabase untuk mencari LID
      // dengan nama mirip; rantai minimal ini mengembalikan kosong sehingga jalur
      // aslinya berjalan alih-alih terhenti di catch yang ditelan.
      supabase: {
        from: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue({ data: [] }),
            }),
          }),
        }),
      },
    };
    mockTrxRepo = {
      getRecentTransactions: vi.fn().mockResolvedValue([]),
      generateTransactionId: vi.fn().mockReturnValue("TRX-TEST-001"),
      updateGSheetRow: vi.fn().mockResolvedValue(undefined),
      deleteTransaction: vi.fn().mockResolvedValue(null),
    };
  });

  describe("/tambah (daftarkan pengguna)", () => {
    it.each(["/tambah", "/izinkan", "/setujui", "/approve"])("menolak %s dari anggota tanpa mendaftarkan siapa pun", async (cmd) => {
      const handler = new CommandHandler(mockUserRepo, mockTrxRepo);
      const res = await handler.handleCommand(MEMBER_PHONE, `${cmd} 081234567890 Budi Test super_admin`);
      expect(res.handled).toBe(true);
      expect(res.responseMessage).toBe(gateRefusal(cmd));
      expect(mockUserRepo.upsertUser).not.toHaveBeenCalled();
    });

    it("super admin bisa mendaftarkan pengguna dengan /tambah", async () => {
      const handler = new CommandHandler(mockUserRepo, mockTrxRepo);
      const res = await handler.handleCommand(SUPER_ADMIN_PHONE, "/tambah 081234567890 Budi Test super_admin");
      expect(res.handled).toBe(true);
      expect(res.responseMessage).toContain("berhasil didaftarkan");
      expect(mockUserRepo.upsertUser).toHaveBeenCalledWith({
        phone_number: TARGET_PHONE,
        name: "Budi Test",
        role: "super_admin",
        status: "active",
      });
    });
  });

  describe("/aktifkan (buka blokir pengguna)", () => {
    it.each(["/aktifkan", "/unblock", "/buka", "/bukablokir"])("menolak %s dari anggota tanpa mengubah status", async (cmd) => {
      const handler = new CommandHandler(mockUserRepo, mockTrxRepo);
      const res = await handler.handleCommand(MEMBER_PHONE, `${cmd} 081234567890`);
      expect(res.handled).toBe(true);
      expect(res.responseMessage).toBe(gateRefusal(cmd));
      expect(mockUserRepo.setUserStatus).not.toHaveBeenCalled();
    });

    it("super admin bisa membuka blokir dengan /aktifkan", async () => {
      const handler = new CommandHandler(mockUserRepo, mockTrxRepo);
      const res = await handler.handleCommand(SUPER_ADMIN_PHONE, "/aktifkan 081234567890");
      expect(res.handled).toBe(true);
      expect(res.responseMessage).toContain("PEMBUKAAN BLOKIR BERHASIL");
      expect(mockUserRepo.setUserStatus).toHaveBeenCalledWith("081234567890", "active");
    });
  });

  describe("/blokir (blokir pengguna)", () => {
    it.each(["/blokir", "/block"])("menolak %s dari anggota, juga saat sasaran Super Admin", async (cmd) => {
      const handler = new CommandHandler(mockUserRepo, mockTrxRepo);
      const res = await handler.handleCommand(MEMBER_PHONE, `${cmd} ${SUPER_ADMIN_PHONE}`);
      expect(res.handled).toBe(true);
      expect(res.responseMessage).toBe(gateRefusal(cmd));
      expect(mockUserRepo.setUserStatus).not.toHaveBeenCalled();
    });

    it("super admin bisa memblokir pengguna dengan /blokir", async () => {
      const handler = new CommandHandler(mockUserRepo, mockTrxRepo);
      const res = await handler.handleCommand(SUPER_ADMIN_PHONE, "/blokir 081234567890");
      expect(res.handled).toBe(true);
      expect(res.responseMessage).toContain("PEMBLOKIRAN BERHASIL");
      expect(mockUserRepo.setUserStatus).toHaveBeenCalledWith("081234567890", "blocked");
    });
  });

  describe("/peran (ubah peran)", () => {
    it.each(["/peran", "/role", "/ubahperan", "/setrole"])("menolak %s dari anggota tanpa mengubah peran", async (cmd) => {
      const handler = new CommandHandler(mockUserRepo, mockTrxRepo);
      const res = await handler.handleCommand(MEMBER_PHONE, `${cmd} 081234567890 super_admin`);
      expect(res.handled).toBe(true);
      expect(res.responseMessage).toBe(gateRefusal(cmd));
      expect(mockUserRepo.setUserRole).not.toHaveBeenCalled();
    });

    it("super admin bisa mengubah peran dengan /peran", async () => {
      const handler = new CommandHandler(mockUserRepo, mockTrxRepo);
      const res = await handler.handleCommand(SUPER_ADMIN_PHONE, "/peran 081234567890 super_admin");
      expect(res.handled).toBe(true);
      expect(res.responseMessage).toContain("berhasil diubah menjadi: *SUPER_ADMIN*");
      expect(mockUserRepo.setUserRole).toHaveBeenCalledWith(TARGET_PHONE, "super_admin");
    });
  });

  describe("/hapus (hapus transaksi)", () => {
    const trx = {
      id: "TRX-TEST-001",
      date: "2026-08-20",
      merchant: "Toko Test",
      total_amount: 50000,
      user_name: "Budi Test",
    };

    it.each(["/hapus", "/delete"])("menolak %s dari anggota tanpa menghapus apa pun", async (cmd) => {
      const handler = new CommandHandler(mockUserRepo, mockTrxRepo);
      const res = await handler.handleCommand(MEMBER_PHONE, `${cmd} TRX-TEST-001`);
      expect(res.handled).toBe(true);
      expect(res.responseMessage).toBe(gateRefusal(cmd));
      expect(mockTrxRepo.deleteTransaction).not.toHaveBeenCalled();
    });

    it("super admin bisa menghapus transaksi dengan /hapus", async () => {
      mockTrxRepo.deleteTransaction = vi.fn().mockResolvedValue(trx);
      const handler = new CommandHandler(mockUserRepo, mockTrxRepo);
      const res = await handler.handleCommand(SUPER_ADMIN_PHONE, "/hapus TRX-TEST-001");
      expect(res.handled).toBe(true);
      expect(res.responseMessage).toContain("TRANSAKSI BERHASIL DIHAPUS");
      expect(mockTrxRepo.deleteTransaction).toHaveBeenCalledWith("TRX-TEST-001");
    });

    it("ID yang tidak ada dibalas tidak ditemukan: repository tidak menghapus apa pun", async () => {
      const handler = new CommandHandler(mockUserRepo, mockTrxRepo);
      const res = await handler.handleCommand(SUPER_ADMIN_PHONE, "/hapus TRX-TEST-404");
      expect(res.handled).toBe(true);
      expect(res.responseMessage).toContain("TRX-TEST-404");
      expect(res.responseMessage).toContain("tidak ditemukan");
      expect(mockTrxRepo.deleteTransaction).toHaveBeenCalledTimes(1);
    });
  });
});
