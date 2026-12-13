import { CalendarClock, Clock, MapPin } from "lucide-react";
import {
	type JadwalKelasItem,
	labelHari,
	rentangJam,
	urutkanJadwal,
} from "@/lib/jadwal-kelas";
import { BagianDetail } from "./bagian-detail";

type JadwalDenganRuang = JadwalKelasItem & {
	ruang?: { namaRuang: string } | null;
};

/**
 * Bagian "Jadwal Kelas": kotak-kotak ringkas (hari, jam, ruang), diurutkan
 * Senin sampai Minggu.
 */
export function JadwalKelasBagian({
	jadwal,
}: {
	jadwal: JadwalDenganRuang[] | undefined;
}) {
	const daftar = urutkanJadwal(jadwal ?? []);

	return (
		<BagianDetail
			ikon={CalendarClock}
			judul="Jadwal Kelas"
			deskripsi="Hari, jam, dan ruang kelas."
			jumlah={daftar.length}
		>
			{daftar.length > 0 ? (
				<ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
					{daftar.map((j) => (
						<li
							key={j.id}
							className="bg-muted/30 flex flex-col gap-1.5 rounded-lg border p-3"
						>
							<div className="text-sm font-semibold">{labelHari(j.hari)}</div>
							<div className="text-primary flex items-center gap-1.5 text-sm font-medium tabular-nums">
								<Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
								{rentangJam(j)}
							</div>
							{j.ruang && (
								<div className="text-muted-foreground flex items-center gap-1.5 text-xs">
									<MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
									<span className="truncate">{j.ruang.namaRuang}</span>
								</div>
							)}
						</li>
					))}
				</ul>
			) : (
				<div className="text-muted-foreground rounded-lg border border-dashed px-4 py-8 text-center text-sm">
					Belum ada jadwal diatur.
				</div>
			)}
		</BagianDetail>
	);
}
