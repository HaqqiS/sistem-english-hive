import {
	KategoriTagihan,
	type MetodeBayar,
	type Prisma,
	type PrismaClient,
	StatusKelas,
	StatusMurid,
	StatusPembayaran,
	StatusPendaftaran,
} from "@prisma/client";
import { TRPCError } from "@trpc/server";
import z from "zod";
import { JUMLAH_PERTEMUAN_PER_BLOK } from "@/constants/pembayaran";
import { cabangProtectedProcedure, createTRPCRouter } from "@/server/api/trpc";
import { UserRole } from "@/server/auth/type";
import {
	getBlokirHariIni,
	hapusBlokirJadwal,
	setBlokirJadwal,
} from "@/server/services/blokir-absensi.service";
import dayjs, { TIMEZONE_BISNIS } from "@/utils/dateUtils";

export const dashboardRouter = createTRPCRouter({
	// 1. KPI Stats
	getKpiStats: cabangProtectedProcedure
		.input(z.object({ cabangId: z.string().optional().nullable() }).optional())
		.query(async ({ ctx, input }) => {
			const { db, allowedCabangId } = ctx;
			const filterCabangId = allowedCabangId ?? input?.cabangId;

			// Filter dasar untuk cabang
			const muridFilter: Prisma.MuridWhereInput = filterCabangId
				? { cabangId: filterCabangId }
				: {};
			const kelasFilter: Prisma.KelasWhereInput = filterCabangId
				? { cabangId: filterCabangId }
				: {};
			const pembayaranFilter: Prisma.PembayaranWhereInput = filterCabangId
				? { pendaftaranKelas: { Kelas: { cabangId: filterCabangId } } }
				: {};
			const tagihanLainFilter: Prisma.TagihanLainWhereInput = filterCabangId
				? { murid: { cabangId: filterCabangId } }
				: {};

			// Hitung secara paralel
			const [
				totalMuridAktif,
				totalMuridPendaftarBaru,
				totalMuridTrial,
				totalMuridWaiting,
				totalKelasAktif,
				totalKelasWaiting,
				totalKelasTrial,
				pendingPaymentRaw,
				pendingPaymentBukuRaw,
				pendingPaymentRegistrationRaw,
				attendanceToday,
			] = await Promise.all([
				// A. Total Murid Aktif
				db.murid.count({
					where: {
						...muridFilter,
						statusMurid: StatusMurid.AKTIF,
					},
				}),
				db.murid.count({
					where: {
						...muridFilter,
						statusMurid: StatusMurid.PENDAFTAR_BARU,
					},
				}),
				db.murid.count({
					where: {
						...muridFilter,
						statusMurid: StatusMurid.TRIAL,
					},
				}),
				db.murid.count({
					where: {
						...muridFilter,
						statusMurid: StatusMurid.WAITING_LIST,
					},
				}),

				// B. Total Kelas running, waiting, trial (Logic: Ada jadwal di masa depan atau statusnya dianggap aktif)
				db.kelas.count({
					where: {
						...kelasFilter,
						statusKelas: StatusKelas.RUNNING,
					},
				}),
				db.kelas.count({
					where: {
						...kelasFilter,
						statusKelas: StatusKelas.WAITING,
					},
				}),
				db.kelas.count({
					where: {
						...kelasFilter,
						statusKelas: StatusKelas.TRIAL,
					},
				}),

				// C. Pending Payment (Nominal)
				db.pembayaran.aggregate({
					where: {
						...pembayaranFilter,
						statusBayar: {
							in: [StatusPembayaran.BELUM_LUNAS, StatusPembayaran.PENDING],
						},
					},
					_sum: {
						jumlahBayar: true,
					},
				}),

				db.tagihanLain.aggregate({
					where: {
						...tagihanLainFilter,
						kategori: KategoriTagihan.BUKU,
						status: {
							in: [StatusPembayaran.BELUM_LUNAS, StatusPembayaran.PENDING],
						},
					},
					_sum: {
						jumlah: true,
					},
				}),

				db.tagihanLain.aggregate({
					where: {
						...tagihanLainFilter,
						kategori: KategoriTagihan.REGISTRASI,
						status: {
							in: [StatusPembayaran.BELUM_LUNAS, StatusPembayaran.PENDING],
						},
					},
					_sum: {
						jumlah: true,
					},
				}),

				// D. Attendance Rate Hari Ini
				(async () => {
					const startOfDay = dayjs().startOf("day").toDate();
					const endOfDay = dayjs().endOf("day").toDate();

					// Cari semua sesi hari ini
					const sesiHariIni = await db.sesiPertemuanKelas.findMany({
						where: {
							tanggalWaktu: {
								gte: startOfDay,
								lte: endOfDay,
							},
							kelas: filterCabangId ? { cabangId: filterCabangId } : undefined,
						},
						select: {
							id: true,
							absensiMurids: {
								select: {
									status: true,
								},
							},
						},
					});

					if (sesiHariIni.length === 0)
						return { present: 0, total: 0, rate: 0 };

					let totalRecord = 0;
					let totalHadir = 0;

					for (const sesi of sesiHariIni) {
						for (const absen of sesi.absensiMurids) {
							totalRecord++;
							if (absen.status === "HADIR") {
								totalHadir++;
							}
						}
					}

					const rate = totalRecord > 0 ? (totalHadir / totalRecord) * 100 : 0;
					return { present: totalHadir, total: totalRecord, rate };
				})(),
			]);

			return {
				totalMuridAktif,
				totalMuridPendaftarBaru,
				totalMuridTrial,
				totalMuridWaiting,
				totalKelasAktif,
				totalKelasWaiting,
				totalKelasTrial,
				pendingPayment: pendingPaymentRaw._sum.jumlahBayar ?? 0,
				pendingPaymentBuku: pendingPaymentBukuRaw._sum.jumlah ?? 0,
				pendingPaymentRegistration:
					pendingPaymentRegistrationRaw._sum.jumlah ?? 0,
				attendanceRate: Math.round(attendanceToday.rate),
			};
		}),

	// 2. Trend Pendaftaran (default 6 bulan terakhir, bisa 1-24 bulan)
	// - pendaftar: murid yang mendaftar (createdAt) pada bulan tersebut
	// - aktif: dari pendaftar bulan itu, berapa yang SAAT INI berstatus AKTIF
	//   (definisi "aktif" sama dengan KPI Murid Aktif)
	// - lulus: dari pendaftar bulan itu, berapa yang SAAT INI berstatus LULUS
	//   Aktif + Lulus dipakai sebagai pembilang konversi terhadap pendaftar.
	getRegistrationTrend: cabangProtectedProcedure
		.input(
			z
				.object({
					cabangId: z.string().optional().nullable(),
					jumlahBulan: z.number().int().min(1).max(24).default(6),
				})
				.optional(),
		)
		.query(async ({ ctx, input }) => {
			const { db, allowedCabangId } = ctx;
			const filterCabangId = allowedCabangId ?? input?.cabangId;
			const jumlahBulan = input?.jumlahBulan ?? 6;
			// Bulan berjalan dihitung sebagai bulan terakhir dari rentang
			const awalRentang = dayjs()
				.subtract(jumlahBulan - 1, "month")
				.startOf("month")
				.toDate();

			const registrations = await db.murid.findMany({
				where: {
					createdAt: { gte: awalRentang },
					cabangId: filterCabangId ?? undefined,
				},
				select: { createdAt: true, statusMurid: true },
				orderBy: { createdAt: "asc" },
			});

			// Grouping per bulan
			const grouped = new Map<
				string,
				{ pendaftar: number; aktif: number; lulus: number }
			>();

			// Init semua bulan dalam rentang dengan 0 agar grafik rata
			for (let i = jumlahBulan - 1; i >= 0; i--) {
				const key = dayjs().subtract(i, "month").format("MMM YYYY");
				grouped.set(key, { pendaftar: 0, aktif: 0, lulus: 0 });
			}

			for (const r of registrations) {
				const bucket = grouped.get(dayjs(r.createdAt).format("MMM YYYY"));
				if (!bucket) continue;
				bucket.pendaftar += 1;
				if (r.statusMurid === StatusMurid.AKTIF) bucket.aktif += 1;
				if (r.statusMurid === StatusMurid.LULUS) bucket.lulus += 1;
			}

			return Array.from(grouped.entries()).map(([name, v]) => ({
				name,
				pendaftar: v.pendaftar,
				aktif: v.aktif,
				lulus: v.lulus,
			}));
		}),

	// 3. Trend Pendapatan (6 Bulan Terakhir)
	getRevenueTrend: cabangProtectedProcedure
		.input(z.object({ cabangId: z.string().optional().nullable() }).optional())
		.query(async ({ ctx, input }) => {
			const { db, allowedCabangId } = ctx;
			const filterCabangId = allowedCabangId ?? input?.cabangId;
			const sixMonthsAgo = dayjs()
				.subtract(6, "month")
				.startOf("month")
				.toDate();

			const payments = await db.pembayaran.findMany({
				where: {
					tanggalBayar: { gte: sixMonthsAgo },
					statusBayar: StatusPembayaran.LUNAS,
					pendaftaranKelas: filterCabangId
						? { Kelas: { cabangId: filterCabangId } }
						: undefined,
				},
				select: {
					tanggalBayar: true,
					jumlahBayar: true,
				},
				orderBy: { tanggalBayar: "asc" },
			});

			const otherBills = await db.tagihanLain.findMany({
				where: {
					tanggalBayar: { gte: sixMonthsAgo },
					status: StatusPembayaran.LUNAS,
					murid: filterCabangId ? { cabangId: filterCabangId } : undefined,
				},
				select: {
					tanggalBayar: true,
					jumlah: true,
					kategori: true,
				},
				orderBy: { tanggalBayar: "asc" },
			});

			const grouped = new Map<
				string,
				{ total: number; spp: number; buku: number; registration: number }
			>();

			for (let i = 5; i >= 0; i--) {
				const key = dayjs().subtract(i, "month").format("MMM YYYY");
				grouped.set(key, { total: 0, spp: 0, buku: 0, registration: 0 });
			}

			// Aggregate SPP
			for (const p of payments) {
				if (!p.tanggalBayar) continue;
				const key = dayjs(p.tanggalBayar).format("MMM YYYY");
				if (grouped.has(key)) {
					const curr = grouped.get(key);
					if (!curr) continue;
					curr.total += p.jumlahBayar;
					curr.spp += p.jumlahBayar;
					grouped.set(key, curr);
				}
			}

			// Aggregate Other Bills (Buku & Registrasi)
			for (const bill of otherBills) {
				if (!bill.tanggalBayar) continue;
				const key = dayjs(bill.tanggalBayar).format("MMM YYYY");
				if (grouped.has(key)) {
					const curr = grouped.get(key);
					if (!curr) continue;
					curr.total += bill.jumlah;
					if (bill.kategori === KategoriTagihan.BUKU) {
						curr.buku += bill.jumlah;
					} else if (bill.kategori === KategoriTagihan.REGISTRASI) {
						curr.registration += bill.jumlah;
					}
					grouped.set(key, curr);
				}
			}

			return Array.from(grouped.entries()).map(([name, value]) => ({
				name,
				...value,
			}));
		}),

	// 3b. Estimasi Pendapatan Bulan Berjalan, dihitung dari JUMLAH SISWA AKTIF
	// (Reguler & Privat) dikali HARGA KELAS (per pertemuan) dikali JUMLAH
	// PERTEMUAN PER BLOK TAGIHAN (8x pertemuan) — bukan dari cicilan yang
	// sudah diinput admin di tabel Pembayaran.
	//
	// hargaKelas di database itu HARGA PER SESI/PERTEMUAN, sedangkan siswa
	// ditagih per blok 8x pertemuan sekali (lihat JUMLAH_PERTEMUAN_PER_BLOK
	// di constants/pembayaran.ts, dipakai juga di pendaftaran.service.ts &
	// kelas.service.ts saat generate tagihan). Jadi estimasi per siswa =
	// hargaKelas x 8, bukan hargaKelas doang.
	//
	// Kenapa headcount x harga, bukan dari jadwal tagihan riil: karena
	// tagihan yang jatuh tempo akhir bulan sering baru lunas di awal bulan
	// berikutnya (uangnya cuma geser tanggal), jadi kalau dasarnya jadwal
	// tagihan, angkanya bisa naik-turun semu dan juga tidak akan muncul kalau
	// admin belum sempat generate cicilan untuk bulan depan. Dengan basis
	// jumlah siswa aktif x harga per blok, angkanya stabil & tidak bergantung
	// pada apakah cicilan bulan depan sudah diinput atau belum — murni
	// "kalau siswa yang aktif sekarang tetap bayar 1 blok (8x pertemuan),
	// segini estimasinya".
	//
	// Ini BEDA dengan "Pending Payment" di KPI Card (yang menjumlahkan
	// tagihan riil yang TELAT/belum lunas, bukan estimasi kapasitas siswa).
	getPrediksiPendapatanBulanan: cabangProtectedProcedure
		.input(z.object({ cabangId: z.string().optional().nullable() }).optional())
		.query(async ({ ctx, input }) => {
			const { db, allowedCabangId } = ctx;
			const filterCabangId = allowedCabangId ?? input?.cabangId;

			const bulanTarget = dayjs(); // bulan berjalan

			// Ambil semua kelas yang masih berjalan (RUNNING) beserta pendaftaran
			// yang statusnya AKTIF di kelas tsb, DAN murid-nya sendiri juga masih
			// berstatus AKTIF (jaga-jaga kalau ada data PendaftaranKelas yang
			// belum sempat ditutup padahal muridnya sudah di-nonaktifkan).
			const kelasAktif = await db.kelas.findMany({
				where: {
					statusKelas: StatusKelas.RUNNING,
					cabangId: filterCabangId ?? undefined,
				},
				select: {
					hargaKelas: true,
					jenisKelasRel: { select: { tipe: true } },
					pendaftaranKelases: {
						where: {
							status: StatusPendaftaran.AKTIF,
							murid: { statusMurid: StatusMurid.AKTIF },
						},
						select: { id: true, muridId: true },
					},
				},
			});

			type Kelompok = { nominal: number; jumlahSiswa: number };
			const buatKelompokKosong = (): Kelompok => ({
				nominal: 0,
				jumlahSiswa: 0,
			});

			const reguler = buatKelompokKosong();
			const privat = buatKelompokKosong();
			const lainnya = buatKelompokKosong();

			for (const kelas of kelasAktif) {
				const jumlahSiswaAktif = kelas.pendaftaranKelases.length;
				if (jumlahSiswaAktif === 0) continue;

				const hargaPerBlok = kelas.hargaKelas * JUMLAH_PERTEMUAN_PER_BLOK;
				const nominal = jumlahSiswaAktif * hargaPerBlok;
				const tipe = kelas.jenisKelasRel?.tipe;
				const kelompok =
					tipe === "REGULAR" ? reguler : tipe === "PRIVATE" ? privat : lainnya;

				kelompok.nominal += nominal;
				// jumlahSiswa dihitung PER PENDAFTARAN/ENROLLMENT (bukan murid unik).
				// Kalau 1 murid aktif di 2 kelas berbeda (mis. 2 kelas Privat, atau
				// 1 Reguler + 1 Privat), dia dihitung 2 siswa — sesuai jumlah kelas
				// yang benar-benar dia ikuti & ditagih, bukan sekadar headcount orang.
				kelompok.jumlahSiswa += jumlahSiswaAktif;
			}

			return {
				bulan: bulanTarget.format("MMMM YYYY"),
				total: reguler.nominal + privat.nominal + lainnya.nominal,
				reguler,
				privat,
				lainnya,
			};
		}),

	// 3c. Akurasi Prediksi Bulan-Bulan Lalu: membandingkan total tagihan yang
	// terjadwal jatuh tempo di bulan tsb (basis "prediksi" saat itu) dengan
	// berapa yang benar-benar sudah lunas dari tagihan tsb (realisasi).
	// Hanya untuk bulan yang SUDAH LEWAT (bulan berjalan belum dihitung
	// karena belum selesai periodenya).
	getAkurasiPrediksi: cabangProtectedProcedure
		.input(
			z
				.object({
					cabangId: z.string().optional().nullable(),
					// Total slot bulan yang ditampilkan (termasuk bulan berjalan &
					// bulan depan di 2 slot paling akhir). Window-nya digeser, bukan
					// ditambah — jadi kalau bulan depan Oktober, slot paling lama
					// otomatis "didrop" supaya totalnya tetap sejumlah ini.
					jumlahBulan: z.number().min(3).max(24).default(12),
				})
				.optional(),
		)
		.query(async ({ ctx, input }) => {
			const { db, allowedCabangId } = ctx;
			const filterCabangId = allowedCabangId ?? input?.cabangId;
			const jumlahBulan = input?.jumlahBulan ?? 12;

			// 2 slot paling akhir selalu bulan berjalan (offset 0) & bulan depan
			// (offset -1). Sisanya (jumlahBulan - 2) slot ke belakang.
			const offsetTertua = jumlahBulan - 2;

			const rangeStart = dayjs()
				.subtract(offsetTertua, "month")
				.startOf("month")
				.toDate();
			const rangeEnd = dayjs().add(1, "month").endOf("month").toDate(); // s.d. akhir bulan depan

			const tagihanLalu = await db.pembayaran.findMany({
				where: {
					tanggalJatuhTempo: { gte: rangeStart, lte: rangeEnd },
					pendaftaranKelas: filterCabangId
						? { Kelas: { cabangId: filterCabangId } }
						: undefined,
				},
				select: {
					jumlahBayar: true,
					tanggalJatuhTempo: true,
					statusBayar: true,
				},
			});

			type BulanAgg = {
				totalTagihan: number;
				totalTerbayar: number;
				isBulanBerjalanAtauDepan: boolean;
			};
			const grouped = new Map<string, BulanAgg>();
			// i turun dari offsetTertua (paling lama) sampai -1 (bulan depan),
			// total (offsetTertua - (-1) + 1) = jumlahBulan slot.
			for (let i = offsetTertua; i >= -1; i--) {
				const key = dayjs().subtract(i, "month").format("MMM YYYY");
				grouped.set(key, {
					totalTagihan: 0,
					totalTerbayar: 0,
					isBulanBerjalanAtauDepan: i <= 0,
				});
			}

			for (const t of tagihanLalu) {
				const key = dayjs(t.tanggalJatuhTempo).format("MMM YYYY");
				const agg = grouped.get(key);
				if (!agg) continue;

				agg.totalTagihan += t.jumlahBayar;
				if (t.statusBayar === StatusPembayaran.LUNAS) {
					agg.totalTerbayar += t.jumlahBayar;
				}
			}

			return Array.from(grouped.entries()).map(([bulan, agg]) => ({
				bulan,
				totalTagihan: agg.totalTagihan,
				totalTerbayar: agg.totalTerbayar,
				// Untuk bulan berjalan/depan, akurasi belum final (periode belum
				// selesai), jadi ditandai terpisah agar UI bisa membedakan.
				isBulanBerjalanAtauDepan: agg.isBulanBerjalanAtauDepan,
				akurasiPersen:
					agg.totalTagihan > 0
						? Math.round((agg.totalTerbayar / agg.totalTagihan) * 1000) / 10
						: null,
			}));
		}),

	// 3d. Akurasi Registrasi (mirip Akurasi Prediksi SPP, tapi untuk tagihan
	// REGISTRASI di tabel TagihanLain). Bedanya: TagihanLain tidak punya kolom
	// jatuh tempo, jadi basisnya pakai createdAt (kapan tagihan registrasi
	// dibuat) dibanding dengan berapa yang statusnya sudah LUNAS.
	getAkurasiRegistrasi: cabangProtectedProcedure
		.input(
			z
				.object({
					cabangId: z.string().optional().nullable(),
					jumlahBulan: z.number().min(3).max(24).default(12),
				})
				.optional(),
		)
		.query(async ({ ctx, input }) =>
			hitungAkurasiTagihanLain(ctx, input, KategoriTagihan.REGISTRASI),
		),

	// 3e. Akurasi Buku: sama seperti Registrasi, untuk tagihan kategori BUKU.
	getAkurasiBuku: cabangProtectedProcedure
		.input(
			z
				.object({
					cabangId: z.string().optional().nullable(),
					jumlahBulan: z.number().min(3).max(24).default(12),
				})
				.optional(),
		)
		.query(async ({ ctx, input }) =>
			hitungAkurasiTagihanLain(ctx, input, KategoriTagihan.BUKU),
		),

	// 4. Jadwal Hari Ini
	getTodaySchedule: cabangProtectedProcedure
		.input(z.object({ cabangId: z.string().optional().nullable() }).optional())
		.query(async ({ ctx, input }) => {
			const { db, allowedCabangId } = ctx;
			const filterCabangId = allowedCabangId ?? input?.cabangId;

			// Mapping hari JS (0=Minggu, 1=Senin, dst) ke Enum Prisma
			const hariIni = dayjs().day();
			const HARI_ENUM = [
				"MINGGU",
				"SENIN",
				"SELASA",
				"RABU",
				"KAMIS",
				"JUMAT",
				"SABTU",
			] as const;
			const hariPrisma = HARI_ENUM[hariIni];

			if (!hariPrisma) return [];

			const jadwalHariIniList = await db.jadwalKelas.findMany({
				where: {
					hari: hariPrisma,
					// Filter cabang via Kelas karena JadwalKelas tidak punya cabangId langsung (opsional, tapi safer via relation)
					kelas: filterCabangId ? { cabangId: filterCabangId } : undefined,
				},
				include: {
					kelas: {
						select: {
							kodeKelas: true,
							jenisKelasRel: { select: { nama: true } },
							statusKelas: true,
							// Jumlah sesi yang sudah ada (untuk menentukan pertemuan ke-berapa & event test)
							_count: { select: { sesiPertemuanKelases: true } },
							// Ambil guru yang sedang aktif mengajar kelas ini
							historyGuruKelases: {
								where: {
									statusGuru: "ACTIVE",
								},
								// take: 1, // Ambil semua guru aktif
								include: {
									guru: {
										select: {
											name: true,
										},
									},
								},
							},
						},
					},
					ruang: {
						select: {
							namaRuang: true,
						},
					},
					jamSlotTetap: {
						select: {
							jamMulai: true,
							jamSelesai: true,
						},
					},
					jamSlotCustom: {
						select: {
							jamMulai: true,
							jamSelesai: true,
						},
					},
					sesiPertemuanKelases: {
						where: {
							tanggalWaktu: {
								gte: dayjs().startOf("day").toDate(),
								lte: dayjs().endOf("day").toDate(),
							},
						},
						select: {
							id: true,
							isSelesaiAbsen: true,
						},
					},
				},
				// Order by jam mulai (sedikit tricky karena ada 2 source, kita bisa sort di JS atau terima order database apa adanya lalu sort di client/server)
				// Untuk simpelnya kita tidak sorting di level DB dulu karena conditional column sorting
			});

			// Sertakan status blokir absensi hari ini (jika ada) per jadwal
			const blokirMap = await getBlokirHariIni(db);
			return jadwalHariIniList.map((j) => ({
				...j,
				blokirAbsensi: blokirMap.get(j.id) ?? null,
			}));
		}),

	// 4b. Admin memblokir absensi guru untuk jadwal ini, khusus hari ini
	blokirAbsensiGuru: cabangProtectedProcedure
		.input(
			z.object({
				cabangId: z.string().optional().nullable(),
				jadwalKelasId: z.string().min(1),
				catatan: z
					.string()
					.trim()
					.min(3, "Catatan minimal 3 karakter")
					.max(300, "Catatan maksimal 300 karakter"),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const { db, session, allowedCabangId } = ctx;
			if (session.user.role === UserRole.GURU) {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "Hanya admin yang dapat memblokir absensi guru.",
				});
			}
			await pastikanJadwalHariIni(db, input.jadwalKelasId, allowedCabangId);
			await setBlokirJadwal(db, {
				jadwalKelasId: input.jadwalKelasId,
				catatan: input.catatan,
				olehId: session.user.id,
				olehNama: session.user.name ?? "Admin",
			});
			return { success: true };
		}),

	// 4c. Buka kembali blokir absensi untuk jadwal ini (hari ini)
	bukaBlokirAbsensiGuru: cabangProtectedProcedure
		.input(
			z.object({
				cabangId: z.string().optional().nullable(),
				jadwalKelasId: z.string().min(1),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const { db, session, allowedCabangId } = ctx;
			if (session.user.role === UserRole.GURU) {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "Hanya admin yang dapat membuka blokir absensi guru.",
				});
			}
			await pastikanJadwalHariIni(db, input.jadwalKelasId, allowedCabangId);
			await hapusBlokirJadwal(db, input.jadwalKelasId);
			return { success: true };
		}),

	// 5. Distribusi Sumber Info (Pie Chart)
	getSumberInfoDistribution: cabangProtectedProcedure
		.input(z.object({ cabangId: z.string().optional().nullable() }).optional())
		.query(async ({ ctx, input }) => {
			const { db, allowedCabangId } = ctx;
			const filterCabangId = allowedCabangId ?? input?.cabangId;

			const result = await db.murid.groupBy({
				by: ["sumberInfo"],
				where: {
					cabangId: filterCabangId ?? undefined,
				},
				_count: {
					sumberInfo: true,
				},
			});

			// Grouping into specific categories
			const categories = {
				Instagram: 0,
				WhatsApp: 0,
				Teman: 0,
				Other: 0,
			};

			for (const item of result) {
				if (item.sumberInfo === "Instagram") {
					categories.Instagram += item._count.sumberInfo;
				} else if (item.sumberInfo === "WhatsApp") {
					categories.WhatsApp += item._count.sumberInfo;
				} else if (item.sumberInfo === "Teman") {
					categories.Teman += item._count.sumberInfo;
				} else {
					categories.Other += item._count.sumberInfo;
				}
			}

			// Transform to array format
			const finalResult = Object.entries(categories)
				.map(([key, value]) => ({
					sumberInfo: key,
					count: value,
				}))
				.filter((item) => item.count > 0); // Only return categories with data

			return finalResult;
		}),

	// Rekap Pembayaran per Metode (Cash / Transfer / QRIS) + Diskon.
	// - "total" = nominal tagihan PENUH (jumlahBayar / jumlah). Diskon TIDAK
	//   mengurangi total; diskon hanya dicatat & dijumlahkan terpisah.
	// - Hanya tagihan berstatus LUNAS dengan tanggalBayar di dalam bulan terpilih
	//   (batas bulan dihitung dalam WITA). SPP + Buku + Registrasi digabung.
	// - Pelunasan lama yang belum punya metode masuk ke "BELUM_DICATAT".
	getRekapPembayaran: cabangProtectedProcedure
		.input(
			z
				.object({
					cabangId: z.string().optional().nullable(),
					// Format "YYYY-MM". Kosong = bulan berjalan (WITA).
					bulan: z
						.string()
						.regex(/^\d{4}-(0[1-9]|1[0-2])$/)
						.optional(),
				})
				.optional(),
		)
		.query(async ({ ctx, input }) => {
			const { db, allowedCabangId } = ctx;
			const filterCabangId = allowedCabangId ?? input?.cabangId;

			const bulan =
				input?.bulan ?? dayjs().tz(TIMEZONE_BISNIS).format("YYYY-MM");
			const awal = dayjs.tz(`${bulan}-01`, TIMEZONE_BISNIS).startOf("month");
			const rentang = {
				gte: awal.toDate(),
				lte: awal.endOf("month").toDate(),
			};

			const [sppGroups, lainGroups] = await Promise.all([
				db.pembayaran.groupBy({
					by: ["metodeBayar"],
					where: {
						statusBayar: StatusPembayaran.LUNAS,
						tanggalBayar: rentang,
						pendaftaranKelas: filterCabangId
							? { Kelas: { cabangId: filterCabangId } }
							: undefined,
					},
					_sum: { jumlahBayar: true, diskon: true },
					_count: { _all: true },
				}),
				db.tagihanLain.groupBy({
					by: ["metodeBayar", "kategori"],
					where: {
						status: StatusPembayaran.LUNAS,
						tanggalBayar: rentang,
						murid: filterCabangId ? { cabangId: filterCabangId } : undefined,
					},
					_sum: { jumlah: true, diskon: true },
					_count: { _all: true },
				}),
			]);

			type Kunci = MetodeBayar | "BELUM_DICATAT";
			const kosong = () => ({ total: 0, diskon: 0, jumlahTransaksi: 0 });
			const perMetode: Record<Kunci, ReturnType<typeof kosong>> = {
				CASH: kosong(),
				TRANSFER: kosong(),
				QRIS: kosong(),
				BELUM_DICATAT: kosong(),
			};
			const diskonPerJenis = { spp: 0, buku: 0, registrasi: 0, lainnya: 0 };

			for (const g of sppGroups) {
				const bucket = perMetode[g.metodeBayar ?? "BELUM_DICATAT"];
				const diskon = g._sum.diskon ?? 0;
				bucket.total += g._sum.jumlahBayar ?? 0;
				bucket.diskon += diskon;
				bucket.jumlahTransaksi += g._count._all;
				diskonPerJenis.spp += diskon;
			}

			for (const g of lainGroups) {
				const bucket = perMetode[g.metodeBayar ?? "BELUM_DICATAT"];
				const diskon = g._sum.diskon ?? 0;
				bucket.total += g._sum.jumlah ?? 0;
				bucket.diskon += diskon;
				bucket.jumlahTransaksi += g._count._all;
				if (g.kategori === KategoriTagihan.BUKU) {
					diskonPerJenis.buku += diskon;
				} else if (g.kategori === KategoriTagihan.REGISTRASI) {
					diskonPerJenis.registrasi += diskon;
				} else {
					diskonPerJenis.lainnya += diskon;
				}
			}

			const semua = Object.values(perMetode);
			return {
				bulan,
				perMetode,
				diskonPerJenis,
				totalSemuaMetode: semua.reduce((a, b) => a + b.total, 0),
				totalDiskon: semua.reduce((a, b) => a + b.diskon, 0),
				totalTransaksi: semua.reduce((a, b) => a + b.jumlahTransaksi, 0),
			};
		}),

	// KELAS DENGAN TAGIHAN SPP JATUH TEMPO H-14 (dikelompokkan per kelas)
	getKelasJatuhTempoH14: cabangProtectedProcedure
		.input(z.object({ cabangId: z.string().optional().nullable() }).optional())
		.query(async ({ ctx, input }) => {
			const { db, allowedCabangId } = ctx;
			const filterCabangId = allowedCabangId ?? input?.cabangId ?? undefined;

			const batasTempo = dayjs().add(14, "day").endOf("day").toDate();

			// 1. Cari trigger: tagihan SPP yang jatuh tempo dalam 14 hari ke depan.
			// Catatan: Buku & Registrasi (TagihanLain) tidak punya kolom tanggal
			// jatuh tempo di database, jadi trigger H-14 berbasis tagihan SPP saja.
			const tagihanSppTrigger = await db.pembayaran.findMany({
				where: {
					statusBayar: {
						in: [StatusPembayaran.BELUM_LUNAS, StatusPembayaran.PENDING],
					},
					tanggalJatuhTempo: { lte: batasTempo },
					pendaftaranKelas: filterCabangId
						? { Kelas: { cabangId: filterCabangId } }
						: undefined,
				},
				orderBy: { tanggalJatuhTempo: "asc" },
				include: {
					pendaftaranKelas: {
						include: {
							murid: { select: { id: true, namaLengkap: true, noWA: true } },
							Kelas: {
								select: {
									id: true,
									kodeKelas: true,
									level: true,
									jenisKelasRel: { select: { nama: true } },
									cabang: {
										select: {
											noRekening: true,
											bank: true,
											atasNama: true,
										},
									},
								},
							},
						},
					},
				},
			});

			if (tagihanSppTrigger.length === 0) return [];

			// Kumpulkan pasangan unik (kelasId, muridId) yang ter-trigger, plus
			// tagihan SPP pemicunya (bisa lebih dari satu per siswa).
			type TriggerItem = {
				label: string;
				jumlah: number;
				tanggalJatuhTempo: Date;
			};
			const triggerMap = new Map<
				string, // `${kelasId}::${muridId}`
				{
					kelasId: string;
					kodeKelas: string;
					namaKelas: string;
					cabang: {
						noRekening: string | null;
						bank: string | null;
						atasNama: string | null;
					} | null;
					muridId: string;
					namaLengkap: string;
					noWA: string;
					triggers: TriggerItem[];
				}
			>();

			for (const t of tagihanSppTrigger) {
				const kelas = t.pendaftaranKelas.Kelas;
				const murid = t.pendaftaranKelas.murid;
				const key = `${kelas.id}::${murid.id}`;
				const existing = triggerMap.get(key);
				const triggerItem: TriggerItem = {
					label: `SPP Ke-${t.pembayaranKe}`,
					jumlah: t.jumlahBayar,
					tanggalJatuhTempo: t.tanggalJatuhTempo,
				};
				if (existing) {
					existing.triggers.push(triggerItem);
				} else {
					triggerMap.set(key, {
						kelasId: kelas.id,
						kodeKelas: kelas.kodeKelas,
						namaKelas: `${kelas.jenisKelasRel?.nama ?? "Kelas"} Level ${kelas.level}`,
						cabang: kelas.cabang,
						muridId: murid.id,
						namaLengkap: murid.namaLengkap,
						noWA: murid.noWA,
						triggers: [triggerItem],
					});
				}
			}

			const kelasIds = [
				...new Set([...triggerMap.values()].map((t) => t.kelasId)),
			];
			const muridIds = [
				...new Set([...triggerMap.values()].map((t) => t.muridId)),
			];

			// 2. Ambil SEMUA tagihan belum lunas (SPP + Buku + Registrasi) milik
			// siswa-siswa yang ter-trigger, supaya pesan pengingat mengikuti tenggat
			// SPP tapi tetap merangkum semua tagihan siswa tsb di kelas itu.
			const [semuaSpp, semuaTagihanLain] = await Promise.all([
				db.pembayaran.findMany({
					where: {
						statusBayar: {
							in: [StatusPembayaran.BELUM_LUNAS, StatusPembayaran.PENDING],
						},
						pendaftaranKelas: {
							kelasId: { in: kelasIds },
							muridId: { in: muridIds },
						},
					},
					select: {
						id: true,
						jumlahBayar: true,
						jumlahPertemuan: true,
						pembayaranKe: true,
						sudahDiingatkan: true,
						pendaftaranKelas: { select: { kelasId: true, muridId: true } },
					},
				}),
				db.tagihanLain.findMany({
					where: {
						status: {
							in: [StatusPembayaran.BELUM_LUNAS, StatusPembayaran.PENDING],
						},
						kelasId: { in: kelasIds },
						muridId: { in: muridIds },
					},
					select: {
						id: true,
						judul: true,
						jumlah: true,
						kelasId: true,
						muridId: true,
						kategori: true,
						sudahDiingatkan: true,
					},
				}),
			]);

			type SemuaTagihanItem = {
				id: string;
				jenis: "SPP" | "BUKU" | "REGISTRASI";
				label: string;
				jumlah: number;
				/** Saran jumlah pertemuan (hanya SPP). */
				jumlahPertemuan?: number | null;
				sudahDiingatkan: boolean;
			};
			const semuaTagihanMap = new Map<string, SemuaTagihanItem[]>(); // key: kelasId::muridId

			for (const p of semuaSpp) {
				const key = `${p.pendaftaranKelas.kelasId}::${p.pendaftaranKelas.muridId}`;
				const list = semuaTagihanMap.get(key) ?? [];
				list.push({
					id: p.id,
					jenis: "SPP",
					label: `SPP Ke-${p.pembayaranKe}`,
					jumlah: p.jumlahBayar,
					jumlahPertemuan: p.jumlahPertemuan,
					sudahDiingatkan: p.sudahDiingatkan,
				});
				semuaTagihanMap.set(key, list);
			}
			for (const t of semuaTagihanLain) {
				if (!t.kelasId) continue;
				const key = `${t.kelasId}::${t.muridId}`;
				const list = semuaTagihanMap.get(key) ?? [];
				list.push({
					id: t.id,
					jenis: t.kategori === "BUKU" ? "BUKU" : "REGISTRASI",
					label: t.judul,
					jumlah: t.jumlah,
					sudahDiingatkan: t.sudahDiingatkan,
				});
				semuaTagihanMap.set(key, list);
			}

			// 3. Susun hasil: per kelas -> per siswa (satu baris per siswa, dengan
			// rincian tagihan pemicu + total semua tagihan belum lunas).
			const kelasMap = new Map<
				string,
				{
					kelasId: string;
					kodeKelas: string;
					namaKelas: string;
					cabang: {
						noRekening: string | null;
						bank: string | null;
						atasNama: string | null;
					} | null;
					siswa: {
						muridId: string;
						namaLengkap: string;
						noWA: string;
						triggers: TriggerItem[];
						tenggatTerdekat: Date;
						semuaTagihan: SemuaTagihanItem[];
						totalBelumLunas: number;
					}[];
				}
			>();

			for (const [key, trig] of triggerMap.entries()) {
				const semuaTagihan = semuaTagihanMap.get(key) ?? [];
				const totalBelumLunas = semuaTagihan.reduce(
					(sum, item) => sum + item.jumlah,
					0,
				);
				const tenggatTerdekat = trig.triggers
					.map((t) => t.tanggalJatuhTempo)
					.sort((a, b) => a.getTime() - b.getTime())[0] as Date;

				const existing = kelasMap.get(trig.kelasId);
				const siswaItem = {
					muridId: trig.muridId,
					namaLengkap: trig.namaLengkap,
					noWA: trig.noWA,
					triggers: trig.triggers,
					tenggatTerdekat,
					semuaTagihan,
					totalBelumLunas,
				};
				if (existing) {
					existing.siswa.push(siswaItem);
				} else {
					kelasMap.set(trig.kelasId, {
						kelasId: trig.kelasId,
						kodeKelas: trig.kodeKelas,
						namaKelas: trig.namaKelas,
						cabang: trig.cabang,
						siswa: [siswaItem],
					});
				}
			}

			for (const kelas of kelasMap.values()) {
				kelas.siswa.sort(
					(a, b) => a.tenggatTerdekat.getTime() - b.tenggatTerdekat.getTime(),
				);
			}

			// Urutkan kelas berdasarkan tenggat TERDEKAT (paling mendesak di atas,
			// paling lama/jauh di bawah) — bukan abjad kode kelas.
			return Array.from(kelasMap.values()).sort((a, b) => {
				const tenggatA = a.siswa[0]?.tenggatTerdekat.getTime() ?? Infinity;
				const tenggatB = b.siswa[0]?.tenggatTerdekat.getTime() ?? Infinity;
				return tenggatA - tenggatB;
			});
		}),
});

/**
 * Akurasi tagihan di TagihanLain (Registrasi / Buku) per bulan.
 * Basis bulan = createdAt tagihan; terbayar = status LUNAS.
 * 2 slot terakhir selalu bulan berjalan & bulan depan (belum final).
 */
async function hitungAkurasiTagihanLain(
	ctx: { db: PrismaClient; allowedCabangId: string | undefined },
	input: { cabangId?: string | null; jumlahBulan: number } | undefined,
	kategori: KategoriTagihan,
) {
	const { db, allowedCabangId } = ctx;
	const filterCabangId = allowedCabangId ?? input?.cabangId;
	const jumlahBulan = input?.jumlahBulan ?? 12;

	const offsetTertua = jumlahBulan - 2;

	const rangeStart = dayjs()
		.subtract(offsetTertua, "month")
		.startOf("month")
		.toDate();
	const rangeEnd = dayjs().add(1, "month").endOf("month").toDate();

	const tagihan = await db.tagihanLain.findMany({
		where: {
			kategori,
			createdAt: { gte: rangeStart, lte: rangeEnd },
			murid: filterCabangId ? { cabangId: filterCabangId } : undefined,
		},
		select: {
			jumlah: true,
			createdAt: true,
			status: true,
		},
	});

	type BulanAgg = {
		totalTagihan: number;
		totalTerbayar: number;
		isBulanBerjalanAtauDepan: boolean;
	};
	const grouped = new Map<string, BulanAgg>();
	for (let i = offsetTertua; i >= -1; i--) {
		const key = dayjs().subtract(i, "month").format("MMM YYYY");
		grouped.set(key, {
			totalTagihan: 0,
			totalTerbayar: 0,
			isBulanBerjalanAtauDepan: i <= 0,
		});
	}

	for (const t of tagihan) {
		const key = dayjs(t.createdAt).format("MMM YYYY");
		const agg = grouped.get(key);
		if (!agg) continue;

		agg.totalTagihan += t.jumlah;
		if (t.status === StatusPembayaran.LUNAS) {
			agg.totalTerbayar += t.jumlah;
		}
	}

	return Array.from(grouped.entries()).map(([bulan, agg]) => ({
		bulan,
		totalTagihan: agg.totalTagihan,
		totalTerbayar: agg.totalTerbayar,
		isBulanBerjalanAtauDepan: agg.isBulanBerjalanAtauDepan,
		akurasiPersen:
			agg.totalTagihan > 0
				? Math.round((agg.totalTerbayar / agg.totalTagihan) * 1000) / 10
				: null,
	}));
}

/** Jadwal harus ada, di cabang yang boleh diakses, dan memang jadwal hari ini. */
async function pastikanJadwalHariIni(
	db: PrismaClient,
	jadwalKelasId: string,
	allowedCabangId: string | undefined,
) {
	const HARI_ENUM = [
		"MINGGU",
		"SENIN",
		"SELASA",
		"RABU",
		"KAMIS",
		"JUMAT",
		"SABTU",
	];
	const jadwal = await db.jadwalKelas.findUnique({
		where: { id: jadwalKelasId },
		select: { hari: true, kelas: { select: { cabangId: true } } },
	});
	if (!jadwal) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Jadwal tidak ditemukan.",
		});
	}
	if (allowedCabangId && jadwal.kelas.cabangId !== allowedCabangId) {
		throw new TRPCError({
			code: "FORBIDDEN",
			message: "Jadwal ini bukan milik cabang Anda.",
		});
	}
	if (jadwal.hari !== HARI_ENUM[dayjs().day()]) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: "Blokir hanya dapat diatur untuk jadwal hari ini.",
		});
	}
}
