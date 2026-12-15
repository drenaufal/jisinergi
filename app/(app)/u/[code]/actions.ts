"use server";

import { revalidatePath } from "next/cache";
import { actionUser } from "@/lib/auth/session";
import { formError, type FormState } from "@/lib/form";
import { getT } from "@/lib/i18n/server";
import { ENTITIES, isFinanceKind, type FinanceKind } from "@/lib/finance/entities";
import { scopeOf } from "@/lib/finance/access";
import { FinanceRuleError, deleteActualLine, deleteFinanceRecord, markCapitalReturned, saveFinanceRecord } from "@/lib/finance/records";
import { bpToField, ownersSchema, readOwnerRows } from "@/lib/finance/ownership";
import { UnitRuleError, replaceUnitOwners, setSchoolMonthlyFee } from "@/lib/finance/units";
import { saveDividendTaken, setLeagueFinished } from "@/lib/finance/dividend";
import { auditText, recordAudit } from "@/lib/audit";

/* Every action re-checks who is asking: the page that rendered the button is not trusted. */

/** Pages are rendered on demand, so a change only has to drop the client-side cache. */
function refresh() {
  revalidatePath("/", "layout");
}

export async function saveMonthlyFee(unitId: string, _prev: FormState, data: FormData): Promise<FormState> {
  const actor = await actionUser("input");
  const t = await getT();
  const fee = Number(data.get("monthlyFee"));
  try {
    await setSchoolMonthlyFee(t, scopeOf(actor), unitId, fee);
  } catch (error) {
    if (error instanceof UnitRuleError) return { error: error.message };
    throw error;
  }
  await recordAudit({
    actorId: actor.id, actorName: actor.name, actorRole: actor.role,
    action: "finance.school.monthly_fee", entityType: "business_unit", entityId: unitId,
    summary: auditText("Tarif iuran bulanan diubah menjadi Rp{fee}", { fee: fee.toLocaleString("id-ID") }),
    after: { monthlyFee: fee },
  });
  refresh();
  return {};
}

/** Create (id = null) or update one row of any kind. */
export async function saveRecord(kind: FinanceKind, id: string | null, _prev: FormState, formData: FormData): Promise<FormState> {
  const t = await getT();
  if (!isFinanceKind(kind)) return { error: t("Jenis data tidak dikenal.") };
  const user = await actionUser("input");
  const scope = scopeOf(user);

  const parsed = ENTITIES[kind].schema(t).safeParse(Object.fromEntries(formData));
  if (!parsed.success) return formError(t, parsed.error, formData);

  const unitField = formData.get("businessUnitId");
  try {
    await saveFinanceRecord({
      t,
      actor: user,
      scope,
      kind,
      id,
      requestedUnitId: typeof unitField === "string" && unitField ? unitField : null,
      values: parsed.data,
    });
  } catch (error) {
    if (error instanceof FinanceRuleError) return formError(t, error.fieldErrors, formData, error.message);
    throw error;
  }
  refresh();
  return undefined;
}

export type DeleteResult = { error?: string } | undefined;

export async function deleteRecord(kind: FinanceKind, id: string): Promise<DeleteResult> {
  const t = await getT();
  if (!isFinanceKind(kind)) return { error: t("Jenis data tidak dikenal.") };
  const user = await actionUser("delete");
  const scope = scopeOf(user);
  try {
    await deleteFinanceRecord({ t, actor: user, scope, kind, id });
  } catch (error) {
    if (error instanceof FinanceRuleError) return { error: error.message };
    throw error;
  }
  refresh();
  return undefined;
}

export async function markReturned(id: string): Promise<DeleteResult> {
  const t = await getT();
  const user = await actionUser("input");
  const scope = scopeOf(user);
  try {
    await markCapitalReturned({ t, actor: user, scope, id });
  } catch (error) {
    if (error instanceof FinanceRuleError) return { error: error.message };
    throw error;
  }
  refresh();
  return undefined;
}

/**
 * Owner only: how much of their dividend share each owner has taken. The form posts one `ownerId` / `taken` pair per owner;
 * for a Liga the amount is either 0 or the whole share (the page offers a checkbox, not a field).
 */
export async function saveDividendTakenAction(unitId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const t = await getT();
  const actor = await actionUser("units:manage");
  const ids = formData.getAll("ownerId").map(String);
  const amounts = formData.getAll("taken").map((v) => String(v).replace(/\D/g, ""));
  const posted = new Map(ids.map((id, i) => [id, amounts[i] === "" || amounts[i] === undefined ? 0 : Number(amounts[i])]));

  try {
    const { unit, changes } = await saveDividendTaken(t, unitId, posted);
    for (const c of changes) {
      await recordAudit({
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        action: "finance.dividend.taken",
        entityType: "fin_unit_owner",
        entityId: c.id,
        summary: auditText("Dividen {unit}: {owner} mengambil Rp {to} (sebelumnya Rp {from})", {
          unit: unit.name,
          owner: c.name,
          to: c.to.toLocaleString("id-ID"),
          from: c.from.toLocaleString("id-ID"),
        }),
      });
    }
  } catch (error) {
    if (error instanceof UnitRuleError) return formError(t, error.fieldErrors, formData, error.message);
    throw error;
  }
  refresh();
  return undefined;
}

/** Owner only: marks the league event finished (the Liga dividend now exists and can be taken) or opens it again. */
export async function setLeagueFinishedAction(unitId: string, finished: boolean): Promise<DeleteResult> {
  const t = await getT();
  const actor = await actionUser("units:manage");
  try {
    const { unit } = await setLeagueFinished(t, unitId, finished);
    await recordAudit({
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      action: finished ? "finance.league.finished" : "finance.league.reopened",
      entityType: "business_unit",
      entityId: unitId,
      summary: auditText(finished ? "Event liga {unit} ditandai selesai" : "Event liga {unit} dibuka kembali", { unit: unit.name }),
    });
  } catch (error) {
    if (error instanceof UnitRuleError) return { error: error.message };
    throw error;
  }
  refresh();
  return undefined;
}

/** Owner only: rewrites who owns the unit and each owner's percentage of its dividend. */
export async function saveOwnersAction(unitId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const t = await getT();
  const actor = await actionUser("units:manage");
  const parsed = ownersSchema(t).safeParse(readOwnerRows(formData));
  if (!parsed.success) return formError(t, { owners: parsed.error.issues[0]?.message ?? t("Periksa kembali isian formulir.") }, formData);

  try {
    const { unit, after } = await replaceUnitOwners(t, unitId, parsed.data);
    await recordAudit({
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      action: "finance.unit.owners",
      entityType: "business_unit",
      entityId: unitId,
      summary: auditText("Pembagian dividen {unit} diubah: {shares}", {
        unit: unit.name,
        shares: after.map((o) => `${o.name} ${bpToField(o.shareBp)}%${o.inOverview ? " (Ringkasan Owner)" : ""}`).join(" · "),
      }),
    });
  } catch (error) {
    if (error instanceof UnitRuleError) return formError(t, error.fieldErrors, formData, error.message);
    throw error;
  }
  refresh();
  return undefined;
}

/**
 * RAB Actual: removes one keterangan biaya with all its real costs. A RAB Budget line keeps existing (only its costs
 * go) unless `withBudgetLine` is set; then it is removed from RAB Budget too.
 */
export async function deleteActualLineAction(lineKey: string, withBudgetLine: boolean): Promise<DeleteResult> {
  const t = await getT();
  const user = await actionUser("delete");
  const scope = scopeOf(user);
  try {
    await deleteActualLine({ t, actor: user, scope, lineKey, withBudgetLine });
  } catch (error) {
    if (error instanceof FinanceRuleError) return { error: error.message };
    throw error;
  }
  refresh();
  return undefined;
}
