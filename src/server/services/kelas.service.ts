import type { PrismaClient } from "@prisma/client";
import {
	StatusAbsenMurid,
	StatusKelas,
	StatusPembayaran,
	StatusPendaftaran,
} from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { BATAS_SESI, JUMLAH_PERTEMUAN_PER_BLOK } from "@/constants/pembayaran";
import dayjs, { formatToWITA, TIMEZONE_BISNIS } from "@/utils/dateUtils";
import { processAutoBilling } from "./pembayaran.service";
import { syncMuridStatus } from "./pendaftaran.service";

// Tipe untuk Transaksi Prisma (agar bisa dipakai di dalam tx)
type PrismaTx = Omit<
	PrismaClient,
	"$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends"
>;

interface HandleLevelUpParams {
	tx: PrismaTx; // Menerima transaction client
	jadwal: {
		kelasId: string;
		ruangId: string;
		kelas?: {
			id: string;
		};
	};
}

/**
 * Menangani logika Auto-Generate Level Baru (Trigger di Sesi 20)
 */
export const handleAutoLevelUp = async ({
	tx,
	jadwal,
}: HandleLevelUpParams) => {
	// 1. Fetch Class + Master Data Relation
	const currentClass = await tx.kelas.findUnique({
		where: { id: jadwal.kelas?.id || jadwal.kelasId },
		include: { jenisKelasRel: { include: { nextLevel: true } } },
	});

	if (!currentClass?.jenisKelasRel) {
		console.error("Data kelas atau Master JenisKelas tidak ditemukan.");
		return null;
	}

	// Determine next level and class type
	let nextLevel = currentClass.level + 1;
	let nextJenisKelasId = currentClass.jenisKelasRel.id;
	let nextJenisKelasNama = currentClass.jenisKelasRel.nama;
	let nextJenisKelasHarga = currentClass.jenisKelasRel.harga;

	if (currentClass.level >= 4) {
		// Check progression from DB
		if (!currentClass.jenisKelasRel.nextLevel) {
			console.log(
				"Sudah mencapai level max dan tidak ada program lanjutan (DB).",
			);
			return null;
		}

		nextLevel = 1;
		nextJenisKelasId = currentClass.jenisKelasRel.nextLevel.id;
		nextJenisKelasNama = currentClass.jenisKelasRel.nextLevel.nama;
		nextJenisKelasHarga = currentClass.jenisKelasRel.nextLevel.harga;
	}

	// Cek apakah kelas tujuan sudah ada
	const existingClass = await tx.kelas.findFirst({
		where: {
			cohortId: currentClass.cohortId,
			jenisKelasId: nextJenisKelasId,
			level: nextLevel,
		},
	});
	if (existingClass) {
		console.log("Kelas level selanjutnya sudah ada, skip pembuatan.");
		return existingClass;
	}

	const newBulanTahun = currentClass.bulanTahunAjar;
	const oldKode = currentClass.kodeKelas;

	// Logic replace string kode kelas
	// Replace JenisKelas Name in string if changed (case-insensitive)
	let newKodeKelas = oldKode;

	const escapeRegExp = (str: string) =>
		str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const oldNameStr = `${currentClass.jenisKelasRel.nama} ${currentClass.level}`;
	const oldNameRegex = new RegExp(escapeRegExp(oldNameStr), "i");

	if (nextJenisKelasId !== currentClass.jenisKelasRel.id) {
		// Replace Old Name with New Name
		const newNameStr = `${nextJenisKelasNama} ${nextLevel}`.toUpperCase();
		newKodeKelas = newKodeKelas.replace(oldNameRegex, newNameStr);
	} else {
		// Just increment level
		const newNameStr =
			`${currentClass.jenisKelasRel.nama} ${nextLevel}`.toUpperCase();
		newKodeKelas = newKodeKelas.replace(oldNameRegex, newNameStr);
	}

	newKodeKelas = newKodeKelas.replace(
		/\|\s\d{2}\/\d{4}$/,
		`| ${newBulanTahun}`,
	);

	// Create New Class using Master Data Price
	const newKelas = await tx.kelas.create({
		data: {
			jenisKelasId: nextJenisKelasId,
			level: nextLevel,
			grup: currentClass.grup,
			// tipe is inherited from Master, but if Schema removed it from Kelas, we don't need to set it.
			bulanTahunAjar: newBulanTahun,
			hargaKelas: nextJenisKelasHarga, // Use New Price!
			deskripsi: currentClass.deskripsi,
			kodeKelas: newKodeKelas,
			cohortId: currentClass.cohortId,
			cabangId: currentClass.cabangId,
			statusKelas: StatusKelas.LEVEL_UP,
		},
	});

	const prevGurus = await tx.historyGuruKelas.findMany({
		where: { kelasId: currentClass.id, statusGuru: "ACTIVE" },
	});

	if (prevGurus.length > 0) {
		await tx.historyGuruKelas.createMany({
			data: prevGurus.map((pg) => ({
				kelasId: newKelas.id,
				guruId: pg.guruId,
				statusGuru: "ACTIVE",
				peran: pg.peran,
				// mulaiPada diisi saat admin mengaktifkan kelas ini (LEVEL_UP → RUNNING)
			})),
		});
	}

	// B. Copy Jadwal Kelas Lama ke Kelas Baru
	const oldJadwals = await tx.jadwalKelas.findMany({
		where: { kelasId: currentClass.id },
	});

	if (oldJadwals.length > 0) {
		const jadwalData = oldJadwals.map((old) => ({
			kelasId: newKelas.id,
			ruangId: old.ruangId,
			hari: old.hari,
			jamSlotTetapId: old.jamSlotTetapId,
			jamSlotCustomId: old.jamSlotCustomId,
		}));

		await tx.jadwalKelas.createMany({
			data: jadwalData,
		});
	}
	// C. Pindahkan Murid Aktif & Off Sementara
	const activeStudents = await tx.pendaftaranKelas.findMany({
		where: {
			kelasId: currentClass.id,
			status: {
				in: [StatusPendaftaran.AKTIF, StatusPendaftaran.OFF_SEMENTARA],
			},
		},
	});

	const totalTagihan = newKelas.hargaKelas * JUMLAH_PERTEMUAN_PER_BLOK;
	const estimasiMulai = dayjs().add(2, "week").toDate();
	const estimasiMulaiString = dayjs(estimasiMulai).format("YYYY-MM-DD");

	await Promise.all(
		activeStudents.map(async (student) => {
			const newReg = await tx.pendaftaranKelas.create({
				data: {
					muridId: student.muridId,
					kelasId: newKelas.id,
					tanggalMulai: estimasiMulaiString,
					status: student.status ?? StatusPendaftaran.AKTIF,
				},
			});

			// 1. Tagihan SPP
			await tx.pembayaran.create({
				data: {
					pendaftaranKelasId: newReg.id,
					pembayaranKe: 1,
					jumlahBayar: totalTagihan,
					jumlahPertemuan: JUMLAH_PERTEMUAN_PER_BLOK,
					tanggalJatuhTempo: estimasiMulai,
					statusBayar: StatusPembayaran.PENDING,
					note: "Auto-Generate Level Up (Menunggu Konfirmasi)",
				},
			});

			// 2. Tagihan Buku TIDAK dibuat otomatis lagi.
			// Admin menambahkan tagihan Buku secara manual lewat halaman
			// "Pembayaran Kelas" di /admin/pembayaran?kelasId=...
			// 3. Sync Status Murid
			await syncMuridStatus(tx, student.muridId);
		}),
	);

	return newKelas;
};

/**
 * Menangani penutupan kelas lama (Trigger di Sesi 24)
 *
 * Hanya kelas yang sudah mencapai batas sesi yang ditutup. Kelas level
 * berikutnya (status LEVEL_UP, dibuat otomatis di sesi 20) TIDAK diubah:
 * kapan ia resmi menjadi RUNNING dan penggantian nama/kodenya adalah
 * keputusan admin (lewat "Edit Data Kelas").
 */
export const handleClassCompletion = async (
	tx: PrismaTx,
	kelasId: string,
	totalSesi: number,
) => {
	if (totalSesi >= BATAS_SESI) {
		console.log(`[AUTO-FINISH] Menutup kelas ID ${kelasId}`);

		// A. Ambil daftar murid sebelum dimatikan untuk sinkronisasi status nanti
		const studentsToSync = await tx.pendaftaranKelas.findMany({
			where: { kelasId: kelasId },
			select: { muridId: true },
		});

		// Matikan Pendaftaran Lama
		await tx.pendaftaranKelas.updateMany({
			where: { kelasId: kelasId },
			data: { status: StatusPendaftaran.NON_AKTIF },
		});

		// Sinkronisasi status setiap murid secara cerdas
		for (const s of studentsToSync) {
			await syncMuridStatus(tx, s.muridId);
		}

		// Hapus Jadwal Lama
		await tx.jadwalKelas.deleteMany({
			where: { kelasId: kelasId },
		});

		// Set Guru History jadi INACTIVE
		await tx.historyGuruKelas.updateMany({
			where: { kelasId: kelasId, statusGuru: "ACTIVE" },
			data: {
				statusGuru: "INACTIVE",
				selesaiPada: dayjs().format("YYYY-MM-DD"),
			},
		});

		// Update Status Kelas Jadi COMPLETED.
		// Kelas level berikutnya dibiarkan LEVEL_UP sampai admin mengaktifkannya.
		await tx.kelas.update({
			where: { id: kelasId },
			data: { statusKelas: "COMPLETED" },
		});

		return true; // Selesai
	}
	return false; // Belum selesai
};

/**
 * Core Service untuk membuat Sesi Pertemuan Kelas (Internal use in mutations)
 */
export const createSesiPertemuanCore = async (
	tx: PrismaTx,
	input: {
		kelasId: string;
		ruangId: string;
		tanggalWaktu: Date;
		jadwalKelasId?: string;
		isTeacher?: boolean; // Label for special logic (double session check)
	},
) => {
	const { kelasId, ruangId, tanggalWaktu, jadwalKelasId, isTeacher } = input;

	// 1. Validasi Kepemilikan & Konsistensi (Cabang)
	const [kelas, ruang] = await Promise.all([
		tx.kelas.findUnique({
			where: { id: kelasId },
			select: { cabangId: true, kodeKelas: true },
		}),
		tx.ruang.findUnique({
			where: { id: ruangId },
			select: { cabangId: true, namaRuang: true },
		}),
	]);

	if (!kelas || !ruang) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Kelas atau Ruang tidak ditemukan.",
		});
	}

	if (kelas.cabangId !== ruang.cabangId) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: `Konflik Cabang: Kelas ${kelas.kodeKelas} dan Ruang ${ruang.namaRuang} berbeda cabang.`,
		});
	}

	// 2. Cek Total Sesi (Maksimal 24)
	const totalSesiSebelum = await tx.sesiPertemuanKelas.count({
		where: { kelasId: kelasId },
	});

	if (totalSesiSebelum >= BATAS_SESI) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: `Gagal membuat sesi: Kelas ini sudah mencapai batas maksimal ${BATAS_SESI} sesi.`,
		});
	}

	// 3. Double-Click Protection (Khusus Guru/Jadwal)
	if (isTeacher && jadwalKelasId) {
		const hariIniStart = dayjs(tanggalWaktu)
			.tz(TIMEZONE_BISNIS)
			.startOf("day")
			.toDate();
		const hariIniEnd = dayjs(tanggalWaktu)
			.tz(TIMEZONE_BISNIS)
			.endOf("day")
			.toDate();

		const sesiExistingHariIni = await tx.sesiPertemuanKelas.findFirst({
			where: {
				jadwalKelasId: jadwalKelasId,
				tanggalWaktu: {
					gte: hariIniStart,
					lte: hariIniEnd,
				},
			},
			select: { id: true },
		});

		if (sesiExistingHariIni) {
			// Perilaku "Toleran": Kembalikan sesi yang sudah ada
			return {
				sesi: sesiExistingHariIni,
				isExisting: true,
			};
		}
	}

	// 4. Create Sesi
	const newSesi = await tx.sesiPertemuanKelas.create({
		data: {
			kelasId,
			ruangId,
			tanggalWaktu,
			jadwalKelasId,
		},
	});

	// 5. Triggers
	const totalSesiSetelah = totalSesiSebelum + 1;

	// Level Up at Sesi 20
	if (totalSesiSetelah === 20) {
		// handleAutoLevelUp butuh 'jadwal' object. Jika tidak ada jadwalKelasId, kita buat mock minimal.
		await handleAutoLevelUp({
			tx,
			jadwal: {
				kelasId,
				ruangId,
				kelas: { id: kelasId },
			},
		});
	}

	return {
		sesi: newSesi,
		isExisting: false,
	};
};

/**
 * Siswa belum boleh diabsen jika tanggal masuk kelasnya (tanggalMulai, "YYYY-MM-DD")
 * belum tercapai pada tanggal sesi. Tanggal sesi dibaca dalam WITA supaya
 * tidak meleset sehari bila server berjalan di zona waktu lain (mis. UTC).
 * tanggalMulai kosong = tidak dibatasi.
 */
export const belumMulaiKelas = (
	tanggalMulai: string | null | undefined,
	tanggalSesi: Date,
): boolean =>
	!!tanggalMulai && tanggalMulai > formatToWITA(tanggalSesi, "YYYY-MM-DD");

/**
 * Mengisi absensi murid default untuk sebuah sesi, lalu menjalankan tagihan otomatis.
 *
 * Dipakai SAMA oleh guru ("Mulai Sesi") dan admin (tambah sesi / absensi manual)
 * supaya mekanisme sistem identik siapa pun yang membuat sesi:
 * - Murid AKTIF/TRIAL  → ALPA (default) + hitung tagihan otomatis
 * - Murid OFF_SEMENTARA → OFF_SEMENTARA (tidak ditagih)
 * - Murid yang tanggal masuk kelasnya belum tercapai pada tanggal sesi dilewati
 */
export const isiAbsensiMuridDefault = async (
	tx: PrismaTx,
	params: { sesiId: string; kelasId: string; tanggalWaktu: Date },
) => {
	const { sesiId, kelasId, tanggalWaktu } = params;

	const semuaMuridKelas = await tx.pendaftaranKelas.findMany({
		where: {
			kelasId,
			status: {
				in: [
					StatusPendaftaran.AKTIF,
					StatusPendaftaran.TRIAL,
					StatusPendaftaran.OFF_SEMENTARA,
				],
			},
		},
		select: {
			id: true,
			muridId: true,
			status: true,
			tanggalMulai: true,
		},
	});

	// Siswa yang tanggal masuk kelasnya belum tercapai tidak dibuatkan
	// absensi (ALPA/OFF) dan tidak ikut ditagih otomatis.
	const muridSudahMulai = semuaMuridKelas.filter(
		(m) => !belumMulaiKelas(m.tanggalMulai, tanggalWaktu),
	);

	const muridAktif = muridSudahMulai.filter(
		(m) =>
			m.status === StatusPendaftaran.AKTIF ||
			m.status === StatusPendaftaran.TRIAL,
	);
	const muridOffSementara = muridSudahMulai.filter(
		(m) => m.status === StatusPendaftaran.OFF_SEMENTARA,
	);

	if (muridAktif.length > 0) {
		await tx.absensiMurid.createMany({
			data: muridAktif.map((m) => ({
				muridId: m.muridId,
				sesiPertemuanKelasId: sesiId,
				status: StatusAbsenMurid.ALPA,
			})),
		});

		// Kalkulasi tagihan hanya untuk murid AKTIF/TRIAL
		await Promise.all(
			muridAktif.map((m) => processAutoBilling(tx, m.id, kelasId)),
		);
	}

	// Absensi OFF_SEMENTARA (read-only, tidak memicu tagihan)
	if (muridOffSementara.length > 0) {
		await tx.absensiMurid.createMany({
			data: muridOffSementara.map((m) => ({
				muridId: m.muridId,
				sesiPertemuanKelasId: sesiId,
				status: StatusAbsenMurid.OFF_SEMENTARA,
			})),
		});
	}
};

/**
 * Menandai absensi sebuah sesi selesai, lalu menjalankan pengecekan batas sesi:
 * di sesi ke-24 kelas lama ditutup (handleClassCompletion).
 *
 * Dipanggil guru lewat tombol "Selesaikan Absensi", dan otomatis untuk sesi yang
 * dibuat manual oleh admin (admin tidak punya langkah "selesaikan" terpisah).
 * Mengembalikan true bila kelas sudah mencapai batas sesi.
 */
export const selesaikanSesiPertemuan = async (
	tx: PrismaTx,
	params: { sesiId: string; kelasId: string },
) => {
	await tx.sesiPertemuanKelas.update({
		where: { id: params.sesiId },
		data: { isSelesaiAbsen: true },
	});

	const totalSesi = await tx.sesiPertemuanKelas.count({
		where: { kelasId: params.kelasId },
	});

	return handleClassCompletion(tx, params.kelasId, totalSesi);
};
