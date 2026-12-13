import type { StatusKelas } from "@prisma/client";

/**
 * Satu kelas = satu kartu di daftar. Di database, setiap level tetap berupa baris
 * Kelas terpisah (dihubungkan `cohortId`), tetapi di tampilan hanya level yang
 * sedang berjalan yang menjadi kartu; level lain menjadi "Riwayat Level" di dalam
 * kartu itu. Saat level berikutnya mulai berjalan, kartu yang sama berganti judul.
 */

export type SaudaraKelas = {
	id: string;
	statusKelas: StatusKelas | null;
	createdAt: Date;
};

/** Satu level dalam riwayat (dipakai server & tampilan). */
export type RiwayatLevelItem = {
	id: string;
	kodeKelas: string;
	level: number;
	namaJenis: string | null;
	statusKelas: StatusKelas | null;
	/** Jumlah murid yang pernah terdaftar di level ini (semua status). */
	jumlahMurid: number;
	jumlahSesi: number;
	tanggalMulai: Date | null;
	tanggalSelesai: Date | null;
};

export type RiwayatKelas = {
	/** Level-level sebelumnya, dari yang paling awal. */
	sebelumnya: RiwayatLevelItem[];
	/** Level berikutnya yang sudah disiapkan (menunggu level ini selesai). */
	berikutnya: RiwayatLevelItem[];
};

/** Status kelas yang sedang "hidup" (menjadi kartu utama). */
const STATUS_HIDUP: ReadonlyArray<StatusKelas> = [
	"RUNNING",
	"WAITING",
	"TRIAL",
];

/** a lebih baru daripada b (urutan pembuatan; id sebagai pemutus seri). */
export function lebihBaru(a: SaudaraKelas, b: SaudaraKelas): boolean {
	const ta = a.createdAt.getTime();
	const tb = b.createdAt.getTime();
	if (ta !== tb) return ta > tb;
	return a.id > b.id;
}

/**
 * Apakah `kelas` tampil sebagai kartu di daftar? `saudara` = semua kelas dalam
 * cohort yang sama (boleh termasuk `kelas` sendiri).
 *
 * - RUNNING / WAITING / TRIAL : selalu tampil.
 * - LEVEL_UP  : level berikutnya yang sudah disiapkan. TIDAK menjadi kartu sendiri
 *               selama masih ada level yang berjalan. Hanya tampil bila tidak ada
 *               level berjalan sama sekali (agar tidak pernah hilang dari daftar).
 * - COMPLETED : hanya level TERAKHIR dari cohort yang sudah benar-benar selesai.
 *               Level lama yang sudah digantikan menjadi riwayat, bukan kartu.
 */
export function tampilkanSebagaiKartu(
	kelas: SaudaraKelas,
	saudara: SaudaraKelas[],
): boolean {
	const lain = saudara.filter((s) => s.id !== kelas.id);

	switch (kelas.statusKelas) {
		case "RUNNING":
		case "WAITING":
		case "TRIAL":
			return true;

		case "LEVEL_UP":
			return !lain.some(
				(s) => s.statusKelas !== null && STATUS_HIDUP.includes(s.statusKelas),
			);

		case "COMPLETED": {
			const adaLanjutan = lain.some(
				(s) =>
					s.statusKelas !== null &&
					(STATUS_HIDUP.includes(s.statusKelas) ||
						s.statusKelas === "LEVEL_UP"),
			);
			if (adaLanjutan) return false;
			// Hanya level selesai yang paling baru
			return !lain.some(
				(s) => s.statusKelas === "COMPLETED" && lebihBaru(s, kelas),
			);
		}

		default:
			return false;
	}
}

/** Memisahkan saudara kelas menjadi level sebelumnya dan level berikutnya (kronologis). */
export function pisahRiwayat<T extends SaudaraKelas>(
	kelas: SaudaraKelas,
	saudara: T[],
): { sebelumnya: T[]; berikutnya: T[] } {
	const lain = saudara.filter((s) => s.id !== kelas.id);
	const urut = (a: T, b: T) => (lebihBaru(a, b) ? 1 : -1);

	return {
		sebelumnya: lain.filter((s) => !lebihBaru(s, kelas)).sort(urut),
		berikutnya: lain.filter((s) => lebihBaru(s, kelas)).sort(urut),
	};
}

/**
 * Untuk halaman detail: dari daftar seluruh level cohort (kronologis), bagi
 * menjadi level sebelum, level yang sedang dibuka (`saatIni`), dan level sesudah
 * `kelasId`. Kelas tidak ditemukan -> semuanya kosong.
 */
export function bagiRiwayatDariDaftar<T extends { id: string }>(
	daftar: T[],
	kelasId: string,
): { sebelumnya: T[]; saatIni: T | null; berikutnya: T[] } {
	const indeks = daftar.findIndex((d) => d.id === kelasId);
	if (indeks === -1) return { sebelumnya: [], saatIni: null, berikutnya: [] };
	return {
		sebelumnya: daftar.slice(0, indeks),
		saatIni: daftar[indeks] ?? null,
		berikutnya: daftar.slice(indeks + 1),
	};
}
