import type { PrismaClient } from "@prisma/client";
import {
	pisahRiwayat,
	type RiwayatKelas,
	type RiwayatLevelItem,
	tampilkanSebagaiKartu,
} from "@/lib/kartu-kelas";

type Db = Pick<PrismaClient, "kelas" | "sesiPertemuanKelas">;

type KelasKohort = RiwayatLevelItem & {
	cohortId: string;
	createdAt: Date;
	bulanTahunAjar: string;
};

/**
 * Mengambil seluruh level (baris Kelas) dari beberapa cohort sekaligus, lengkap
 * dengan jumlah murid, jumlah sesi, dan tanggal mulai/selesai (dari sesi pertama
 * dan terakhir). Hanya 2 query berapa pun jumlah cohort-nya.
 */
export async function ambilKelasPerKohort(
	db: Db,
	cohortIds: string[],
): Promise<Map<string, KelasKohort[]>> {
	const hasil = new Map<string, KelasKohort[]>();
	const unik = [...new Set(cohortIds)];
	if (unik.length === 0) return hasil;

	const kelas = await db.kelas.findMany({
		where: { cohortId: { in: unik } },
		select: {
			id: true,
			cohortId: true,
			kodeKelas: true,
			level: true,
			statusKelas: true,
			createdAt: true,
			bulanTahunAjar: true,
			jenisKelasRel: { select: { nama: true } },
			_count: {
				select: { pendaftaranKelases: true, sesiPertemuanKelases: true },
			},
		},
	});

	const rentang = await db.sesiPertemuanKelas.groupBy({
		by: ["kelasId"],
		where: { kelasId: { in: kelas.map((k) => k.id) } },
		_min: { tanggalWaktu: true },
		_max: { tanggalWaktu: true },
	});
	const rentangPerKelas = new Map(rentang.map((r) => [r.kelasId, r]));

	for (const k of kelas) {
		const r = rentangPerKelas.get(k.id);
		const item: KelasKohort = {
			id: k.id,
			cohortId: k.cohortId,
			kodeKelas: k.kodeKelas,
			level: k.level,
			namaJenis: k.jenisKelasRel?.nama ?? null,
			statusKelas: k.statusKelas,
			createdAt: k.createdAt,
			bulanTahunAjar: k.bulanTahunAjar,
			jumlahMurid: k._count.pendaftaranKelases,
			jumlahSesi: k._count.sesiPertemuanKelases,
			tanggalMulai: r?._min.tanggalWaktu ?? null,
			tanggalSelesai: r?._max.tanggalWaktu ?? null,
		};
		const daftar = hasil.get(k.cohortId);
		if (daftar) daftar.push(item);
		else hasil.set(k.cohortId, [item]);
	}
	return hasil;
}

const bersihkan = ({
	cohortId: _c,
	createdAt: _t,
	bulanTahunAjar: _b,
	...item
}: KelasKohort): RiwayatLevelItem => item;

/**
 * Menerapkan aturan "satu kelas = satu kartu" pada hasil daftar kelas:
 *  - level lama yang sudah digantikan dan level berikutnya yang masih menunggu
 *    tidak lagi menjadi kartu sendiri;
 *  - setiap kartu membawa `riwayatLevel` (level sebelumnya + yang sudah disiapkan).
 * Urutan baris masukan dipertahankan.
 */
export async function terapkanKartuTerkini<
	T extends { id: string; cohortId: string },
>(db: Db, rows: T[]): Promise<(T & { riwayatLevel: RiwayatKelas })[]> {
	if (rows.length === 0) return [];

	const peta = await ambilKelasPerKohort(
		db,
		rows.map((r) => r.cohortId),
	);

	const hasil: (T & { riwayatLevel: RiwayatKelas })[] = [];
	for (const row of rows) {
		const saudara = peta.get(row.cohortId) ?? [];
		const diri = saudara.find((s) => s.id === row.id);

		// Defensif: jika datanya tidak ditemukan, jangan menyembunyikan kelas.
		if (!diri) {
			hasil.push({ ...row, riwayatLevel: { sebelumnya: [], berikutnya: [] } });
			continue;
		}
		if (!tampilkanSebagaiKartu(diri, saudara)) continue;

		const { sebelumnya, berikutnya } = pisahRiwayat(diri, saudara);
		hasil.push({
			...row,
			riwayatLevel: {
				sebelumnya: sebelumnya.map(bersihkan),
				berikutnya: berikutnya.map(bersihkan),
			},
		});
	}
	return hasil;
}

/** Seluruh level dalam satu cohort, urut dari yang paling awal. */
export async function riwayatKohort(db: Db, cohortId: string) {
	const peta = await ambilKelasPerKohort(db, [cohortId]);
	const daftar = peta.get(cohortId) ?? [];
	return daftar.sort((a, b) => {
		const d = a.createdAt.getTime() - b.createdAt.getTime();
		return d !== 0 ? d : a.id.localeCompare(b.id);
	});
}
