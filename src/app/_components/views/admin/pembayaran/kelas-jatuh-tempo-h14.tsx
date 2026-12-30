"use client";

import { StatusPembayaran } from "@prisma/client";
import dayjs from "dayjs";
import {
	CalendarClock,
	CheckCircle2,
	Loader2,
	MessageCircle,
	Search,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
	LunaskanDialog,
	type LunaskanResult,
} from "@/app/_components/views/admin/pembayaran/lunaskan-dialog";
import SalinTeksButton from "@/app/_components/views/admin/pembayaran/salin-teks-button";
import StatusDiingatkanBadge from "@/app/_components/views/admin/pembayaran/status-diingatkan-badge";
import TambahTagihanCepat from "@/app/_components/views/admin/pembayaran/tambah-tagihan-cepat";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@/components/ui/table";
import { JUMLAH_PERTEMUAN_PER_BLOK } from "@/constants/pembayaran";
import { useGlobalCabangStore } from "@/store/useGlobalCabangStore";
import { api } from "@/trpc/react";
import { formatDateWITA, TIMEZONE_BISNIS } from "@/utils/dateUtils";
import {
	buildTeksReminderGabungan,
	formatWhatsAppReminderGabungan,
} from "@/utils/noWAUtils";
import { toRupiah } from "@/utils/toRupiah";

interface KelasJatuhTempoH14Props {
	/** Dipanggil saat tombol "Lihat Pembayaran Kelas" diklik (pindah ke tab SPP dengan filter kelas). */
	onLihatPembayaran: (kelasId: string) => void;
}

export default function KelasJatuhTempoH14({
	onLihatPembayaran,
}: KelasJatuhTempoH14Props) {
	const { activeCabangId } = useGlobalCabangStore();
	const utils = api.useUtils();

	const [searchKelas, setSearchKelas] = useState("");
	const [searchSiswa, setSearchSiswa] = useState("");
	// Target dialog "Lunaskan Semua": semua tagihan belum lunas satu siswa di satu kelas
	const [lunaskanTarget, setLunaskanTarget] = useState<{
		namaLengkap: string;
		namaKelas: string;
		kodeKelas: string;
		semuaTagihan: {
			id: string;
			jenis: "SPP" | "BUKU" | "REGISTRASI";
			label: string;
			jumlah: number;
			jumlahPertemuan?: number | null;
		}[];
	} | null>(null);

	const { data, isLoading } = api.dashboard.getKelasJatuhTempoH14.useQuery({
		cabangId: activeCabangId,
	});

	const updateSppMutation = api.pembayaran.updatePembayaran.useMutation();
	const markAsPaidMutation = api.tagihanLain.markAsPaid.useMutation();

	const invalidateAll = async () => {
		await Promise.all([
			utils.dashboard.getKelasJatuhTempoH14.invalidate(),
			utils.pembayaran.getRingkasanKelas.invalidate(),
			utils.pembayaran.getAllPaginated.invalidate(),
			utils.tagihanLain.getAllBukuPaginated.invalidate(),
			utils.tagihanLain.getAllRegistrasiPaginated.invalidate(),
		]);
	};

	const filteredData = useMemo(() => {
		if (!data) return [];
		return data
			.map((kelas) => {
				const matchKelas =
					searchKelas.trim() === "" ||
					kelas.kodeKelas.toLowerCase().includes(searchKelas.toLowerCase());
				if (!matchKelas) return null;

				const siswa = kelas.siswa.filter(
					(s) =>
						searchSiswa.trim() === "" ||
						s.namaLengkap.toLowerCase().includes(searchSiswa.toLowerCase()),
				);
				if (siswa.length === 0) return null;

				return { ...kelas, siswa };
			})
			.filter((k): k is NonNullable<typeof k> => k !== null);
	}, [data, searchKelas, searchSiswa]);

	const handleLunaskanSemua = async (result: LunaskanResult) => {
		if (!lunaskanTarget) return;
		const idToast = toast.loading("Melunaskan semua tagihan...");
		try {
			await Promise.all(
				lunaskanTarget.semuaTagihan.map((item) => {
					const diskon = result.diskonById[item.id] ?? 0;
					return item.jenis === "SPP"
						? updateSppMutation.mutateAsync({
								id: item.id,
								jumlahBayar: item.jumlah,
								statusBayar: StatusPembayaran.LUNAS,
								tanggalBayar: result.tanggalBayar,
								metodeBayar: result.metodeBayar,
								diskon,
								jumlahPertemuan: result.pertemuanById[item.id],
							})
						: markAsPaidMutation.mutateAsync({
								id: item.id,
								metodeBayar: result.metodeBayar,
								tanggalBayar: result.tanggalBayar,
								diskon,
							});
				}),
			);
			await invalidateAll();
			toast.success("Semua tagihan berhasil dilunaskan", { id: idToast });
		} catch (error) {
			console.error(error);
			toast.error("Gagal melunaskan sebagian/semua tagihan", { id: idToast });
			// Sebagian mungkin sudah berhasil: segarkan data supaya tampilan akurat
			await invalidateAll();
		} finally {
			setLunaskanTarget(null);
		}
	};

	const isPending = updateSppMutation.isPending || markAsPaidMutation.isPending;

	return (
		<Card className="border-l-4 border-l-red-500">
			<CardHeader>
				<CardTitle className="flex items-center gap-2">
					<CalendarClock className="h-5 w-5 text-red-500" />
					Kelas dengan Tagihan Jatuh Tempo (H-14)
				</CardTitle>
				<CardDescription>
					Siswa dengan tagihan SPP jatuh tempo dalam 14 hari ke depan (termasuk
					yang sudah lewat). Rincian & pengingat WA merangkum SEMUA tagihan
					siswa tsb (SPP + Buku + Registrasi) yang masih belum lunas — bisa
					langsung dilunaskan dari sini.
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				<div className="flex flex-col gap-3 sm:flex-row">
					<div className="relative flex-1">
						<Search className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
						<Input
							placeholder="Cari kode kelas / jenis kelas..."
							className="pl-9"
							value={searchKelas}
							onChange={(e) => setSearchKelas(e.target.value)}
						/>
					</div>
					<div className="relative flex-1">
						<Search className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
						<Input
							placeholder="Cari nama siswa..."
							className="pl-9"
							value={searchSiswa}
							onChange={(e) => setSearchSiswa(e.target.value)}
						/>
					</div>
				</div>

				{isLoading ? (
					<div className="flex items-center justify-center py-8">
						<Loader2 className="h-5 w-5 animate-spin" />
					</div>
				) : filteredData.length === 0 ? (
					<p className="text-muted-foreground py-6 text-center text-sm">
						Tidak ada kelas dengan tagihan jatuh tempo dalam 14 hari ke depan.
					</p>
				) : (
					<div className="space-y-6">
						{filteredData.map((kelas) => (
							<div key={kelas.kelasId} className="space-y-2">
								<div className="flex items-center justify-between">
									<div className="flex items-center gap-2">
										<span className="font-semibold">{kelas.kodeKelas}</span>
										<Badge variant="secondary">
											{kelas.siswa.length} siswa
										</Badge>
									</div>
									<Button
										type="button"
										variant="link"
										size="sm"
										onClick={() => onLihatPembayaran(kelas.kelasId)}
									>
										Lihat Pembayaran Kelas
									</Button>
								</div>
								<div className="overflow-x-auto rounded-md border">
									<Table className="w-max min-w-full">
										<TableHeader>
											<TableRow>
												<TableHead>Nama Siswa</TableHead>
												<TableHead>Rincian Semua Tagihan</TableHead>
												<TableHead>Tenggat SPP</TableHead>
												<TableHead>Total Belum Lunas</TableHead>
												<TableHead className="text-right">Aksi</TableHead>
											</TableRow>
										</TableHeader>
										<TableBody>
											{kelas.siswa.map((s) => {
												const today = dayjs().tz(TIMEZONE_BISNIS);
												const tenggat = dayjs(s.tenggatTerdekat).tz(
													TIMEZONE_BISNIS,
												);
												const isToday = tenggat.isSame(today, "day");
												const isOverdue =
													!isToday && tenggat.isBefore(today, "day");

												const waItems = s.semuaTagihan.map((item) => ({
													label: item.label,
													jumlah: item.jumlah,
												}));

												const reminderText =
													waItems.length > 0
														? buildTeksReminderGabungan(
																s.namaLengkap,
																kelas.kodeKelas,
																waItems,
																kelas.cabang?.noRekening,
																kelas.cabang?.bank,
																kelas.cabang?.atasNama,
																s.tenggatTerdekat,
															)
														: "";
												const waLink =
													waItems.length > 0
														? formatWhatsAppReminderGabungan(
																s.noWA,
																s.namaLengkap,
																kelas.kodeKelas,
																waItems,
																kelas.cabang?.noRekening,
																kelas.cabang?.bank,
																kelas.cabang?.atasNama,
																s.tenggatTerdekat,
															)
														: "#";

												return (
													<TableRow key={s.muridId}>
														<TableCell className="font-medium">
															{s.namaLengkap}
														</TableCell>
														<TableCell>
															<div className="flex flex-nowrap gap-1 whitespace-nowrap">
																{s.semuaTagihan.map((item) => (
																	<StatusDiingatkanBadge
																		key={item.id}
																		id={item.id}
																		jenis={item.jenis}
																		label={item.label}
																		jumlah={item.jumlah}
																		sudahDiingatkan={item.sudahDiingatkan}
																		onToggled={invalidateAll}
																	/>
																))}
															</div>
														</TableCell>
														<TableCell
															className={
																isOverdue
																	? "font-semibold text-red-600"
																	: isToday
																		? "text-orange-500"
																		: "text-foreground"
															}
														>
															{formatDateWITA(s.tenggatTerdekat)}
														</TableCell>
														<TableCell className="font-semibold">
															{toRupiah(s.totalBelumLunas)}
														</TableCell>
														<TableCell className="text-right">
															<div className="flex flex-nowrap items-center justify-end gap-2 whitespace-nowrap">
																<TambahTagihanCepat
																	muridId={s.muridId}
																	kelasId={kelas.kelasId}
																	namaLengkap={s.namaLengkap}
																	kategori="BUKU"
																	onSuccess={invalidateAll}
																/>
																<TambahTagihanCepat
																	muridId={s.muridId}
																	kelasId={kelas.kelasId}
																	namaLengkap={s.namaLengkap}
																	kategori="REGISTRASI"
																	onSuccess={invalidateAll}
																/>
																<Button
																	asChild
																	variant="outline"
																	size="sm"
																	disabled={waItems.length === 0}
																	className="gap-1 border-green-200 text-green-600 hover:bg-green-50"
																>
																	<Link href={waLink} target="_blank">
																		<MessageCircle className="h-4 w-4" />
																		<span className="hidden xl:inline">
																			Ingatkan
																		</span>
																	</Link>
																</Button>
																<SalinTeksButton
																	text={reminderText}
																	disabled={waItems.length === 0}
																/>

																<Button
																	variant="default"
																	size="sm"
																	disabled={
																		s.totalBelumLunas === 0 || isPending
																	}
																	onClick={() =>
																		setLunaskanTarget({
																			namaLengkap: s.namaLengkap,
																			namaKelas: kelas.namaKelas,
																			kodeKelas: kelas.kodeKelas,
																			semuaTagihan: s.semuaTagihan,
																		})
																	}
																	className="gap-1"
																>
																	<CheckCircle2 className="h-4 w-4" />
																	<span className="hidden xl:inline">
																		Lunaskan Semua
																	</span>
																</Button>
															</div>
														</TableCell>
													</TableRow>
												);
											})}
										</TableBody>
									</Table>
								</div>
							</div>
						))}
					</div>
				)}
			</CardContent>

			<LunaskanDialog
				open={lunaskanTarget !== null}
				onOpenChange={(open) => !open && setLunaskanTarget(null)}
				title="Lunaskan Semua Tagihan"
				subjek={
					lunaskanTarget
						? [
								{ label: "Nama siswa", value: lunaskanTarget.namaLengkap },
								{ label: "Kelas", value: lunaskanTarget.namaKelas },
								{ label: "Kode kelas", value: lunaskanTarget.kodeKelas },
							]
						: undefined
				}
				items={
					lunaskanTarget?.semuaTagihan.map((t) => ({
						id: t.id,
						label: t.label,
						jumlah: t.jumlah,
						pertemuanDefault:
							t.jenis === "SPP"
								? (t.jumlahPertemuan ?? JUMLAH_PERTEMUAN_PER_BLOK)
								: undefined,
					})) ?? []
				}
				onConfirm={handleLunaskanSemua}
				isPending={isPending}
			/>
		</Card>
	);
}
