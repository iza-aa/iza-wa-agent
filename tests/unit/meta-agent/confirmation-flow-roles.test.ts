import { describe, it, expect, vi, beforeEach } from "vitest";
import { ConfirmationFlow } from "../../../src/meta-agent/confirmation-flow.js";
import { PendingActionRecord } from "../../../src/db/repositories/pending-action.repository.js";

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

function manageUserDraft(userPhone: string, payload: Record<string, any>): PendingActionRecord {
  return {
    id: "PA-TEST-001",
    user_phone: userPhone,
    user_name: "Budi Test",
    action_type: "MANAGE_USER",
    payload,
    status: "PENDING",
  };
}

const ALL_ACTIONS: Array<[string, Record<string, any>]> = [
  ["ADD", { action: "ADD", target_phone: TARGET_PHONE, target_name: "Budi Test", role: "member", summary: "dummy" }],
  ["BLOCK", { action: "BLOCK", target_phone: TARGET_PHONE, summary: "dummy" }],
  ["UNBLOCK", { action: "UNBLOCK", target_phone: TARGET_PHONE, summary: "dummy" }],
  ["CHANGE_ROLE", { action: "CHANGE_ROLE", target_phone: TARGET_PHONE, role: "super_admin", summary: "dummy" }],
];

describe("ConfirmationFlow MANAGE_USER role guard", () => {
  let mockPendingRepo: any;
  let mockUserRepo: any;

  beforeEach(() => {
    mockPendingRepo = {
      confirmAction: vi.fn().mockResolvedValue(true),
    };
    mockUserRepo = {
      isSuperAdminAsync: vi.fn().mockImplementation(async (p: string) => p === SUPER_ADMIN_PHONE),
      upsertUser: vi.fn().mockResolvedValue({}),
      setUserStatus: vi.fn().mockResolvedValue(true),
      setUserRole: vi.fn().mockResolvedValue({}),
    };
  });

  it.each(ALL_ACTIONS)("refuses a %s draft confirmed by a member and leaves it pending", async (_action, payload) => {
    const flow = new ConfirmationFlow(mockPendingRepo, {} as any, mockUserRepo);
    const res = await flow.executeConfirmedDraft(manageUserDraft(MEMBER_PHONE, payload));
    expect(res.success).toBe(false);
    expect(res.replyText).toContain("Aksi manajemen pengguna hanya dapat dikonfirmasi oleh Super Admin");
    expect(mockUserRepo.upsertUser).not.toHaveBeenCalled();
    expect(mockUserRepo.setUserStatus).not.toHaveBeenCalled();
    expect(mockUserRepo.setUserRole).not.toHaveBeenCalled();
    expect(mockPendingRepo.confirmAction).not.toHaveBeenCalled();
  });

  it("executes an ADD draft confirmed by a super admin", async () => {
    const flow = new ConfirmationFlow(mockPendingRepo, {} as any, mockUserRepo);
    const res = await flow.executeConfirmedDraft(
      manageUserDraft(SUPER_ADMIN_PHONE, { action: "ADD", target_phone: TARGET_PHONE, target_name: "Budi Test", role: "member", summary: "dummy" })
    );
    expect(res.success).toBe(true);
    expect(res.replyText).toContain("Anggota Berhasil Didaftarkan");
    expect(mockUserRepo.upsertUser).toHaveBeenCalledWith({
      phone_number: TARGET_PHONE,
      name: "Budi Test",
      role: "member",
      status: "active",
    });
    expect(mockPendingRepo.confirmAction).toHaveBeenCalledWith("PA-TEST-001", SUPER_ADMIN_PHONE);
  });

  it("executes a CHANGE_ROLE draft confirmed by a super admin", async () => {
    const flow = new ConfirmationFlow(mockPendingRepo, {} as any, mockUserRepo);
    const res = await flow.executeConfirmedDraft(
      manageUserDraft(SUPER_ADMIN_PHONE, { action: "CHANGE_ROLE", target_phone: TARGET_PHONE, role: "super_admin", summary: "dummy" })
    );
    expect(res.success).toBe(true);
    expect(res.replyText).toContain("Peran Pengguna Berhasil Diperbarui");
    expect(mockUserRepo.setUserRole).toHaveBeenCalledWith(TARGET_PHONE, "super_admin");
    expect(mockPendingRepo.confirmAction).toHaveBeenCalledWith("PA-TEST-001", SUPER_ADMIN_PHONE);
  });
});
