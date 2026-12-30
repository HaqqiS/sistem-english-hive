"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { AddDrawer } from "@/app/_components/shared/add-drawer";
import { Button } from "@/components/ui/button";
import { Form } from "@/components/ui/form";
import { JUMLAH_PERTEMUAN_PER_BLOK } from "@/constants/pembayaran";
import { usePembayaran } from "@/hooks/usePembayaran";
import {
	clientCreatePembayaranSchema,
	type TypeClientCreatePembayaranSchema,
} from "@/types/pembayaran.type";
import PembayaranForm from "../form/pembayaran-form";

export default function TambahPembayaran() {
	const [isOpen, setIsOpen] = useState(false);

	const form = useForm<TypeClientCreatePembayaranSchema>({
		resolver: zodResolver(clientCreatePembayaranSchema),
		defaultValues: {
			pendaftaranKelasId: "",
			jumlahBayar: 0,
			jumlahPertemuan: JUMLAH_PERTEMUAN_PER_BLOK,
			metodeBayar: undefined,
			tanggalBayar: "",
			pembayaranKe: undefined,
			note: "",
		},
	});

	const { mutations } = usePembayaran({
		onSuccessCreateManual: () => {
			form.reset();
			setIsOpen(false);
		},
	});

	const onSubmit = (values: TypeClientCreatePembayaranSchema) => {
		console.log("Submitting Pembayaran:", values);
		mutations.createManual.mutate(values);
	};

	return (
		<AddDrawer
			title="Tambah Pembayaran Manual"
			description="Buat pembayaran baru untuk sebuah pendaftaran kelas."
			onSubmit={form.handleSubmit(onSubmit)}
			isPending={mutations.createManual.isPending}
			submitText="Tambah Pembayaran"
			cancelText="Batal"
			trigger={
				<Button>
					<Plus className="mr-2 h-4 w-4" />
					Tambah Pembayaran
				</Button>
			}
			isOpen={isOpen}
			onOpenChange={setIsOpen}
		>
			<Form {...form}>
				<PembayaranForm onSubmit={onSubmit} />
			</Form>
		</AddDrawer>
	);
}
