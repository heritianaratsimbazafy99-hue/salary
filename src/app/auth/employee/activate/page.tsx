import type { Metadata } from "next";
import { ActivationForm } from "../ActivationForm";

export const metadata: Metadata = { title: "Choisir mon mot de passe", referrer: "no-referrer" };

export default function EmployeeActivationPage() {
  return <><h1 className="mt-7 font-display text-2xl font-bold">Choisir mon mot de passe</h1><p className="mt-3 text-sm leading-6 text-muted-foreground">Ouvrez le lien individuel transmis par les RH. Il est valable 2 heures et utilisable une seule fois. Vous seul choisissez votre mot de passe.</p><ActivationForm /></>;
}
