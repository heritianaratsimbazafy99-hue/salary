import type { Metadata } from "next";
import { LoginModeSwitch } from "@/components/auth/LoginModeSwitch";
import { PRODUCT_NAME } from "@/lib/brand/brand";
import { PasswordForm } from "../PasswordForm";

export const metadata: Metadata = { title: "Connexion par identifiant" };

export default function EmployeeLoginPage() {
  return <><h1 className="mt-7 font-display text-2xl font-bold">Connexion à {PRODUCT_NAME}</h1><LoginModeSwitch current="password" /><p className="mt-4 text-sm leading-6 text-muted-foreground">Utilisez l’identifiant remis par votre agence pour consulter votre espace personnel.</p><PasswordForm /></>;
}
