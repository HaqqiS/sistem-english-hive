"use client";

import {
	CheckCircle2,
	ChevronDown,
	ChevronRight,
	CircleDot,
	Clock,
	History,
	Users,
} from "lucide-react";
import Link from "next/link";
import { Skeleton } from "@/components/ui/skeleton";
import {
	bagiRiwayatDariDaftar,
	type RiwayatLevelItem,
} from "@/lib/kartu-kelas";
import { cn } from "@/lib/utils";
import { api } from "@/trpc/react";
import { formatToWITA } from "@/utils/dateUtils";
import RingkasanTagihanKelas from "../pembayaran/ringkasan-tagihan-kelas";

type Penanda = "sebelumnya" | "saatIni" | "berikutnya";

interface RiwayatLevelKelasProps {
	/** Level-level sebelumnya, dari yang paling awal. */
	sebelumnya: RiwayatLevelItem[];
	/** Level berikutnya yang sudah disiapkan (menunggu level ini selesai). */
	berikutnya?: RiwayatLevelItem[];
	/**
	 * Level yang sedang dibuka. Bila diisi, komponen menampilkan SEMUA level
	 * (sebelumnya, saat ini, berikutnya) sebagai bagian yang terbuka (mode halaman detail).
	 */
	saatIni?: RiwayatLevelItem;
	/** Dipanggil sebelum pindah halaman (mis. menyimpan posisi scroll daftar). */
	onNavigate?: () => void;
	/** "drawer" = ringkas di dalam kartu kelas; "halaman" = kartu penuh di halaman detail. */
	variant?: "drawer" | "halaman";
	/**
	 * Tampilkan ringkasan pembayaran (SPP, Buku, Registrasi) tiap level, sama seperti
	 * di kartu kelas. Default: aktif di mode halaman detail, nonaktif di mode drawer.
	 */
	tampilkanPembayaran?: boolean;
}

const tanggalSingkat = (d: Date | null) =>
	d ? formatToWITA(d, "D MMM YYYY") : null;

function rentangTanggal(item: RiwayatLevelItem) {
	const mulai = tanggalSingkat(item.tanggalMulai);
	const selesai = tanggalSingkat(item.tanggalSelesai);
	if (!mulai) return "Belum ada sesi";
	if (item.statusKelas === "COMPLETED" && selesai)
		return `${mulai} – ${selesai}`;
	return `Sejak ${mulai}`;
}

function BarisLevel({
	item,
	penanda,
	onNavigate,
	denganPembayaran,
}: {
	item: RiwayatLevelItem;
	penanda: Penanda;
	onNavigate?: () => void;
	denganPembayaran: boolean;
}) {
	const selesai = item.statusKelas === "COMPLETED";
	const saatIni = penanda === "saatIni";

	const kepala = (
		<div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-3 sm:flex-nowrap">
			<span
				className={cn(
					"flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
					selesai
						? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
						: saatIni
							? "bg-primary/15 text-primary"
							: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
				)}
			>
				{selesai ? (
					<CheckCircle2 className="h-4 w-4" aria-hidden="true" />
				) : saatIni ? (
					<CircleDot className="h-4 w-4" aria-hidden="true" />
				) : (
					<Clock className="h-4 w-4" aria-hidden="true" />
				)}
			</span>

			<div className="min-w-0 flex-1">
				<div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold">
					<span className="bg-primary/10 text-primary rounded px-1.5 py-0.5 text-[11px] font-bold tracking-wide uppercase">
						Level {item.level}
					</span>
					<span className="truncate">
						{item.kodeKelas.split("|")[0]?.trim()}
					</span>
					{saatIni && (
						<span className="bg-primary text-primary-foreground rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wide uppercase">
							Level saat ini
						</span>
					)}
					{penanda === "berikutnya" && (
						<span className="rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-bold tracking-wide text-amber-950 uppercase">
							Level berikutnya
						</span>
					)}
				</div>
				<p className="text-muted-foreground mt-0.5 text-xs">
					{item.jumlahSesi} sesi · {rentangTanggal(item)}
				</p>
			</div>

			<div className="flex shrink-0 items-center gap-3">
				<span
					className="flex items-center gap-1.5 text-sm font-semibold"
					title="Jumlah murid yang terdaftar di level ini"
				>
					<Users className="text-muted-foreground h-4 w-4" aria-hidden="true" />
					{item.jumlahMurid}
					<span className="text-muted-foreground text-xs font-normal">
						murid
					</span>
				</span>
				{!saatIni && (
					<Link
						href={`/admin/kelas/detail/${item.id}`}
						onClick={(e) => {
							// Tautan di dalam judul bagian: jangan ikut melipat/membuka bagian
							e.stopPropagation();
							onNavigate?.();
						}}
						className="text-primary hover:text-primary/80 flex items-center text-xs font-medium"
						aria-label={`Lihat detail ${item.kodeKelas}`}
					>
						Detail
						<ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
					</Link>
				)}
				{denganPembayaran && (
					<ChevronDown
						className="text-muted-foreground h-4 w-4 transition-transform group-open:rotate-180"
						aria-hidden="true"
					/>
				)}
			</div>
		</div>
	);

	if (!denganPembayaran) return <li>{kepala}</li>;

	// Terbuka secara default; bisa dilipat dengan mengklik judul level.
	return (
		<li className={cn(saatIni && "bg-primary/5")}>
			<details open className="group">
				<summary className="cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
					{kepala}
				</summary>
				<div className="border-t px-3 py-4">
					<RingkasanTagihanKelas kelasId={item.id} />
				</div>
			</details>
		</li>
	);
}

/**
 * Riwayat level sebuah kelas: tiap level beserta jumlah muridnya, dan (bila
 * diminta) ringkasan pembayaran SPP, Buku, dan Registrasi yang langsung terbuka,
 * tanpa daftar "perjalanan kelas" terpisah.
 *
 * - Mode drawer (kartu kelas): level-level sebelumnya, tidak menampilkan apa pun
 *   untuk kelas yang belum pernah naik level.
 * - Mode halaman (`saatIni` diisi): SELURUH level dari level 1 sampai level saat ini
 *   (dan level berikutnya yang sudah disiapkan), semuanya terbuka.
 */
export function RiwayatLevelKelas({
	sebelumnya,
	berikutnya = [],
	saatIni,
	onNavigate,
	variant = "drawer",
	tampilkanPembayaran,
}: RiwayatLevelKelasProps) {
	const modeLengkap = saatIni !== undefined;
	if (!modeLengkap && sebelumnya.length === 0 && berikutnya.length === 0)
		return null;

	const denganPembayaran = tampilkanPembayaran ?? modeLengkap;
	const halaman = variant === "halaman";
	const selanjutnya = berikutnya[0];

	const barisLengkap: { item: RiwayatLevelItem; penanda: Penanda }[] = [
		...sebelumnya.map((item) => ({ item, penanda: "sebelumnya" as const })),
		...(saatIni ? [{ item: saatIni, penanda: "saatIni" as const }] : []),
		...berikutnya.map((item) => ({ item, penanda: "berikutnya" as const })),
	];

	const daftarBaris = modeLengkap
		? barisLengkap
		: sebelumnya.map((item) => ({ item, penanda: "sebelumnya" as const }));

	const judul = modeLengkap ? "Riwayat Level & Pembayaran" : "Riwayat Level";
	const subjudul = modeLengkap
		? `${barisLengkap.length} level · rincian pembayaran tiap level terbuka`
		: sebelumnya.length > 0
			? `${sebelumnya.length} level sebelumnya di kelas ini`
			: "Belum ada level yang selesai";

	// Keterangan level berikutnya hanya untuk mode drawer; di mode lengkap ia sudah
	// menjadi bagian tersendiri.
	const tampilKeterangan = !modeLengkap && !!selanjutnya;

	return (
		<section
			aria-label="Riwayat level"
			className={cn(
				"rounded-xl border",
				halaman ? "bg-card text-card-foreground shadow-sm" : "bg-muted/30",
			)}
		>
			<div
				className={cn(
					"flex items-center gap-3",
					halaman ? "p-6 pb-4" : "px-3 pt-3",
				)}
			>
				<div className="bg-primary/10 text-primary flex h-9 w-9 shrink-0 items-center justify-center rounded-lg">
					<History className="h-4 w-4" aria-hidden="true" />
				</div>
				<div>
					<h3 className="leading-none font-semibold tracking-tight">{judul}</h3>
					<p className="text-muted-foreground mt-1.5 text-xs sm:text-sm">
						{subjudul}
					</p>
				</div>
			</div>

			{daftarBaris.length > 0 && (
				<ul
					className={cn(
						"bg-background/60 divide-y overflow-hidden rounded-lg border",
						halaman ? "mx-6 mb-6" : "mx-3 mt-3",
						!tampilKeterangan && !halaman && "mb-3",
					)}
				>
					{daftarBaris.map(({ item, penanda }) => (
						<BarisLevel
							key={item.id}
							item={item}
							penanda={penanda}
							onNavigate={onNavigate}
							denganPembayaran={denganPembayaran}
						/>
					))}
				</ul>
			)}

			{tampilKeterangan && selanjutnya && (
				<div
					className={cn(
						"border-primary/30 bg-primary/5 rounded-lg border border-dashed p-3 text-xs sm:text-sm",
						"mx-3 mt-3 mb-3",
					)}
				>
					<span className="font-semibold">
						Level berikutnya sudah disiapkan:{" "}
					</span>
					<span>
						{selanjutnya.kodeKelas.split("|")[0]?.trim()} (
						{selanjutnya.jumlahMurid} murid).
					</span>{" "}
					<span className="text-muted-foreground">
						Kartu ini otomatis berganti ke level tersebut setelah sesi ke-24
						selesai.
					</span>
				</div>
			)}
		</section>
	);
}

/**
 * Versi halaman detail: mengambil seluruh level cohort lalu menampilkan SEMUA level
 * (level 1 sampai level saat ini, plus level berikutnya yang sudah disiapkan),
 * masing-masing dengan ringkasan pembayarannya terbuka.
 */
export function RiwayatLevelDetail({
	cohortId,
	kelasId,
}: {
	cohortId: string | undefined;
	kelasId: string;
}) {
	const { data, isLoading } = api.kelas.getKelasHistory.useQuery(
		{ cohortId: cohortId ?? "" },
		{ enabled: !!cohortId },
	);

	if (!cohortId || isLoading) {
		return <Skeleton className="h-28 w-full rounded-xl" />;
	}

	const { sebelumnya, saatIni, berikutnya } = bagiRiwayatDariDaftar(
		data ?? [],
		kelasId,
	);
	if (!saatIni) return null;

	return (
		<RiwayatLevelKelas
			variant="halaman"
			sebelumnya={sebelumnya}
			saatIni={saatIni}
			berikutnya={berikutnya}
		/>
	);
}
