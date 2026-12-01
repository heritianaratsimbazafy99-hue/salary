"use server";

import { redirect } from "next/navigation";
import { employeeAccessIp, EMPLOYEE_ACCESS_ERROR, loginEmployeeWithPassword, setEmployeePasswordWithTicket, validEmployeePassword } from "@/lib/auth/employee-password";

export type EmployeePasswordFormState = { error?: string; success?: string; identifier?: string; requiresAssistance?: boolean };
const value = (data: FormData, key: string) => typeof data.get(key) === "string" ? data.get(key) as string : "";

export async function employeePasswordLogin(_previous: EmployeePasswordFormState, data: FormData): Promise<EmployeePasswordFormState> {
  let success = false;
  try { success = await loginEmployeeWithPassword({ identifier: value(data, "identifier"), password: value(data, "password"), ip: await employeeAccessIp() }); } catch { /* Generic public failure. */ }
  if (success) redirect("/employee/payslips");
  return { error: EMPLOYEE_ACCESS_ERROR };
}

export async function employeeChoosePassword(_previous: EmployeePasswordFormState, data: FormData): Promise<EmployeePasswordFormState> {
  const password = value(data, "password");
  if (!validEmployeePassword(password) || password !== value(data, "confirmation")) return { error: "Choisissez au moins 15 caractères et saisissez le même mot de passe dans les deux champs. Si votre phrase est très longue ou contient beaucoup d’accents ou d’emoji, raccourcissez-la." };
  try {
    const result = await setEmployeePasswordWithTicket({ identifier: value(data, "identifier"), ticket: value(data, "ticket").trim(), password, ip: await employeeAccessIp() });
    if (result === "success") return { success: "Votre mot de passe est enregistré. Connectez-vous avec votre identifiant salarié.", identifier: value(data, "identifier").trim().toUpperCase() };
    if (result === "indeterminate") return { error: "La vérification de votre accès doit être terminée par les RH. Ne réutilisez pas ce lien et contactez votre agence.", requiresAssistance: true };
  } catch { /* Never expose an identifier, phone or upstream Auth error. */ }
  return { error: EMPLOYEE_ACCESS_ERROR };
}
