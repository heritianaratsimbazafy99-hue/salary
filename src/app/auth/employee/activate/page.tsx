import { PasswordForm } from "../PasswordForm";
export default function EmployeeActivationPage() {
  return <><h1 className="mt-7 font-display text-2xl font-bold">Choisir mon mot de passe</h1><p className="mt-3 text-sm leading-6 text-muted-foreground">Pour une première activation ou une récupération approuvée par les RH, saisissez votre ticket à usage unique, valable 24 heures. Vous seul choisissez votre mot de passe. Aucun code n’est envoyé.</p><PasswordForm activation /></>;
}
