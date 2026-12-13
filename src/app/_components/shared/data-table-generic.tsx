"use client";

import {
	type ColumnDef,
	type ColumnFiltersState,
	flexRender,
	getCoreRowModel,
	getFacetedRowModel,
	getFacetedUniqueValues,
	getFilteredRowModel,
	getPaginationRowModel,
	getSortedRowModel,
	type SortingState,
	useReactTable,
	type VisibilityState,
} from "@tanstack/react-table";
import {
	ChevronDown,
	ChevronLeft,
	ChevronRight,
	ChevronsLeft,
	ChevronsRight,
	LayoutIcon,
	Loader2,
} from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@/components/ui/table";

// Tipe props yang generik
interface DataTableProps<TData, TValue> {
	columns: ColumnDef<TData, TValue>[];
	data: TData[];
	filterColumnId?: string;
	filterColumnPlaceholder?: string;
	toolbar?: (table: ReturnType<typeof useReactTable<TData>>) => React.ReactNode;
	isLoading?: boolean;
	/**
	 * "table" (default): tabel klasik seperti semula — dipakai di Sheet Kelola Kelas.
	 * "card": setiap baris dirender sebagai kartu tersendiri (rounded, border, shadow) —
	 * dipakai khusus di halaman Detail Kelas supaya lebih nyaman dibaca & tidak nabrak di HP.
	 */
	variant?: "table" | "card" | "list";
	/**
	 * Pesan saat data kosong, hanya dipakai variant "list" (default: "Belum ada data.").
	 * Variant "list" = daftar datar bersekat tanpa kartu/bayangan per baris, cocok di
	 * dalam kartu bagian Detail Kelas. Variant "card" dan "table" TIDAK berubah.
	 */
	emptyMessage?: string;
	/** Jumlah baris per halaman di awal. Default 50. */
	defaultPageSize?: number;
}

export function DataTable<TData, TValue>({
	columns,
	data,
	// filterColumnId,
	// filterColumnPlaceholder,
	toolbar,
	isLoading,
	variant = "table",
	emptyMessage,
	defaultPageSize = 50,
}: DataTableProps<TData, TValue>) {
	const [rowSelection, setRowSelection] = React.useState({});
	const [columnVisibility, setColumnVisibility] =
		React.useState<VisibilityState>({
			// keterangan: false,
			// "dibuat pada": false,
		});
	const [columnFilters, setColumnFilters] = React.useState<ColumnFiltersState>(
		[],
	);
	const [sorting, setSorting] = React.useState<SortingState>([]);
	const [pagination, setPagination] = React.useState({
		pageIndex: 0,
		pageSize: defaultPageSize,
	});

	const table = useReactTable({
		data,
		columns,
		// pageCount,
		state: {
			sorting,
			columnVisibility,
			rowSelection,
			columnFilters,
			pagination,
		},
		enableRowSelection: true,
		onRowSelectionChange: setRowSelection,
		onSortingChange: setSorting,
		onColumnFiltersChange: setColumnFilters,
		onColumnVisibilityChange: setColumnVisibility,
		onPaginationChange: setPagination,
		// onPaginationChange: onPaginationChange, // Berikan handler dari props
		// manualPagination: true,
		getCoreRowModel: getCoreRowModel(),
		getFilteredRowModel: getFilteredRowModel(),
		getPaginationRowModel: getPaginationRowModel(),
		getSortedRowModel: getSortedRowModel(),
		getFacetedRowModel: getFacetedRowModel(),
		getFacetedUniqueValues: getFacetedUniqueValues(),
	});

	return (
		<div className="w-full flex-col justify-start gap-6">
			<div
				className={`flex items-center justify-between ${variant === "list" ? "gap-2 pb-3" : "py-4"}`}
			>
				<div className="sr-only">Search</div>
				{/* TOOLBAR */}
				{toolbar && <div className="flex-1">{toolbar(table)}</div>}

				{/* CUSTOMIZE COLUMNS */}
				<div className="flex items-center gap-2">
					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<Button
								variant={variant === "list" ? "ghost" : "outline"}
								size="sm"
								className={
									variant === "list" ? "text-muted-foreground" : undefined
								}
							>
								<LayoutIcon />
								<span className="hidden lg:inline">
									{variant === "list" ? "Atur kolom" : "Customize Columns"}
								</span>
								<span className="lg:hidden">
									{variant === "list" ? "Kolom" : "Columns"}
								</span>
								<ChevronDown />
							</Button>
						</DropdownMenuTrigger>
						<DropdownMenuContent align="start" className="min-w-32 lg:w-48">
							{table
								.getAllColumns()
								.filter(
									(column) =>
										typeof column.accessorFn !== "undefined" &&
										column.getCanHide(),
								)
								.map((column) => {
									return (
										<DropdownMenuCheckboxItem
											key={column.id}
											className="capitalize"
											checked={column.getIsVisible()}
											onCheckedChange={(value) =>
												column.toggleVisibility(!!value)
											}
										>
											{column.id}
										</DropdownMenuCheckboxItem>
									);
								})}
						</DropdownMenuContent>
					</DropdownMenu>
				</div>
			</div>

			{variant === "list" ? (
				/* ── Daftar datar bersekat — Detail Kelas (Murid & Guru) ───────────── */
				<div className="relative overflow-hidden rounded-lg border">
					{isLoading && (
						<div className="bg-background/50 absolute inset-0 z-10 flex items-center justify-center backdrop-blur-[1px]">
							<div className="bg-background/80 flex items-center gap-2 rounded-full border px-4 py-2 shadow-sm">
								<Loader2 className="text-primary h-4 w-4 animate-spin" />
								<span className="text-muted-foreground text-xs font-medium">
									Memuat data...
								</span>
							</div>
						</div>
					)}

					{table.getHeaderGroups().map((headerGroup) => (
						<div
							key={headerGroup.id}
							className="bg-muted/40 text-muted-foreground hidden gap-3 border-b px-4 py-2 text-xs font-medium tracking-wide uppercase md:flex"
						>
							{headerGroup.headers.map((header) => {
								const isNarrow = ["select", "number", "actions"].includes(
									header.column.id,
								);
								return (
									<div
										key={header.id}
										className={isNarrow ? "w-10 shrink-0" : "min-w-0 flex-1"}
									>
										{header.isPlaceholder
											? null
											: flexRender(
													header.column.columnDef.header,
													header.getContext(),
												)}
									</div>
								);
							})}
						</div>
					))}

					{table.getRowModel().rows?.length ? (
						<div className="divide-y">
							{table.getRowModel().rows.map((row) => (
								<div
									key={row.id}
									data-state={row.getIsSelected() && "selected"}
									className="hover:bg-muted/40 data-[state=selected]:bg-primary/5 flex min-w-0 max-w-full flex-col gap-2 px-4 py-3 transition-colors md:flex-row md:items-center md:gap-3"
								>
									{row.getVisibleCells().map((cell) => {
										const isNarrow = ["select", "number", "actions"].includes(
											cell.column.id,
										);
										return (
											<div
												key={cell.id}
												className={
													isNarrow
														? "flex shrink-0 items-center md:w-10"
														: "min-w-0 flex-1 overflow-hidden text-sm [&_button]:h-auto [&_button]:max-w-full [&>*]:min-w-0"
												}
											>
												{flexRender(
													cell.column.columnDef.cell,
													cell.getContext(),
												)}
											</div>
										);
									})}
								</div>
							))}
						</div>
					) : (
						<div className="text-muted-foreground px-4 py-10 text-center text-sm">
							{emptyMessage ?? "Belum ada data."}
						</div>
					)}
				</div>
			) : variant === "card" ? (
				/* ── Daftar baris bergaya CARD — khusus Detail Kelas ─────────────── */
				<div className="relative">
					{isLoading && (
						<div className="bg-background/50 absolute inset-0 z-10 flex items-center justify-center backdrop-blur-[1px]">
							<div className="bg-background/80 flex items-center gap-2 rounded-full border px-4 py-2 shadow-sm">
								<Loader2 className="text-primary h-4 w-4 animate-spin" />
								<span className="text-muted-foreground text-xs font-medium">
									Memuat data...
								</span>
							</div>
						</div>
					)}

					<div className="flex flex-col gap-3">
						{/* Header label — hanya tampil di layar lebih lebar (md ke atas) */}
						{table.getHeaderGroups().map((headerGroup) => (
							<div
								key={headerGroup.id}
								className="text-muted-foreground hidden gap-3 px-4 text-xs font-medium uppercase tracking-wide md:flex"
							>
								{headerGroup.headers.map((header) => {
									const isNarrow = ["select", "number", "actions"].includes(
										header.column.id,
									);
									return (
										<div
											key={header.id}
											className={isNarrow ? "w-10 shrink-0" : "min-w-0 flex-1"}
										>
											{header.isPlaceholder
												? null
												: flexRender(
														header.column.columnDef.header,
														header.getContext(),
													)}
										</div>
									);
								})}
							</div>
						))}

						{table.getRowModel().rows?.length ? (
							table.getRowModel().rows.map((row) => (
								<div
									key={row.id}
									data-state={row.getIsSelected() && "selected"}
									className="hover:border-l-primary/60 flex min-w-0 max-w-full flex-col gap-3 overflow-hidden rounded-xl border border-l-4 border-l-transparent bg-background p-4 shadow-sm transition-colors hover:bg-muted/40 data-[state=selected]:border-l-primary data-[state=selected]:bg-primary/5 md:flex-row md:items-center md:gap-3"
								>
									{row.getVisibleCells().map((cell) => {
										const isNarrow = ["select", "number", "actions"].includes(
											cell.column.id,
										);
										return (
											<div
												key={cell.id}
												className={
													isNarrow
														? "flex shrink-0 items-center md:w-10"
														: "min-w-0 flex-1 overflow-hidden text-sm [&_button]:h-auto [&_button]:max-w-full [&>*]:min-w-0"
												}
											>
												{flexRender(
													cell.column.columnDef.cell,
													cell.getContext(),
												)}
											</div>
										);
									})}
								</div>
							))
						) : (
							<div className="text-muted-foreground rounded-xl border border-dashed p-8 text-center text-sm">
								No results.
							</div>
						)}
					</div>
				</div>
			) : (
				/* ── Tabel klasik (default) — dipakai di Sheet Kelola Kelas ──────── */
				<div className="relative overflow-hidden rounded-lg border">
					{isLoading && (
						<div className="bg-background/50 absolute inset-0 z-10 flex items-center justify-center backdrop-blur-[1px]">
							<div className="bg-background/80 flex items-center gap-2 rounded-full border px-4 py-2 shadow-sm">
								<Loader2 className="text-primary h-4 w-4 animate-spin" />
								<span className="text-muted-foreground text-xs font-medium">
									Memuat data...
								</span>
							</div>
						</div>
					)}

					<div className="overflow-x-auto rounded-lg border">
						<Table>
							<TableHeader className="bg-muted sticky top-0 z-10">
								{table.getHeaderGroups().map((headerGroup) => (
									<TableRow key={headerGroup.id}>
										{headerGroup.headers.map((header) => {
											return (
												<TableHead key={header.id} colSpan={header.colSpan}>
													{header.isPlaceholder
														? null
														: flexRender(
																header.column.columnDef.header,
																header.getContext(),
															)}
												</TableHead>
											);
										})}
									</TableRow>
								))}
							</TableHeader>
							<TableBody className="**:data-[slot=table-cell]:first:w-8">
								{table.getRowModel().rows?.length ? (
									table.getRowModel().rows.map((row) => (
										<TableRow
											key={row.id}
											data-state={row.getIsSelected() && "selected"}
										>
											{row.getVisibleCells().map((cell) => (
												<TableCell key={cell.id}>
													{flexRender(
														cell.column.columnDef.cell,
														cell.getContext(),
													)}
												</TableCell>
											))}
										</TableRow>
									))
								) : (
									<TableRow>
										<TableCell
											colSpan={columns.length}
											className="h-24 text-center"
										>
											No results.
										</TableCell>
									</TableRow>
								)}
							</TableBody>
						</Table>
					</div>
				</div>
			)}

			{/* <PaginationControls /> */}
			<div className="flex items-center justify-between p-4">
				<div className="text-muted-foreground hidden flex-1 text-sm lg:flex">
					{table.getFilteredSelectedRowModel().rows.length} of{" "}
					{table.getFilteredRowModel().rows.length} row(s) selected.
				</div>
				<div className="flex w-full items-center gap-8 lg:w-fit">
					<div className="hidden items-center gap-2 lg:flex">
						<Label htmlFor="rows-per-page" className="text-sm font-medium">
							Rows per page
						</Label>
						<Select
							value={`${table.getState().pagination.pageSize}`}
							onValueChange={(value) => {
								table.setPageSize(Number(value));
							}}
							// onValueChange={(value) => {
							//   onPaginationChange({
							//     pageIndex: 0,
							//     pageSize: Number(value),
							//   });
							// }}
						>
							<SelectTrigger size="sm" className="w-20" id="rows-per-page">
								<SelectValue
									placeholder={table.getState().pagination.pageSize}
								/>
							</SelectTrigger>
							<SelectContent side="top">
								{[10, 20, 30, 40, 50, 100].map((pageSize) => (
									<SelectItem key={pageSize} value={`${pageSize}`}>
										{pageSize}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>
					<div className="flex w-fit items-center justify-center text-sm font-medium">
						Page {table.getState().pagination.pageIndex + 1} of{" "}
						{table.getPageCount()}
					</div>
					<div className="ml-auto flex items-center gap-2 lg:ml-0">
						<Button
							variant="outline"
							className="hidden h-8 w-8 p-0 lg:flex"
							onClick={() => table.setPageIndex(0)}
							disabled={!table.getCanPreviousPage()}
						>
							<span className="sr-only">Go to first page</span>
							<ChevronsLeft />
						</Button>
						<Button
							variant="outline"
							className="size-8"
							size="icon"
							onClick={() => table.previousPage()}
							disabled={!table.getCanPreviousPage()}
						>
							<span className="sr-only">Go to previous page</span>
							<ChevronLeft />
						</Button>
						<Button
							variant="outline"
							className="size-8"
							size="icon"
							onClick={() => table.nextPage()}
							disabled={!table.getCanNextPage()}
						>
							<span className="sr-only">Go to next page</span>
							<ChevronRight />
						</Button>
						<Button
							variant="outline"
							className="hidden size-8 lg:flex"
							size="icon"
							onClick={() => table.setPageIndex(table.getPageCount() - 1)}
							disabled={!table.getCanNextPage()}
						>
							<span className="sr-only">Go to last page</span>
							<ChevronsRight />
						</Button>
					</div>
				</div>
			</div>
		</div>
	);
}
