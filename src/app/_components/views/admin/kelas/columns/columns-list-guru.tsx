"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { ArrowUpDown, EllipsisVertical } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type { TypeHistoryGuruKelasByKelasId } from "@/types/historyGuruKelas.type";
import { formatDateWITA } from "@/utils/dateUtils";

export const columns = ({
	onEditClick,
	onDeleteClick,
	onToggleStatus,
}: {
	onEditClick: (item: TypeHistoryGuruKelasByKelasId) => void;
	onDeleteClick: (id: string, namaGuru: string) => void;
	onToggleStatus: (
		id: string,
		currentStatus: "ACTIVE" | "INACTIVE",
		namaGuru: string,
	) => void;
}): ColumnDef<TypeHistoryGuruKelasByKelasId>[] => [
	{
		// Nama + peran dalam satu sel (dulu dua kolom terpisah)
		id: "namaGuru",
		header: "Guru",
		cell: ({ row }) => {
			const utama = row.original.peran === "UTAMA";
			return (
				<div className="min-w-0">
					<Button
						variant="link"
						className="text-foreground h-auto min-w-0 w-fit justify-start px-0 text-left text-sm font-semibold whitespace-normal break-words"
						onClick={() => onEditClick(row.original)}
					>
						{row.original.guru.name}
					</Button>
					<div className="text-muted-foreground mt-0.5 flex items-center gap-1.5 text-xs">
						<span
							aria-hidden="true"
							className={cn(
								"h-1.5 w-1.5 rounded-full",
								utama ? "bg-primary" : "bg-amber-500",
							)}
						/>
						{utama ? "Guru" : "Guru Asisting"}
					</div>
				</div>
			);
		},
		enableHiding: false,
	},

	{
		// Tanggal mulai & selesai digabung menjadi satu kolom (dulu dua kolom berjudul panjang)
		id: "masaPenugasan",
		header: "Masa Penugasan",
		cell: ({ row }) => {
			const { mulaiPada, selesaiPada } = row.original;
			return (
				<div>
					<div className="text-muted-foreground text-[11px] tracking-wide uppercase md:hidden">
						Masa penugasan
					</div>
					<div className="text-sm">
						{formatDateWITA(mulaiPada)}
						<span className="text-muted-foreground mx-1.5">–</span>
						{selesaiPada ? (
							formatDateWITA(selesaiPada)
						) : (
							<span className="font-medium text-emerald-600 dark:text-emerald-400">
								Masih bertugas
							</span>
						)}
					</div>
				</div>
			);
		},
	},

	{
		accessorKey: "statusGuru",
		header: ({ column }) => (
			<Button
				variant="ghost"
				onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
				className="h-auto px-0 text-xs font-medium tracking-wide uppercase hover:bg-transparent"
			>
				Status
				<ArrowUpDown className="ml-1.5 h-3.5 w-3.5" />
			</Button>
		),
		cell: ({ row }) => {
			const aktif = row.original.statusGuru === "ACTIVE";
			// Warna lembut: "Tidak Aktif" pada riwayat bukan peringatan, jadi tidak merah
			return (
				<span
					className={cn(
						"inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium",
						aktif
							? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
							: "bg-muted text-muted-foreground",
					)}
				>
					<span
						aria-hidden="true"
						className={cn(
							"h-1.5 w-1.5 rounded-full",
							aktif ? "bg-emerald-500" : "bg-muted-foreground/50",
						)}
					/>
					{aktif ? "Aktif" : "Tidak Aktif"}
				</span>
			);
		},
	},

	{
		id: "actions",
		cell: ({ row }) => {
			return (
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<Button
							variant="ghost"
							className="data-[state=open]:bg-muted text-muted-foreground flex size-8"
							size="icon"
						>
							<EllipsisVertical />
							<span className="sr-only">Open menu</span>
						</Button>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end" className="w-32">
						<DropdownMenuItem onClick={() => onEditClick(row.original)}>
							Edit
						</DropdownMenuItem>
						<DropdownMenuItem
							onClick={() =>
								onToggleStatus(
									row.original.id,
									row.original.statusGuru,
									row.original.guru.name ?? "Guru",
								)
							}
						>
							Ubah Status
						</DropdownMenuItem>
						<DropdownMenuSeparator />
						<DropdownMenuItem
							variant="destructive"
							onClick={() =>
								onDeleteClick(row.original.id, row.original.guru.name ?? "")
							}
						>
							Delete
						</DropdownMenuItem>
					</DropdownMenuContent>
				</DropdownMenu>
			);
		},
	},
];
