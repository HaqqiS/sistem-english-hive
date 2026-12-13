import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface BagianDetailProps {
	ikon: LucideIcon;
	judul: string;
	/** Satu kalimat singkat di bawah judul. */
	deskripsi?: string;
	/** Jumlah item di bagian ini (ditampilkan sebagai lencana di samping judul). */
	jumlah?: number;
	/** Tombol aksi di sisi kanan judul (di HP turun ke bawah judul). */
	aksi?: ReactNode;
	children: ReactNode;
	className?: string;
}

/**
 * Pola satu kartu untuk setiap bagian di halaman Detail Kelas (Murid, Guru, Jadwal)
 * supaya tampil seragam: ikon + judul + jumlah + deskripsi, tombol aksi di kanan,
 * lalu isi di bawahnya. Sama dengan gaya kartu "Riwayat Level".
 */
export function BagianDetail({
	ikon: Ikon,
	judul,
	deskripsi,
	jumlah,
	aksi,
	children,
	className,
}: BagianDetailProps) {
	return (
		<section
			className={cn(
				"bg-card text-card-foreground rounded-xl border shadow-sm",
				className,
			)}
		>
			<div className="flex flex-wrap items-start justify-between gap-3 p-4 pb-3 sm:p-6 sm:pb-4">
				<div className="flex min-w-0 items-center gap-3">
					<div className="bg-primary/10 text-primary flex h-9 w-9 shrink-0 items-center justify-center rounded-lg">
						<Ikon className="h-4 w-4" aria-hidden="true" />
					</div>
					<div className="min-w-0">
						<h2 className="flex items-center gap-2 leading-none font-semibold tracking-tight">
							{judul}
							{jumlah !== undefined && (
								<span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-xs font-medium tabular-nums">
									{jumlah}
								</span>
							)}
						</h2>
						{deskripsi && (
							<p className="text-muted-foreground mt-1.5 text-xs sm:text-sm">
								{deskripsi}
							</p>
						)}
					</div>
				</div>
				{aksi && (
					<div className="flex shrink-0 flex-wrap items-center gap-2">
						{aksi}
					</div>
				)}
			</div>
			<div className="px-4 pb-4 sm:px-6 sm:pb-6">{children}</div>
		</section>
	);
}
