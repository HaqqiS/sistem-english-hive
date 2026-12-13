/** Urutan hari dalam seminggu (Senin lebih dulu). Nilai sesuai enum `Hari` di database. */
const URUTAN_HARI = [
	"SENIN",
	"SELASA",
	"RABU",
	"KAMIS",
	"JUMAT",
	"SABTU",
	"MINGGU",
] as const;

type JamSlot = { jamMulai: string; jamSelesai: string };

export type JadwalKelasItem = {
	id: string;
	hari: string;
	jamSlotTetap?: JamSlot | null;
	jamSlotCustom?: JamSlot | null;
};

/** "SENIN" -> "Senin". Nilai tak dikenal tetap ditampilkan apa adanya (huruf awal besar). */
export function labelHari(hari: string): string {
	const h = hari.trim().toLowerCase();
	return h.charAt(0).toUpperCase() + h.slice(1);
}

/** Slot tetap lebih diutamakan daripada slot custom; kosong -> null. */
export function slotJadwal(j: JadwalKelasItem): JamSlot | null {
	return j.jamSlotTetap ?? j.jamSlotCustom ?? null;
}

/** Contoh: "14:00 - 15:30". Tanpa slot -> "-". */
export function rentangJam(j: JadwalKelasItem): string {
	const slot = slotJadwal(j);
	return slot ? `${slot.jamMulai} - ${slot.jamSelesai}` : "-";
}

const urutanHari = (hari: string) => {
	const i = URUTAN_HARI.indexOf(
		hari.trim().toUpperCase() as (typeof URUTAN_HARI)[number],
	);
	return i === -1 ? URUTAN_HARI.length : i;
};

/**
 * Mengurutkan jadwal: Senin sampai Minggu, lalu jam mulai. Tidak mengubah array
 * aslinya. Hari tak dikenal ditaruh paling akhir; jadwal tanpa jam sebelum yang berjam
 * pada hari yang sama tidak diutamakan (ditaruh sesudahnya).
 */
export function urutkanJadwal<T extends JadwalKelasItem>(jadwal: T[]): T[] {
	return [...jadwal].sort((a, b) => {
		const hari = urutanHari(a.hari) - urutanHari(b.hari);
		if (hari !== 0) return hari;

		const ja = slotJadwal(a)?.jamMulai ?? "99:99";
		const jb = slotJadwal(b)?.jamMulai ?? "99:99";
		if (ja !== jb) return ja < jb ? -1 : 1;

		return a.id.localeCompare(b.id);
	});
}
