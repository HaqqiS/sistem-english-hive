"use client";

import {
	KategoriTagihan,
	type MetodeBayar,
	StatusPembayaran,
} from "@prisma/client";
import { Loader2, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DatePickerString } from "@/app/_components/shared/DatePickerString";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { CurrencyInput } from "@/components/ui/currency-input";
import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	BATAS_SESI,
	JUMLAH_PERTEMUAN_PER_BLOK,
	METODE_BAYAR_OPTIONS,
} from "@/constants/pembayaran";
import { cn } from "@/lib/utils";
import { api } from "@/trpc/react";
import { formatDateToYYYYMMDD, formatDateWITA } from "@/utils/dateUtils";
import { toRupiah } from "@/utils/toRupiah";
import {
	type JenisRincian,
	PembayaranGridKelas,
} from "./pembayaran-grid-kelas";

interface RingkasanTagihanKelasProps {
	kelasId: string;
}

type Jenis = "SPP" | "BUKU" | "REGISTRASI";

const JENIS_CONFIG: Record<Jenis, { label: string; judulDefault: string }> = {
	SPP: { label: "SPP", judulDefault: "SPP" },
	BUKU: { label: "Buku", judulDefault: "Buku" },
	REGISTRASI: { label: "Registrasi", judulDefault: "Biaya Registrasi" },
};

type Item = {
	id: string; // real DB id (without prefix)
	jenis: Jenis;
	label: string;
	jumlah: number;
	tanggal: Date | string | null; // tanggalBayar (lunas) atau tanggalJatuhTempo (belum lunas, SPP saja)
	lunas: boolean;
	// Info pelunasan (hanya bermakna jika lunas)
	diskon: number;
	metodeBayar: MetodeBayar | null;
	/** Hanya SPP: jumlah pertemuan yang didapat siswa dari pembayaran ini. */
	jumlahPertemuan?: number | null;
};

export default function RingkasanTagihanKelas({
	kelasId,
}: RingkasanTagihanKelasProps) {
	const utils = api.useUtils();
	// Rincian tagihan Buku/Registrasi satu siswa (dibuka dari sel tabel)
	const [rincian, setRincian] = useState<{
		muridId: string;
		jenis: JenisRincian;
	} | null>(null);

	// --- Dialog state: Tambah Pembayaran ---
	const [addForMurid, setAddForMurid] = useState<{
		muridId: string;
		namaLengkap: string;
		pendaftaranKelasId: string | null;
	} | null>(null);
	const [addJumlah, setAddJumlah] = useState("");
	const [addTanggal, setAddTanggal] = useState(
		formatDateToYYYYMMDD(new Date()),
	);
	const [addJenis, setAddJenis] = useState<Jenis>("SPP");
	const [addJudul, setAddJudul] = useState("");
	const [addPertemuan, setAddPertemuan] = useState(
		String(JUMLAH_PERTEMUAN_PER_BLOK),
	);
	const [addMetode, setAddMetode] = useState<MetodeBayar | "">("");

	// --- Dialog state: Edit Item ---
	const [editItem, setEditItem] = useState<Item | null>(null);
	const [editJumlah, setEditJumlah] = useState("");
	const [editTanggal, setEditTanggal] = useState("");
	const [editDiskon, setEditDiskon] = useState("");
	const [editMetode, setEditMetode] = useState<MetodeBayar | "">("");
	const [editPertemuan, setEditPertemuan] = useState("");

	// --- Dialog state: Hapus Item ---
	const [deleteItem, setDeleteItem] = useState<Item | null>(null);

	const { data, isLoading } = api.pembayaran.getRingkasanKelas.useQuery(
		{ kelasId },
		{ enabled: !!kelasId },
	);

	const invalidateAll = async () => {
		await utils.pembayaran.getRingkasanKelas.invalidate({ kelasId });
	};

	const createManualMutation = api.pembayaran.createManualTagihan.useMutation({
		onSuccess: async () => {
			toast.success("Pembayaran SPP berhasil ditambahkan");
			await invalidateAll();
			setAddForMurid(null);
			setAddJumlah("");
		},
		onError: (err) => toast.error(err.message),
	});

	const createTagihanMutation = api.tagihanLain.create.useMutation({
		onSuccess: async () => {
			toast.success("Tagihan berhasil ditambahkan");
			await invalidateAll();
			setAddForMurid(null);
			setAddJumlah("");
		},
		onError: (err) => toast.error(err.message),
	});

	const updateSppMutation = api.pembayaran.updatePembayaran.useMutation({
		onSuccess: async () => {
			toast.success("Pembayaran berhasil diperbarui");
			await invalidateAll();
			setEditItem(null);
		},
		onError: (err) => toast.error(err.message),
	});

	const deleteSppMutation = api.pembayaran.deletePembayaran.useMutation({
		onSuccess: async () => {
			toast.success("Pembayaran berhasil dihapus");
			await invalidateAll();
			setDeleteItem(null);
		},
		onError: (err) => toast.error(err.message),
	});

	const updateTagihanMutation = api.tagihanLain.update.useMutation({
		onSuccess: async () => {
			toast.success("Tagihan berhasil diperbarui");
			await invalidateAll();
			setEditItem(null);
		},
		onError: (err) => toast.error(err.message),
	});

	const deleteTagihanMutation = api.tagihanLain.delete.useMutation({
		onSuccess: async () => {
			toast.success("Tagihan berhasil dihapus");
			await invalidateAll();
			setDeleteItem(null);
		},
		onError: (err) => toast.error(err.message),
	});

	const isMutating =
		createManualMutation.isPending ||
		createTagihanMutation.isPending ||
		updateSppMutation.isPending ||
		deleteSppMutation.isPending ||
		updateTagihanMutation.isPending ||
		deleteTagihanMutation.isPending;

	const openEditDialog = (item: Item) => {
		setEditItem(item);
		setEditJumlah(String(item.jumlah));
		setEditTanggal(
			item.tanggal ? formatDateToYYYYMMDD(new Date(item.tanggal)) : "",
		);
		setEditDiskon(item.diskon > 0 ? String(item.diskon) : "");
		setEditMetode(item.metodeBayar ?? "");
		setEditPertemuan(
			item.jenis === "SPP"
				? String(item.jumlahPertemuan ?? JUMLAH_PERTEMUAN_PER_BLOK)
				: "",
		);
	};

	/** Validasi jumlah pertemuan (dipakai tambah & edit SPP). Null = valid. */
	const validasiPertemuan = (raw: string): string | null => {
		if (raw.trim() === "") return "Jumlah pertemuan wajib diisi.";
		const n = Number(raw);
		if (!Number.isInteger(n) || n < 1)
			return "Jumlah pertemuan minimal 1 (bilangan bulat).";
		if (n > BATAS_SESI) return `Jumlah pertemuan maksimal ${BATAS_SESI}.`;
		return null;
	};

	const handleSubmitAdd = () => {
		const jumlah = Number(addJumlah);
		if (!jumlah || jumlah <= 0) {
			toast.error("Jumlah pembayaran tidak valid.");
			return;
		}
		if (!addForMurid) return;
		if (addMetode === "") {
			toast.error("Pilih metode pembayaran.");
			return;
		}

		if (addJenis === "SPP") {
			if (!addForMurid.pendaftaranKelasId) {
				toast.error("Siswa ini belum memiliki pendaftaran kelas aktif.");
				return;
			}
			const errPertemuan = validasiPertemuan(addPertemuan);
			if (errPertemuan) {
				toast.error(errPertemuan);
				return;
			}
			createManualMutation.mutate({
				pendaftaranKelasId: addForMurid.pendaftaranKelasId,
				jumlahBayar: jumlah,
				jumlahPertemuan: Number(addPertemuan),
				metodeBayar: addMetode,
				tanggalBayar: addTanggal,
			});
		} else {
			if (!addJudul.trim()) {
				toast.error("Judul tagihan harus diisi.");
				return;
			}
			createTagihanMutation.mutate({
				muridId: addForMurid.muridId,
				kelasId,
				kategori:
					addJenis === "BUKU"
						? KategoriTagihan.BUKU
						: KategoriTagihan.REGISTRASI,
				judul: addJudul.trim(),
				jumlah,
				status: StatusPembayaran.LUNAS,
				metodeBayar: addMetode,
			});
		}
	};

	const handleSubmitEdit = () => {
		if (!editItem) return;
		const jumlah = Number(editJumlah);
		if (!jumlah || jumlah <= 0) {
			toast.error("Jumlah tidak valid.");
			return;
		}

		// Diskon & metode hanya relevan untuk tagihan yang sudah lunas
		const diskon = editItem.lunas ? Number(editDiskon || 0) : undefined;
		if (diskon !== undefined && diskon > jumlah) {
			toast.error("Diskon tidak boleh melebihi nominal tagihan.");
			return;
		}
		const metodeBayar =
			editItem.lunas && editMetode !== "" ? editMetode : undefined;

		if (editItem.jenis === "SPP") {
			// Wajib untuk SPP yang sudah lunas; untuk yang belum lunas hanya saran awal
			const errPertemuan = editItem.lunas
				? validasiPertemuan(editPertemuan)
				: editPertemuan.trim() !== ""
					? validasiPertemuan(editPertemuan)
					: null;
			if (errPertemuan) {
				toast.error(errPertemuan);
				return;
			}
			updateSppMutation.mutate({
				id: editItem.id,
				jumlahBayar: jumlah,
				jumlahPertemuan:
					editPertemuan.trim() !== "" ? Number(editPertemuan) : undefined,
				statusBayar: editItem.lunas
					? StatusPembayaran.LUNAS
					: StatusPembayaran.BELUM_LUNAS,
				tanggalBayar: editItem.lunas ? editTanggal : undefined,
				tanggalJatuhTempo: !editItem.lunas ? editTanggal : undefined,
				diskon,
				metodeBayar,
			});
		} else {
			updateTagihanMutation.mutate({
				id: editItem.id,
				jumlah,
				diskon,
				metodeBayar,
			});
		}
	};

	const handleConfirmDelete = () => {
		if (!deleteItem) return;
		if (deleteItem.jenis === "SPP") {
			deleteSppMutation.mutate({ id: deleteItem.id });
		} else {
			deleteTagihanMutation.mutate({ id: deleteItem.id });
		}
	};

	if (isLoading) {
		return (
			<div className="flex items-center justify-center py-12">
				<Loader2 className="h-6 w-6 animate-spin" />
			</div>
		);
	}

	if (!data || data.data.length === 0) {
		return (
			<p className="text-muted-foreground py-8 text-center text-sm">
				Belum ada siswa di kelas ini.
			</p>
		);
	}

	// Rincian Buku/Registrasi siswa yang sedang dibuka (selalu dari data terbaru)
	const rincianMurid = rincian
		? data.data.find((m) => m.muridId === rincian.muridId)
		: undefined;
	const rincianItems =
		rincian && rincianMurid
			? (rincian.jenis === "BUKU"
					? rincianMurid.buku
					: rincianMurid.registrasi
				).map((t) => ({
					status: t.status,
					item: {
						id: t.id,
						jenis: rincian.jenis,
						label: t.label,
						jumlah: t.jumlah,
						tanggal:
							t.status === StatusPembayaran.LUNAS ? t.tanggalBayar : null,
						lunas: t.status === StatusPembayaran.LUNAS,
						diskon: t.diskon,
						metodeBayar: t.metodeBayar,
					} satisfies Item,
				}))
			: [];

	return (
		<div className="space-y-2">
			<PembayaranGridKelas
				data={data.data}
				onEditSpp={(spp) => {
					const lunas = spp.statusBayar === StatusPembayaran.LUNAS;
					openEditDialog({
						id: spp.id,
						jenis: "SPP",
						label: spp.label,
						jumlah: spp.jumlahBayar,
						tanggal: lunas ? spp.tanggalBayar : spp.tanggalJatuhTempo,
						lunas,
						diskon: spp.diskon,
						metodeBayar: spp.metodeBayar,
						jumlahPertemuan: spp.jumlahPertemuan,
					});
				}}
				onTambah={(murid) => {
					setAddForMurid({
						muridId: murid.muridId,
						namaLengkap: murid.namaLengkap,
						pendaftaranKelasId: murid.pendaftaranKelasId,
					});
					setAddJumlah("");
					setAddTanggal(formatDateToYYYYMMDD(new Date()));
					setAddJenis("SPP");
					setAddJudul(JENIS_CONFIG.SPP.judulDefault);
					setAddPertemuan(String(JUMLAH_PERTEMUAN_PER_BLOK));
					setAddMetode("");
				}}
				onBukaRincian={(muridId, jenis) => setRincian({ muridId, jenis })}
			/>

			{/* Dialog: Rincian Buku / Registrasi */}
			<Dialog
				open={!!rincian}
				onOpenChange={(open) => !open && setRincian(null)}
			>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>
							{rincian?.jenis === "BUKU"
								? "Tagihan Buku"
								: "Tagihan Registrasi"}
							{rincianMurid ? ` — ${rincianMurid.namaLengkap}` : ""}
						</DialogTitle>
					</DialogHeader>
					{rincianItems.length === 0 ? (
						<p className="text-muted-foreground text-sm">Belum ada tagihan.</p>
					) : (
						<ul className="space-y-2">
							{rincianItems.map(({ item, status }) => (
								<li
									key={item.id}
									className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2"
								>
									<div className="min-w-0">
										<p className="truncate text-sm font-medium">{item.label}</p>
										<p
											className={cn(
												"text-xs font-medium",
												status === StatusPembayaran.LUNAS && "text-green-700",
												status === StatusPembayaran.BELUM_LUNAS &&
													"text-red-600",
												status === StatusPembayaran.PENDING &&
													"text-orange-600",
											)}
										>
											{status === StatusPembayaran.LUNAS
												? "Lunas"
												: status === StatusPembayaran.PENDING
													? "Pending"
													: "Belum lunas"}
											{item.tanggal
												? ` · ${formatDateWITA(new Date(item.tanggal))}`
												: ""}
										</p>
									</div>
									<div className="flex shrink-0 items-center gap-1">
										<span className="text-sm font-semibold whitespace-nowrap">
											{toRupiah(item.jumlah)}
										</span>
										<Button
											variant="ghost"
											size="icon"
											className="text-muted-foreground h-7 w-7"
											onClick={() => {
												setRincian(null);
												openEditDialog(item);
											}}
										>
											<Pencil className="h-3.5 w-3.5" />
										</Button>
										<Button
											variant="ghost"
											size="icon"
											className="h-7 w-7 text-red-500 hover:text-red-600"
											onClick={() => {
												setRincian(null);
												setDeleteItem(item);
											}}
										>
											<Trash2 className="h-3.5 w-3.5" />
										</Button>
									</div>
								</li>
							))}
						</ul>
					)}
				</DialogContent>
			</Dialog>

			{/* Dialog: Tambah Pembayaran */}
			<Dialog
				open={!!addForMurid}
				onOpenChange={(open) => !open && setAddForMurid(null)}
			>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>Tambah Pembayaran</DialogTitle>
					</DialogHeader>
					<div className="space-y-4">
						<p className="text-muted-foreground text-sm">
							Untuk{" "}
							<span className="font-medium text-foreground">
								{addForMurid?.namaLengkap}
							</span>
						</p>
						<div className="space-y-2">
							<Label htmlFor="add-jenis">Jenis Pembayaran</Label>
							<Select
								value={addJenis}
								onValueChange={(v) => {
									const jenis = v as Jenis;
									setAddJenis(jenis);
									setAddJudul(JENIS_CONFIG[jenis].judulDefault);
								}}
							>
								<SelectTrigger id="add-jenis" className="w-full">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="SPP">SPP</SelectItem>
									<SelectItem value="BUKU">Buku</SelectItem>
									<SelectItem value="REGISTRASI">Registrasi</SelectItem>
								</SelectContent>
							</Select>
						</div>
						{addJenis !== "SPP" && (
							<div className="space-y-2">
								<Label htmlFor="add-judul">Judul</Label>
								<Input
									id="add-judul"
									value={addJudul}
									onChange={(e) => setAddJudul(e.target.value)}
									placeholder={JENIS_CONFIG[addJenis].judulDefault}
								/>
							</div>
						)}
						<div className="space-y-2">
							<Label htmlFor="add-jumlah">Jumlah Bayar</Label>
							<CurrencyInput
								id="add-jumlah"
								value={addJumlah}
								onValueChange={(v) =>
									setAddJumlah(v === undefined ? "" : String(v))
								}
								placeholder="Contoh: Rp 300.000"
							/>
						</div>
						<div className="space-y-2">
							<Label htmlFor="add-metode">
								Metode Pembayaran <span className="text-destructive">*</span>
							</Label>
							<Select
								value={addMetode}
								onValueChange={(v) => setAddMetode(v as MetodeBayar)}
							>
								<SelectTrigger id="add-metode" className="w-full">
									<SelectValue placeholder="Pilih metode pembayaran" />
								</SelectTrigger>
								<SelectContent>
									{METODE_BAYAR_OPTIONS.map((opt) => (
										<SelectItem key={opt.value} value={opt.value}>
											{opt.label}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
						{addJenis === "SPP" && (
							<div className="space-y-2">
								<Label htmlFor="add-tanggal">Tanggal Bayar</Label>
								<DatePickerString
									id="add-tanggal"
									value={addTanggal}
									onChange={setAddTanggal}
									disableFuture
								/>
							</div>
						)}
						{addJenis === "SPP" && (
							<div className="space-y-2">
								<Label htmlFor="add-pertemuan">Jumlah Pertemuan</Label>
								<Input
									id="add-pertemuan"
									type="number"
									inputMode="numeric"
									min={1}
									max={BATAS_SESI}
									value={addPertemuan}
									onChange={(e) => setAddPertemuan(e.target.value)}
									placeholder="Contoh: 8"
								/>
								<p className="text-muted-foreground text-xs">
									Pertemuan yang didapat siswa dari pembayaran ini. Berkurang
									saat guru mengabsen siswa.
								</p>
							</div>
						)}
					</div>
					<DialogFooter>
						<Button variant="outline" onClick={() => setAddForMurid(null)}>
							Batal
						</Button>
						<Button onClick={handleSubmitAdd} disabled={isMutating}>
							Simpan
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>

			{/* Dialog: Edit Item */}
			<Dialog
				open={!!editItem}
				onOpenChange={(open) => !open && setEditItem(null)}
			>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>Edit {editItem?.label}</DialogTitle>
					</DialogHeader>
					<div className="space-y-4">
						<div className="space-y-2">
							<Label htmlFor="edit-jumlah">Jumlah</Label>
							<CurrencyInput
								id="edit-jumlah"
								value={editJumlah}
								onValueChange={(v) =>
									setEditJumlah(v === undefined ? "" : String(v))
								}
							/>
						</div>
						{editItem?.jenis === "SPP" && (
							<div className="space-y-2">
								<Label htmlFor="edit-tanggal">
									{editItem.lunas
										? "Tanggal Dilunaskan"
										: "Tanggal Jatuh Tempo"}
								</Label>
								<DatePickerString
									id="edit-tanggal"
									value={editTanggal}
									onChange={setEditTanggal}
									// Tanggal dilunaskan tidak boleh masa depan; jatuh tempo boleh
									disableFuture={editItem.lunas}
								/>
							</div>
						)}
						{editItem?.jenis === "SPP" && (
							<div className="space-y-2">
								<Label htmlFor="edit-pertemuan">
									Jumlah Pertemuan
									{editItem.lunas ? "" : " (saran, bisa diubah saat melunasi)"}
								</Label>
								<Input
									id="edit-pertemuan"
									type="number"
									inputMode="numeric"
									min={1}
									max={BATAS_SESI}
									value={editPertemuan}
									onChange={(e) => setEditPertemuan(e.target.value)}
								/>
								<p className="text-muted-foreground text-xs">
									Pertemuan yang didapat siswa dari pembayaran ini. Berkurang
									saat guru mengabsen siswa.
								</p>
							</div>
						)}
						{editItem?.lunas && (
							<>
								<div className="space-y-2">
									<Label htmlFor="edit-metode">Metode Pembayaran</Label>
									<Select
										value={editMetode}
										onValueChange={(v) => setEditMetode(v as MetodeBayar)}
									>
										<SelectTrigger id="edit-metode" className="w-full">
											<SelectValue placeholder="Belum dicatat - pilih metode" />
										</SelectTrigger>
										<SelectContent>
											{METODE_BAYAR_OPTIONS.map((opt) => (
												<SelectItem key={opt.value} value={opt.value}>
													{opt.label}
												</SelectItem>
											))}
										</SelectContent>
									</Select>
								</div>
								<div className="space-y-2">
									<Label htmlFor="edit-diskon">Diskon (opsional)</Label>
									<CurrencyInput
										id="edit-diskon"
										value={editDiskon}
										onValueChange={(v) =>
											setEditDiskon(v === undefined ? "" : String(v))
										}
										placeholder="Rp 0"
									/>
									<p className="text-muted-foreground text-xs">
										Hanya dicatat, tidak mengurangi nominal tagihan.
									</p>
								</div>
							</>
						)}
					</div>
					<DialogFooter>
						<Button
							variant="ghost"
							className="text-red-600 hover:text-red-700 sm:mr-auto"
							onClick={() => {
								if (editItem) setDeleteItem(editItem);
								setEditItem(null);
							}}
						>
							<Trash2 className="mr-1.5 h-4 w-4" />
							Hapus
						</Button>
						<Button variant="outline" onClick={() => setEditItem(null)}>
							Batal
						</Button>
						<Button onClick={handleSubmitEdit} disabled={isMutating}>
							Simpan Perubahan
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>

			{/* Alert Dialog: Hapus Item */}
			<AlertDialog
				open={!!deleteItem}
				onOpenChange={(open) => !open && setDeleteItem(null)}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Hapus {deleteItem?.label}</AlertDialogTitle>
						<AlertDialogDescription>
							Data ini akan dihapus permanen dan tidak dapat dikembalikan.
							Lanjutkan?
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Batal</AlertDialogCancel>
						<AlertDialogAction
							onClick={handleConfirmDelete}
							disabled={isMutating}
						>
							Ya, Hapus
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}
