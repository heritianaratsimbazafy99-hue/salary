"use server";

import { revalidatePath } from "next/cache";
import { issueAssistedAccessTicket, reconcileAssistedAccess, requestAssistedRecovery, type AssistedAccessTicket } from "@/lib/employees/assisted-access";
export type AssistedOperatorResult = { error?: string; success?: string; notice?: string; issued?: AssistedAccessTicket; displayedAt?: number };
const text = (data: FormData, field: string) => typeof data.get(field) === "string" ? data.get(field) as string : "";

function refreshAccess(employeeId: string) {
  revalidatePath(`/manager/employees/${employeeId}/access`);
  revalidatePath(`/hr/employees/${employeeId}/access`);
}
export async function issueAccessAction(_previous: AssistedOperatorResult, data: FormData): Promise<AssistedOperatorResult> {
  try {
    const issued = await issueAssistedAccessTicket({ employeeId: text(data, "employeeId"), phone: text(data, "phone"),
      verificationMethod: text(data, "verificationMethod"), reason: text(data, "reason"), purpose: text(data, "purpose"),
      identityVerified: data.get("identityVerified") === "yes", possessionVerified: data.get("possessionVerified") === "yes", personalNumber: data.get("personalNumber") === "yes" });
    refreshAccess(text(data, "employeeId"));
    return { issued, displayedAt: Date.now() };
  } catch (error) { return { error: error instanceof Error ? error.message : "Émission impossible." }; }
}
export async function requestRecoveryAction(_previous: AssistedOperatorResult, data: FormData): Promise<AssistedOperatorResult> {
  try { await requestAssistedRecovery(text(data, "employeeId"), text(data, "reason")); refreshAccess(text(data, "employeeId")); return { success: "Demande transmise aux RH. Aucun accès n’a été réinitialisé." }; }
  catch { return { error: "Impossible de transmettre la demande." }; }
}
export async function reconcileAccessAction(_previous: AssistedOperatorResult, data: FormData): Promise<AssistedOperatorResult> {
  try {
    const result = await reconcileAssistedAccess(text(data, "attemptId"), text(data, "employeeId")); refreshAccess(text(data, "employeeId"));
    if (result === "completed") return { success: "Configuration vérifiée et finalisée." };
    if (result === "not_applied") return { notice: "La tentative a été clôturée sans modification Auth. Le compte reste bloqué. Vous pouvez préparer un nouveau ticket ; aucune activation n’a été effectuée." };
    return { notice: "Le résultat Auth n’est pas confirmé. Le compte reste bloqué ; aucune mutation Auth n’a été relancée. Aucune réémission n’est autorisée tant que le résultat reste incertain." };
  } catch { return { error: "Réconciliation impossible. Le compte reste bloqué ; ne relancez pas la configuration Auth." }; }
}
