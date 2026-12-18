/**
 * Utilitas Normalisasi Nomor Telepon WhatsApp
 * Memastikan semua nomor berformat standar Indonesia '628xxxxxxxx'
 */

/**
 * Nomor HP untuk sebuah LID WhatsApp multi-device. Pasangan "lid:nomor"
 * dibaca dari WHATSAPP_LID_MAPPING (dipisah koma).
 */
function knownLidPhone(lid: string): string | null {
  // Entri tanpa LID ("") tidak boleh cocok dengan pengirim tanpa digit.
  if (!lid) return null;

  const pair = (process.env.WHATSAPP_LID_MAPPING ?? "")
    .split(",")
    .map((entry) => entry.split(":").map((part) => part.replace(/\D/g, "")))
    .find(([lidPart]) => lidPart !== "" && lidPart === lid);

  return pair?.[1] || null;
}

export function normalizePhoneNumber(raw: string): string {
  if (!raw) return "";

  // 1. Hapus suffix WhatsApp jid/lid/group dan semua karakter non-digit
  let digits = raw
    .replace(/@s\.whatsapp\.net|@c\.us|@lid|@g\.us/gi, "")
    .replace(/[^0-9]/g, "");

  // 2. Multi-device WhatsApp LID mapping yang dikenal. Pasangan lid:nomor
  //    dibaca dari WHATSAPP_LID_MAPPING di .env agar nomor pribadi tidak
  //    disimpan di repository. Nomor dari mapping tetap dinormalkan (bisa
  //    ditulis dalam bentuk 08xx).
  const mapped = knownLidPhone(digits);
  if (mapped) digits = mapped;

  // 3. Konversi format awal (08xx -> 628xx, 8xx -> 628xx)
  if (digits.startsWith("08")) {
    digits = "62" + digits.slice(1);
  } else if (digits.startsWith("8") && digits.length >= 9 && digits.length <= 13) {
    digits = "62" + digits;
  } else if (digits.startsWith("0") && digits.length >= 9) {
    digits = "62" + digits.slice(1);
  }

  return digits;
}

/**
 * True ketika `sender` (nomor atau JID WhatsApp) adalah nomor pada `phone`,
 * dalam bentuk tulisan apa pun. Tanpa nomor yang dikonfigurasi, tidak ada
 * pengirim yang dianggap akun sendiri.
 */
export function isSamePhoneNumber(sender: string, phone: string | undefined): boolean {
  const expected = normalizePhoneNumber(phone ?? "");
  if (!expected) return false;

  return normalizePhoneNumber(sender) === expected;
}
