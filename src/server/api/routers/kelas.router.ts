import {
	Prisma,
	type PrismaClient,
	StatusMurid,
	StatusOrderBuku,
	StatusPembayaran,
	StatusPendaftaran,
	type TipeKelas,
} from "@prisma/client";

import { TRPCError } from "@trpc/server";
import z from "zod";
import { JUMLAH_PERTEMUAN_PER_BLOK } from "@/constants/pembayaran";
import { syncStatusMuridBanyak } from "@/lib/sync-status-murid";
import { UserRole } from "@/server/auth/type";
import {
	riwayatKohort,
	terapkanKartuTerkini,
} from "@/server/services/kartu-kelas.service";
import { serverKelasSchema, upLevelKelasSchema } from "@/types/kelas.type";
import dayjs from "@/utils/dateUtils";
import { cabangProtectedProcedure, createTRPCRouter } from "../trpc";

export const kelasRouter = createTRPCRouter({
	getKelasAktif: cabangProtectedProcedure
		.input(z.object({ cabangId: z.string().optional() }).optional())
		.query(async ({ ctx, input }) => {
			const { db, allowedCabangId } = ctx;

			const filterCabangId = allowedCabangId ?? input?.cabangId;

			const whereClause: Prisma.KelasWhereInput = {
				statusKelas: { not: "COMPLETED" },
			};
			if (filterCabangId) {
				whereClause.cabangId = filterCabangId;
			}

			const kelas = await db.kelas.findMany({
				where: whereClause,
				orderBy: { createdAt: "desc" },

				select: {
					id: true,
					jenisKelasId: true,
					// jenisKelas: true, // Legacy mapped
					jenisKelasRel: { select: { nama: true, tipe: true } },
					level: true,
					grup: true,
					kodeKelas: true,
					bulanTahunAjar: true,
					deskripsi: true,
					hargaKelas: true,
					statusKelas: true,
					cohortId: true,
					cabangId: true,
					historyGuruKelases: {
						where: {
							selesaiPada: null,
						},
						select: {
							id: true,
							kelasId: true,
							guruId: true,
							statusGuru: true,
							mulaiPada: true,
							selesaiPada: true,
							guru: {
								select: {
									name: true,
								},
							},
						},
					},
				},
			});
			const rankMap = await getJenisKelasRankMap(db);
			return sortKelasWithRank(kelas, rankMap);
		}),

	getKelasAndCount: cabangProtectedProcedure
		.input(
			z
				.object({
					cabangId: z.string().optional(),
					tipeKelas: z.string().optional(),
					jenisKelas: z.string().optional(),
					levelKelas: z.number().optional(),
					guruId: z.string().optional(),
				})
				.optional(),
		)
		.query(async ({ ctx, input }) => {
			return getKelasByStatus(ctx, input, "RUNNING");
		}),

	getKelasWaitingAndCount: cabangProtectedProcedure
		.input(
			z
				.object({
					cabangId: z.string().optional(),
					tipeKelas: z.string().optional(),
					jenisKelas: z.string().optional(),
					levelKelas: z.number().optional(),
					guruId: z.string().optional(),
				})
				.optional(),
		)
		.query(async ({ ctx, input }) => {
			return getKelasByStatus(ctx, input, "WAITING");
		}),

	getKelasTrialAndCount: cabangProtectedProcedure
		.input(
			z
				.object({
					cabangId: z.string().optional(),
					tipeKelas: z.string().optional(),
					jenisKelas: z.string().optional(),
					levelKelas: z.number().optional(),
					guruId: z.string().optional(),
				})
				.optional(),
		)
		.query(async ({ ctx, input }) => {
			return getKelasByStatus(ctx, input, "TRIAL");
		}),

	getKelasLevelUp: cabangProtectedProcedure
		.input(
			z
				.object({
					cabangId: z.string().optional(),
					tipeKelas: z.string().optional(),
					jenisKelas: z.string().optional(),
					levelKelas: z.number().optional(),
					guruId: z.string().optional(),
				})
				.optional(),
		)
		.query(async ({ ctx, input }) => {
			return getKelasByStatus(ctx, input, "LEVEL_UP");
		}),

	getKelasCompleted: cabangProtectedProcedure
		.input(
			z
				.object({
					cabangId: z.string().optional(),
					tipeKelas: z.string().optional(),
					jenisKelas: z.string().optional(),
					levelKelas: z.number().optional(),
					guruId: z.string().optional(),
				})
				.optional(),
		)
		.query(async ({ ctx, input }) => {
			return getKelasByStatus(ctx, input, "COMPLETED");
		}),

	getKelasById: cabangProtectedProcedure
		.input(z.object({ id: z.string() }))
		.query(async ({ ctx, input }) => {
			const { db, allowedCabangId } = ctx;

			const kelas = await db.kelas.findUnique({
				where: { id: input.id },
				include: {
					jenisKelasRel: true,
					jadwalKelas: {
						include: {
							jamSlotTetap: true,
							jamSlotCustom: true,
							ruang: true,
						},
					},
				},
			});

			if (!kelas) return null;

			if (allowedCabangId && kelas.cabangId !== allowedCabangId) {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "Anda tidak memiliki akses ke data kelas dari cabang ini.",
				});
			}
			return kelas;
		}),

	getKelasHistory: cabangProtectedProcedure
		.input(z.object({ cohortId: z.string() }))
		.query(async ({ ctx, input }) => {
			const { db, allowedCabangId } = ctx;

			const sampleKelas = await db.kelas.findFirst({
				where: { cohortId: input.cohortId },
				select: { cabangId: true },
			});

			if (!sampleKelas) {
				return [];
			}

			if (allowedCabangId && sampleKelas.cabangId !== allowedCabangId) {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "Anda tidak berhak melihat riwayat kelas dari cabang lain.",
				});
			}

			// Seluruh level dalam cohort ini, urut kronologis (bukan menurut nomor level,
			// karena nomor level kembali ke 1 saat pindah ke program berikutnya).
			const history = await riwayatKohort(ctx.db, input.cohortId);
			return history.map((h) => ({
				id: h.id,
				kodeKelas: h.kodeKelas,
				level: h.level,
				namaJenis: h.namaJenis,
				bulanTahunAjar: h.bulanTahunAjar,
				statusKelas: h.statusKelas,
				jumlahMurid: h.jumlahMurid,
				jumlahSesi: h.jumlahSesi,
				tanggalMulai: h.tanggalMulai,
				tanggalSelesai: h.tanggalSelesai,
			}));
		}),

	/**
	 * Query ini dirancang untuk halaman absensi guru.
	 * Mengambil semua kelas, dan untuk setiap kelas, mengambil daftar sesi pertemuannya.
	 */
	getKelasWithSesiForGuru: cabangProtectedProcedure
		.input(z.object({ cabangId: z.string().optional() }).optional())
		.query(async ({ ctx, input }) => {
			const { db, session, allowedCabangId } = ctx;
			const guruId = session.user.id;
			const isGuru = session.user.role === UserRole.GURU;

			const filterCabangId = allowedCabangId ?? input?.cabangId;

			const whereClause: Prisma.KelasWhereInput = {};

			if (filterCabangId) {
				whereClause.cabangId = filterCabangId;
			}

			// Jika GURU, filter hanya kelas yang diajar
			if (isGuru) {
				whereClause.historyGuruKelases = {
					some: {
						guruId: guruId,
						statusGuru: "ACTIVE",
					},
				};
			}

			const kelasWithSesi = await db.kelas.findMany({
				where: whereClause,
				orderBy: {
					createdAt: "desc",
				},
				select: {
					id: true,
					kodeKelas: true,
					// Ambil info guru yang aktif di kelas ini
					historyGuruKelases: {
						where: {
							statusGuru: "ACTIVE",
						},
						select: {
							id: true,
							peran: true,
							guru: {
								select: {
									name: true,
								},
							},
						},
					},
					// Ambil semua sesi pertemuan yang terkait dengan kelas ini
					sesiPertemuanKelases: {
						orderBy: {
							tanggalWaktu: "desc",
						},
						select: {
							id: true,
							tanggalWaktu: true,
						},
					},
				},
			});

			// Filter kelas yang tidak memiliki sesi pertemuan
			return kelasWithSesi.filter(
				(kelas) => kelas.sesiPertemuanKelases.length > 0,
			);
		}),

	getKelasSiapOrderBuku: cabangProtectedProcedure
		.input(z.object({ cabangId: z.string().optional() }).optional())
		.query(async ({ ctx, input }) => {
			const { db, allowedCabangId } = ctx;
			const filterCabangId = allowedCabangId ?? input?.cabangId;

			const whereClause: Prisma.KelasWhereInput = {
				statusKelas: "RUNNING",
			};

			if (filterCabangId) {
				whereClause.cabangId = filterCabangId;
			}

			// Ambil semua kelas RUNNING
			const kelasRunning = await db.kelas.findMany({
				where: whereClause,
				select: {
					id: true,
					kodeKelas: true,
					level: true,
					cohortId: true,
					jenisKelasId: true,
					statusOrderBuku: true,
					jenisKelasRel: {
						select: {
							nama: true,
							nextLevel: { select: { id: true, nama: true } },
						},
					},
					historyGuruKelases: {
						where: { statusGuru: "ACTIVE" },
						select: {
							guru: { select: { name: true } },
						},
						take: 1,
					},
					// Hitung jumlah sesi pertemuan yang terhubung
					_count: {
						select: { sesiPertemuanKelases: true },
					},
				},
				// Pertemuan paling banyak di atas
				orderBy: [
					{
						sesiPertemuanKelases: {
							_count: "desc" as const,
						},
					},
					{ id: "asc" as const },
				],
			});

			// Kelas lain dalam cohort yang sama (kandidat kelas level berikutnya),
			// lengkap dengan jumlah siswa aktif.
			const cohortIds = [...new Set(kelasRunning.map((k) => k.cohortId))];
			const kelasCohort = await db.kelas.findMany({
				where: { cohortId: { in: cohortIds } },
				select: {
					id: true,
					cohortId: true,
					jenisKelasId: true,
					level: true,
					_count: {
						select: {
							pendaftaranKelases: { where: { status: "AKTIF" } },
						},
					},
				},
			});

			// Aturan level naik sama dengan handleAutoLevelUp:
			// level < 4 -> level + 1 (jenis sama); level >= 4 -> level 1 di program lanjutan.
			return kelasRunning.map((k) => {
				const naikProgram = k.level >= 4;
				const nextJenis = naikProgram ? k.jenisKelasRel?.nextLevel : null;
				const adaTujuan = naikProgram ? !!nextJenis : true;

				const nextLevelNumber = adaTujuan
					? naikProgram
						? 1
						: k.level + 1
					: null;
				const nextJenisKelasId = naikProgram
					? (nextJenis?.id ?? null)
					: k.jenisKelasId;
				const nextJenisKelasNama = naikProgram
					? (nextJenis?.nama ?? null)
					: (k.jenisKelasRel?.nama ?? null);

				const kelasNext =
					nextLevelNumber !== null
						? kelasCohort.find(
								(c) =>
									c.cohortId === k.cohortId &&
									c.jenisKelasId === nextJenisKelasId &&
									c.level === nextLevelNumber,
							)
						: undefined;

				return {
					...k,
					rencanaNaik: {
						adaTujuan,
						level: nextLevelNumber,
						jenisKelasNama: nextJenisKelasNama,
						kelasSudahAda: !!kelasNext,
						jumlahSiswaAktif: kelasNext?._count.pendaftaranKelases ?? 0,
					},
				};
			});
		}),

	updateStatusOrderBuku: cabangProtectedProcedure
		.input(
			z.object({ kelasId: z.string(), status: z.nativeEnum(StatusOrderBuku) }),
		)
		.mutation(async ({ ctx, input }) => {
			const { db, allowedCabangId } = ctx;

			const kelasLama = await db.kelas.findUnique({
				where: { id: input.kelasId },
			});

			if (!kelasLama) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Kelas tidak ditemukan",
				});
			}

			if (allowedCabangId && kelasLama.cabangId !== allowedCabangId) {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "Akses cabang ditolak",
				});
			}

			return await db.kelas.update({
				where: { id: input.kelasId },
				data: { statusOrderBuku: input.status },
			});
		}),

	getForExport: cabangProtectedProcedure
		.input(z.object({ cabangId: z.string().optional() }).optional())
		.query(async ({ ctx, input }) => {
			const { db, allowedCabangId } = ctx;

			const filterCabangId = allowedCabangId ?? input?.cabangId;

			const whereClause: Prisma.KelasWhereInput = {};
			if (filterCabangId) {
				whereClause.cabangId = filterCabangId;
			}

			// 1. Ambil data mentah
			const allKelasData = await db.kelas.findMany({
				where: whereClause,
				orderBy: { createdAt: "desc" },
				select: {
					kodeKelas: true,
					jenisKelasId: true,
					jenisKelasRel: { select: { nama: true, tipe: true } },
					statusKelas: true,
					// level: true, // Keep level? Yes.
					level: true,
					grup: true,
					// tipe: true, // Removed
					bulanTahunAjar: true,
					hargaKelas: true,
					deskripsi: true,
					cabang: { select: { namaCabang: true } },

					// Info Guru Aktif
					historyGuruKelases: {
						where: { statusGuru: "ACTIVE" },
						select: {
							guru: { select: { name: true } },
						},
						take: 1,
					},

					// Info Jadwal (Hari)
					jadwalKelas: {
						select: { hari: true },
					},

					// List Murid
					pendaftaranKelases: {
						where: { NOT: [{ status: "NON_AKTIF" }] },
						select: {
							murid: {
								select: {
									namaLengkap: true,
								},
							},
						},
					},

					// Statistik (Murid & Sesi)
					_count: {
						select: {
							pendaftaranKelases: {
								where: { status: StatusPendaftaran.AKTIF },
							}, // UPDATED: isAktif is deprecated
							sesiPertemuanKelases: true,
						},
					},
				},
			});

			// 2. Filter: hanya export kelas yang masih aktif (RUNNING & LEVEL_UP), exclude COMPLETED
			const filteredKelas = allKelasData.filter(
				(kelas) =>
					kelas.statusKelas === "RUNNING" || kelas.statusKelas === "LEVEL_UP",
			);

			const rankMap = await getJenisKelasRankMap(db);
			return sortKelasWithRank(filteredKelas, rankMap);
		}),

	createKelas: cabangProtectedProcedure
		.input(serverKelasSchema)
		.mutation(async ({ ctx, input }) => {
			const { db, allowedCabangId } = ctx;

			const finalCabangId = allowedCabangId ?? input.cabangId;

			if (!finalCabangId) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "Cabang ID harus ditentukan untuk membuat kelas.",
				});
			}

			try {
				const kelas = await db.kelas.create({
					data: {
						jenisKelasId: input.jenisKelasId,
						level: input.level,
						grup: input.grup,
						// tipe: input.tipe, // Removed
						kodeKelas: input.kodeKelas,
						bulanTahunAjar: input.bulanTahunAjar,
						deskripsi: input.deskripsi,
						hargaKelas: input.hargaKelas,
						cabangId: finalCabangId,
						statusKelas: input.statusKelas,
					},
				});
				return kelas;
			} catch (error) {
				if (error instanceof Prisma.PrismaClientKnownRequestError) {
					// P2002: Unique Constraint (Kode Kelas sudah ada)
					if (error.code === "P2002") {
						throw new TRPCError({
							code: "CONFLICT",
							message: `Kelas dengan kode "${input.kodeKelas}" sudah ada.`,
						});
					}
				}
				throw error;
			}
		}),

	updateKelas: cabangProtectedProcedure
		.input(serverKelasSchema.extend({ id: z.string() }))
		.mutation(async ({ ctx, input }) => {
			const { db, allowedCabangId } = ctx;

			try {
				const oldKelas = await db.kelas.findUnique({
					where: { id: input.id },
					select: { hargaKelas: true, cabangId: true },
				});

				if (!oldKelas) {
					throw new TRPCError({
						code: "NOT_FOUND",
						message: "Kelas tidak ditemukan",
					});
				}

				if (allowedCabangId && oldKelas.cabangId !== allowedCabangId) {
					throw new TRPCError({
						code: "FORBIDDEN",
						message: "Anda tidak berhak mengedit kelas dari cabang lain.",
					});
				}

				if (
					input.cabangId &&
					allowedCabangId &&
					input.cabangId !== allowedCabangId
				) {
					throw new TRPCError({
						code: "FORBIDDEN",
						message: "Anda tidak boleh memindahkan kelas ke cabang lain.",
					});
				}

				// 2. Cek apakah User mencoba mengubah harga?
				if (input.hargaKelas !== oldKelas.hargaKelas) {
					// 3. Cek apakah sudah ada transaksi (Pembayaran) atau Sesi yang berjalan
					const hasPembayaran = await db.pembayaran.findFirst({
						where: {
							pendaftaranKelas: { kelasId: input.id },
							statusBayar: StatusPembayaran.LUNAS,
						},
						select: { id: true, statusBayar: true }, // Cukup ambil ID untuk efisiensi
					});

					// Opsi tambahan: Cek apakah sudah ada sesi berjalan
					const hasSesiPertemuan = await db.sesiPertemuanKelas.findFirst({
						where: { kelasId: input.id },
						select: { id: true },
					});

					if (hasPembayaran || hasSesiPertemuan) {
						throw new TRPCError({
							code: "PRECONDITION_FAILED", // 412 Precondition Failed
							message:
								"Tidak dapat mengubah harga kelas yang sudah memiliki riwayat transaksi atau sesi berjalan. Silakan buat kelas baru untuk harga baru.",
						});
					}
				}
				const kelas = await db.kelas.update({
					where: { id: input.id },
					data: {
						jenisKelasId: input.jenisKelasId,
						level: input.level,
						grup: input.grup,
						// tipe: input.tipe,
						kodeKelas: input.kodeKelas,
						bulanTahunAjar: input.bulanTahunAjar,
						deskripsi: input.deskripsi,
						hargaKelas: input.hargaKelas,
						statusKelas: input.statusKelas,
					},
				});
				return kelas;
			} catch (error) {
				if (error instanceof Prisma.PrismaClientKnownRequestError) {
					if (error.code === "P2002") {
						throw new TRPCError({
							code: "CONFLICT",
							message: `Kelas dengan kode "${input.kodeKelas}" sudah ada.`,
						});
					}
					if (error.code === "P2025") {
						throw new TRPCError({
							code: "NOT_FOUND",
							message: "Kelas tidak ditemukan (mungkin sudah dihapus).",
						});
					}
				}
				throw error;
			}
		}),

	deleteKelas: cabangProtectedProcedure
		.input(z.object({ id: z.string() }))
		.mutation(async ({ ctx, input }) => {
			const { db, allowedCabangId } = ctx;

			try {
				const existingKelas = await db.kelas.findUnique({
					where: { id: input.id },
					select: { cabangId: true },
				});

				if (!existingKelas) {
					throw new TRPCError({
						code: "NOT_FOUND",
						message: "Kelas tidak ditemukan.",
					});
				}
				if (allowedCabangId && existingKelas.cabangId !== allowedCabangId) {
					throw new TRPCError({
						code: "FORBIDDEN",
						message: "Anda tidak berhak menghapus kelas dari cabang lain.",
					});
				}

				// Ambil SEMUA murid yang terdaftar di kelas ini (sebelumnya hanya satu murid
				// yang di-update, sehingga murid lain tertinggal dengan status lama).
				const muridTerdampak = await db.pendaftaranKelas.findMany({
					where: { kelasId: input.id },
					select: { muridId: true },
				});

				const kelas = await db.$transaction(
					async (tx) => {
						// Pendaftaran ikut terhapus (cascade)
						const deleted = await tx.kelas.delete({
							where: { id: input.id },
						});

						// Status murid mengikuti status di kelas yang tersisa.
						// Jika murid tidak punya kelas lagi dan statusnya masih terikat kelas,
						// jadikan LULUS.
						await syncStatusMuridBanyak(
							tx,
							muridTerdampak.map((m) => m.muridId),
							{ statusJikaTanpaKelas: StatusMurid.LULUS },
						);

						return deleted;
					},
					{ timeout: 120000 },
				);
				return kelas;
			} catch (error) {
				if (error instanceof Prisma.PrismaClientKnownRequestError) {
					if (error.code === "P2025") {
						throw new TRPCError({
							code: "NOT_FOUND",
							message: "Kelas tidak ditemukan.",
						});
					}
				}
				throw error;
			}
		}),

	upLevelKelas: cabangProtectedProcedure
		.input(upLevelKelasSchema)
		.mutation(async ({ ctx, input }) => {
			const { db, allowedCabangId } = ctx;
			const {
				oldKelasId,
				newLevel,
				newBulanTahunAjar,
				newKodeKelas,
				newTanggalMulai,
				hargaKelas,
			} = input;

			try {
				// 1. Ambil Data Kelas Lama
				const oldKelas = await db.kelas.findUnique({
					where: { id: oldKelasId },
					include: { jenisKelasRel: true },
				});

				if (!oldKelas) {
					throw new TRPCError({
						code: "NOT_FOUND",
						message: "Kelas lama tidak ditemukan.",
					});
				}

				if (allowedCabangId && oldKelas.cabangId !== allowedCabangId) {
					throw new TRPCError({
						code: "FORBIDDEN",
						message:
							"Anda tidak berhak melakukan Up Level pada kelas cabang lain.",
					});
				}

				// 2. Ambil Siswa AKTIF di Kelas Lama
				const activeStudents = await db.pendaftaranKelas.findMany({
					where: {
						kelasId: oldKelasId,
						status: StatusPendaftaran.AKTIF, // UPDATED: isAktif is deprecated
					},
				});

				if (activeStudents.length === 0) {
					throw new TRPCError({
						code: "PRECONDITION_FAILED",
						message: "Tidak ada siswa aktif di kelas ini untuk dinaikkan.",
					});
				}

				// 3. Jalankan Transaksi
				return await db.$transaction(
					async (tx) => {
						// A. Buat Kelas Baru (Salin data lama, override level & bulan)
						// Status LEVEL_UP: kelas baru menunggu kelas lama selesai 24 sesi
						const newKelas = await tx.kelas.create({
							data: {
								jenisKelasId: oldKelas.jenisKelasId,
								// tipe: oldKelas.tipe, // Removed
								grup: oldKelas.grup,
								deskripsi: oldKelas.deskripsi,
								cohortId: oldKelas.cohortId,
								cabangId: oldKelas.cabangId,
								// Override dengan input baru
								hargaKelas: hargaKelas,
								level: newLevel,
								bulanTahunAjar: newBulanTahunAjar,
								kodeKelas: newKodeKelas,
								statusKelas: "LEVEL_UP",
							},
						});

						// B. Non-aktifkan Pendaftaran di Kelas Lama
						await tx.pendaftaranKelas.updateMany({
							where: {
								kelasId: oldKelasId,
								status: StatusPendaftaran.AKTIF, // UPDATED: isAktif is deprecated
							},
							data: {
								status: StatusPendaftaran.NON_AKTIF, // UPDATED: isAktif is deprecated
							},
						});

						// C. Buat Pendaftaran Baru & Tagihan Awal untuk setiap siswa
						const totalTagihan =
							newKelas.hargaKelas * JUMLAH_PERTEMUAN_PER_BLOK;
						const jatuhTempo = dayjs(newTanggalMulai).toDate();

						// Kita harus loop karena createMany tidak mengembalikan ID yang dibutuhkan untuk relasi Pembayaran
						for (const student of activeStudents) {
							// C.1 Buat Pendaftaran Baru
							const newPendaftaran = await tx.pendaftaranKelas.create({
								data: {
									muridId: student.muridId,
									kelasId: newKelas.id,
									tanggalMulai: newTanggalMulai,
									status: StatusPendaftaran.AKTIF, // UPDATED: isAktif is deprecated. Using Enum.
								},
							});

							// C.2 Buat Tagihan Awal (8 Pertemuan)
							await tx.pembayaran.create({
								data: {
									pendaftaranKelasId: newPendaftaran.id,
									pembayaranKe: 1,
									jumlahBayar: totalTagihan,
									tanggalJatuhTempo: jatuhTempo,
									statusBayar: StatusPembayaran.BELUM_LUNAS,
									note: `Tagihan Kenaikan Kelas (${JUMLAH_PERTEMUAN_PER_BLOK} Pertemuan)`,
								},
							});

							// C.3 Buat Tagihan Buku (Jika setup harga > 0 di Master Jenis Kelas)
							// Kita ambil harga buku dari jenis kelas yang sedang berjalan
							const hargaBuku = oldKelas.jenisKelasRel?.hargaBuku ?? 0;
							if (hargaBuku > 0) {
								await tx.tagihanLain.create({
									data: {
										muridId: student.muridId,
										kategori: "BUKU",
										judul: `Buku ${oldKelas.jenisKelasRel?.nama} Level ${newLevel}`,
										jumlah: hargaBuku,
										status: StatusPembayaran.BELUM_LUNAS,
										kelasId: newKelas.id,
										deskripsi: "Belum Order",
									},
								});
							}
						}

						// D. Samakan status murid (list murid) dengan status di kelas
						await syncStatusMuridBanyak(
							tx,
							activeStudents.map((s) => s.muridId),
						);

						return {
							newKelasId: newKelas.id,
							movedStudentCount: activeStudents.length,
						};
					},
					{ timeout: 30000 },
				);
			} catch (error) {
				if (error instanceof Prisma.PrismaClientKnownRequestError) {
					// P2002: Kode Kelas Baru bentrok
					if (error.code === "P2002") {
						throw new TRPCError({
							code: "CONFLICT",
							message: `Gagal Up Level: Kelas dengan kode "${newKodeKelas}" sudah ada.`,
						});
					}
				}
				throw error;
			}
		}),
});

// Helper for fetching kelas by status
async function getKelasByStatus(
	ctx: { db: PrismaClient; allowedCabangId: string | undefined },
	input:
		| {
				cabangId?: string;
				tipeKelas?: string;
				jenisKelas?: string;
				levelKelas?: number;
				guruId?: string;
		  }
		| undefined,
	statusKelas: "RUNNING" | "WAITING" | "TRIAL" | "LEVEL_UP" | "COMPLETED",
) {
	const { db, allowedCabangId } = ctx;
	const filterCabangId = allowedCabangId ?? input?.cabangId;

	const whereClause: Prisma.KelasWhereInput = { statusKelas };
	if (filterCabangId) whereClause.cabangId = filterCabangId;

	const jenisKelasFilters: Prisma.JenisKelasModelWhereInput = {};
	if (input?.tipeKelas) jenisKelasFilters.tipe = input.tipeKelas as TipeKelas;
	if (input?.jenisKelas) jenisKelasFilters.nama = input.jenisKelas;

	if (Object.keys(jenisKelasFilters).length > 0) {
		whereClause.jenisKelasRel = jenisKelasFilters;
	}

	if (input?.levelKelas) whereClause.level = input.levelKelas;

	const guruFilters: Prisma.HistoryGuruKelasWhereInput = {};
	if (input?.guruId) {
		guruFilters.guruId = input.guruId;
		guruFilters.statusGuru = "ACTIVE";
	}
	if (Object.keys(guruFilters).length > 0) {
		whereClause.historyGuruKelases = {
			some: guruFilters,
		};
	}
	const allKelasData = await db.kelas.findMany({
		where: whereClause,
		orderBy: [
			{ jenisKelasRel: { tipe: "asc" } }, // REGULAR ("R") > PRIVATE ("P")
			{ level: "asc" },
			{ grup: "asc" },
		],

		select: {
			id: true,
			jenisKelasId: true,
			statusOrderBuku: true,
			// jenisKelasId: true,
			jenisKelasRel: { select: { nama: true, tipe: true } },
			level: true,
			grup: true,
			// tipe: true,
			kodeKelas: true,
			bulanTahunAjar: true,
			deskripsi: true,
			hargaKelas: true,
			statusKelas: true,
			cohortId: true,
			cabangId: true,
			historyGuruKelases: {
				where: {
					selesaiPada: null,
					statusGuru: "ACTIVE",
				},
				select: {
					id: true,
					kelasId: true,
					guruId: true,
					statusGuru: true,
					mulaiPada: true,
					selesaiPada: true,
					guru: {
						select: {
							name: true,
						},
					},
				},
			},
			sesiPertemuanKelases: {
				orderBy: {
					tanggalWaktu: "desc",
				},
				take: 1,
				select: {
					tanggalWaktu: true,
				},
			},
			pendaftaranKelases: {
				where: { NOT: [{ status: "NON_AKTIF" }] },
				select: {
					id: true,
					status: true,
					murid: {
						select: {
							id: true,
							namaLengkap: true,
							statusMurid: true,
							umur: true,
							tanggalLahir: true,
							createdAt: true,
							kelasSekolah: true,
						},
					},
				},
			},
			jadwalKelas: {
				select: {
					id: true,
					hari: true,
					ruang: true,
					jamSlotCustom: true,
					jamSlotTetap: true,
				},
			},
			_count: {
				select: {
					sesiPertemuanKelases: true,
					pendaftaranKelases: {
						where: {
							OR: [{ status: "AKTIF" }, { status: "WAITING_LIST" }],
						},
					},
				},
			},
		},
	});

	// Satu kelas = satu kartu: level lama yang sudah digantikan dan level berikutnya
	// yang masih menunggu tidak menjadi kartu sendiri; keduanya tampil sebagai
	// "riwayatLevel" di dalam kartu level yang sedang berjalan.
	const kelasTerkini = await terapkanKartuTerkini(db, allKelasData);

	// Filter sesiPertemuan < 24 dihapus — status (RUNNING/LEVEL_UP/COMPLETED) sudah
	// menjadi sumber kebenaran. COMPLETED otomatis tidak muncul karena query filter by status.
	// Total pembayaran per kelas (ditampilkan di kartu kelas tanpa membuka drawer).
	// Aturan sama dengan ringkasan di drawer: SPP + Buku + Registrasi,
	// "belum lunas" = semua tagihan yang statusnya bukan LUNAS.
	const kelasIds = kelasTerkini.map((k) => k.id);
	const [sppList, tagihanList] =
		kelasIds.length > 0
			? await Promise.all([
					db.pembayaran.findMany({
						where: { pendaftaranKelas: { kelasId: { in: kelasIds } } },
						select: {
							jumlahBayar: true,
							statusBayar: true,
							pendaftaranKelas: { select: { kelasId: true } },
						},
					}),
					db.tagihanLain.findMany({
						where: {
							kelasId: { in: kelasIds },
							kategori: { in: ["BUKU", "REGISTRASI"] },
						},
						select: { kelasId: true, jumlah: true, status: true },
					}),
				])
			: [[], []];

	const ringkasanMap = new Map<
		string,
		{ terbayar: number; belumLunas: number; jumlahTagihan: number }
	>();
	const tambah = (kelasId: string, jumlah: number, lunas: boolean) => {
		const cur = ringkasanMap.get(kelasId) ?? {
			terbayar: 0,
			belumLunas: 0,
			jumlahTagihan: 0,
		};
		cur.jumlahTagihan += 1;
		if (lunas) cur.terbayar += jumlah;
		else cur.belumLunas += jumlah;
		ringkasanMap.set(kelasId, cur);
	};
	for (const p of sppList) {
		tambah(
			p.pendaftaranKelas.kelasId,
			p.jumlahBayar,
			p.statusBayar === "LUNAS",
		);
	}
	for (const t of tagihanList) {
		if (t.kelasId) tambah(t.kelasId, t.jumlah, t.status === "LUNAS");
	}

	const kelasDenganRingkasan = kelasTerkini.map((k) => ({
		...k,
		ringkasanPembayaran: ringkasanMap.get(k.id) ?? {
			terbayar: 0,
			belumLunas: 0,
			jumlahTagihan: 0,
		},
	}));

	const rankMap = await getJenisKelasRankMap(db);
	return sortKelasWithRank(kelasDenganRingkasan, rankMap);
}

// --- Helpers for Custom Sorting ---

// Minimal interface needed for sorting
interface SortableKelas {
	level: number;
	grup: string | null;
	bulanTahunAjar: string;
	jenisKelasId: string | null;
	jenisKelasRel: {
		tipe: TipeKelas;
	} | null;
}

// Helper to fetch and build the rank map
async function getJenisKelasRankMap(
	db: PrismaClient | Prisma.TransactionClient,
) {
	// 1. Fetch all logic nodes
	const allJenis = await db.jenisKelasModel.findMany({
		select: { id: true, nextLevelId: true },
	});

	const nextMap = new Map<string, string | null>();
	const isTarget = new Set<string>();

	for (const j of allJenis) {
		nextMap.set(j.id, j.nextLevelId);
		if (j.nextLevelId) isTarget.add(j.nextLevelId);
	}

	// Heads are nodes that are not nextLevel of any other node
	const heads = allJenis.filter((j) => !isTarget.has(j.id)).map((j) => j.id);

	const rankMap = new Map<string, number>();

	for (const headId of heads) {
		let currentId: string | null | undefined = headId;
		let rank = 0;
		// Traverse
		while (currentId) {
			if (rankMap.has(currentId)) break; // Cycle or merge
			rankMap.set(currentId, rank);
			rank++;
			currentId = nextMap.get(currentId);
		}
	}
	return rankMap;
}

// Generic function to sort any list of classes that fits the SortableKelas shape
function sortKelasWithRank<T extends SortableKelas>(
	kelasData: T[],
	rankMap: Map<string, number>,
): T[] {
	return kelasData.sort((a, b) => {
		// 1. Tipe: REGULAR < PRIVATE
		const tipeA = a.jenisKelasRel?.tipe;
		const tipeB = b.jenisKelasRel?.tipe;

		if (tipeA !== tipeB) {
			// REGULAR priority
			if (tipeA === "REGULAR") return -1;
			if (tipeB === "REGULAR") return 1;
			// Fallback string compare (although specific enums are handled above)
			if (!tipeA) return 1;
			if (!tipeB) return -1;
			return tipeA.localeCompare(tipeB);
		}

		// 2. JenisKelas Rank (Linked List order)
		const rankA = rankMap.get(a.jenisKelasId ?? "") ?? 9999;
		const rankB = rankMap.get(b.jenisKelasId ?? "") ?? 9999;
		if (rankA !== rankB) return rankA - rankB;

		// 3. Level (asc)
		if (a.level !== b.level) return a.level - b.level;

		// 4. Grup (a-z)
		const grupA = a.grup ?? "z"; // put nulls last
		const grupB = b.grup ?? "z";
		if (grupA !== grupB) return grupA.localeCompare(grupB);

		// 5. BulanTahunAjar (asc)
		const bulanA = a.bulanTahunAjar;
		const bulanB = b.bulanTahunAjar;
		return bulanA.localeCompare(bulanB);
	});
}
