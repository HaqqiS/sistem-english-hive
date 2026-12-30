import type { PrismaClient } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
	isiAbsensiMuridDefault,
	selesaikanSesiPertemuan,
} from "../../server/services/kelas.service";
import { processAutoBilling } from "../../server/services/pembayaran.service";

// Tagihan otomatis diuji terpisah; di sini cukup dipastikan SIAPA yang dipicu.
vi.mock("../../server/services/pembayaran.service", () => ({
	processAutoBilling: vi.fn(),
}));

type PrismaTx = Omit<
	PrismaClient,
	"$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends"
>;

describe("Mekanisme sesi: sama untuk guru maupun admin", () => {
	const mockTx = {
		pendaftaranKelas: { findMany: vi.fn(), updateMany: vi.fn() },
		absensiMurid: { createMany: vi.fn() },
		sesiPertemuanKelas: { update: vi.fn(), count: vi.fn() },
		kelas: { update: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
		jadwalKelas: { deleteMany: vi.fn() },
		historyGuruKelas: { updateMany: vi.fn() },
	} as unknown as PrismaTx;

	const SESI = {
		sesiId: "s-1",
		kelasId: "k-1",
		tanggalWaktu: new Date("2026-03-10T03:00:00.000Z"), // 10 Mar 2026 WITA
	};

	beforeEach(() => {
		vi.clearAllMocks();
	});

	describe("isiAbsensiMuridDefault", () => {
		it("murid AKTIF/TRIAL → ALPA + tagihan otomatis; OFF_SEMENTARA → OFF tanpa tagihan", async () => {
			vi.mocked(mockTx.pendaftaranKelas.findMany).mockResolvedValue([
				{ id: "p-1", muridId: "m-1", status: "AKTIF", tanggalMulai: null },
				{ id: "p-2", muridId: "m-2", status: "TRIAL", tanggalMulai: null },
				{
					id: "p-3",
					muridId: "m-3",
					status: "OFF_SEMENTARA",
					tanggalMulai: null,
				},
			] as never);

			await isiAbsensiMuridDefault(mockTx, SESI);

			expect(mockTx.absensiMurid.createMany).toHaveBeenCalledWith({
				data: [
					{ muridId: "m-1", sesiPertemuanKelasId: "s-1", status: "ALPA" },
					{ muridId: "m-2", sesiPertemuanKelasId: "s-1", status: "ALPA" },
				],
			});
			expect(mockTx.absensiMurid.createMany).toHaveBeenCalledWith({
				data: [
					{
						muridId: "m-3",
						sesiPertemuanKelasId: "s-1",
						status: "OFF_SEMENTARA",
					},
				],
			});

			// Tagihan hanya untuk AKTIF/TRIAL
			expect(processAutoBilling).toHaveBeenCalledTimes(2);
			expect(processAutoBilling).toHaveBeenCalledWith(mockTx, "p-1", "k-1");
			expect(processAutoBilling).toHaveBeenCalledWith(mockTx, "p-2", "k-1");
			expect(processAutoBilling).not.toHaveBeenCalledWith(mockTx, "p-3", "k-1");
		});

		it("murid yang tanggal masuknya belum tercapai dilewati (tanpa absensi & tagihan)", async () => {
			vi.mocked(mockTx.pendaftaranKelas.findMany).mockResolvedValue([
				{ id: "p-1", muridId: "m-1", status: "AKTIF", tanggalMulai: null },
				{
					id: "p-2",
					muridId: "m-2",
					status: "AKTIF",
					tanggalMulai: "2026-04-01", // setelah sesi 10 Mar
				},
			] as never);

			await isiAbsensiMuridDefault(mockTx, SESI);

			expect(mockTx.absensiMurid.createMany).toHaveBeenCalledTimes(1);
			expect(mockTx.absensiMurid.createMany).toHaveBeenCalledWith({
				data: [{ muridId: "m-1", sesiPertemuanKelasId: "s-1", status: "ALPA" }],
			});
			expect(processAutoBilling).toHaveBeenCalledTimes(1);
			expect(processAutoBilling).toHaveBeenCalledWith(mockTx, "p-1", "k-1");
		});

		it("tidak membuat apa pun bila kelas tidak punya murid", async () => {
			vi.mocked(mockTx.pendaftaranKelas.findMany).mockResolvedValue([]);

			await isiAbsensiMuridDefault(mockTx, SESI);

			expect(mockTx.absensiMurid.createMany).not.toHaveBeenCalled();
			expect(processAutoBilling).not.toHaveBeenCalled();
		});
	});

	describe("selesaikanSesiPertemuan", () => {
		it("menandai sesi selesai dan TIDAK menutup kelas bila sesi < 24", async () => {
			vi.mocked(mockTx.sesiPertemuanKelas.count).mockResolvedValue(10);

			const result = await selesaikanSesiPertemuan(mockTx, {
				sesiId: "s-1",
				kelasId: "k-1",
			});

			expect(result).toBe(false);
			expect(mockTx.sesiPertemuanKelas.update).toHaveBeenCalledWith({
				where: { id: "s-1" },
				data: { isSelesaiAbsen: true },
			});
			expect(mockTx.kelas.update).not.toHaveBeenCalled();
		});

		it("menutup kelas lama di sesi ke-24 (kelas level berikutnya tidak diaktifkan)", async () => {
			vi.mocked(mockTx.sesiPertemuanKelas.count).mockResolvedValue(24);
			vi.mocked(mockTx.kelas.update).mockResolvedValue({
				id: "k-1",
				cohortId: "c-1",
				level: 1,
			} as never);

			const result = await selesaikanSesiPertemuan(mockTx, {
				sesiId: "s-24",
				kelasId: "k-1",
			});

			expect(result).toBe(true);
			expect(mockTx.kelas.update).toHaveBeenCalledWith({
				where: { id: "k-1" },
				data: { statusKelas: "COMPLETED" },
			});
			expect(mockTx.pendaftaranKelas.updateMany).toHaveBeenCalledWith({
				where: { kelasId: "k-1" },
				data: { status: "NON_AKTIF" },
			});
			// Kelas level berikutnya tidak dipromosikan otomatis
			expect(mockTx.kelas.updateMany).not.toHaveBeenCalled();
		});
	});
});
