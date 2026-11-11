import { PasswordForm } from "../PasswordForm";
export default function EmployeeLoginPage() {
  return <><h1 className="mt-7 font-display text-2xl font-bold">Identifiant salarié et mot de passe</h1><p className="mt-3 text-sm leading-6 text-muted-foreground">Utilisez l’identifiant remis par votre agence pour consulter votre espace personnel.</p><PasswordForm /></>;
}
