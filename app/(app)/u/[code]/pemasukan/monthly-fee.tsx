"use client";

import { useActionState, useState } from "react";
import { MoneyInput } from "@/components/finance/money-input";
import { Button } from "@/components/ui/button";
import { saveMonthlyFee } from "../actions";

export function MonthlyFeeForm({ unitId, fee }: { unitId: string; fee: number | null }) {
  const [state, submit, pending] = useActionState(saveMonthlyFee.bind(null, unitId), undefined);
  const [amount, setAmount] = useState(fee ?? 0);
  const changed = amount !== fee;

  return (
    <form action={submit} className="flex flex-wrap items-center gap-2 text-sm">
      {/* <label htmlFor="monthlyFee" className="font-medium">Tarif iuran bulanan</label>
      <div className="w-44 max-w-full">
        <MoneyInput id="monthlyFee" name="monthlyFee" required defaultValue={fee} placeholder="Belum diatur"
          disabled={pending} invalid={!!state?.error} onValueChange={setAmount} />
      </div>
      <Button type="submit" disabled={pending || !changed || !amount}>
        {pending ? "Menyimpan…" : "Simpan tarif"}
      </Button>
      <span role="status" className="text-xs">
        {pending ? null : state?.error || (state && !changed ? "Tarif tersimpan." : null)}
      </span> */}
    </form>
  );
}
