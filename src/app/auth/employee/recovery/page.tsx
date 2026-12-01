import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Mot de passe oublié" };

export default function EmployeeRecoveryPage() {
  return <><h1 className="mt-7 font-display text-2xl font-bold">Mot de passe oublié</h1><p className="mt-4 text-sm leading-7">Présentez-vous à votre agence. Le responsable transmettra votre demande aux RH, qui vérifieront votre identité avant de vous transmettre un lien individuel sur votre WhatsApp personnel vérifié. Votre matricule seul ne suffit pas.</p><p className="mt-4 text-sm leading-7">Si votre numéro personnel a changé ou si vous n’avez plus l’ancien téléphone, signalez-le aux RH. Un numéro partagé nécessite un examen individuel.</p><Link className="mt-6 inline-flex min-h-11 items-center font-semibold underline" href="/auth/employee/login">Retour à la connexion par identifiant</Link></>;
}
