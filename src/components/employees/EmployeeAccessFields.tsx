import { fieldClass, labelClass } from "@/components/ui/Input";

/** Access preference prepares a dossier; activation still requires an agency visit. */
export function EmployeeAccessFields({ enabled = false }: { enabled?: boolean }) {
  if (!enabled) return <><input type="hidden" name="requestedAccessMode" value="EMAIL_LINK" /><input type="hidden" name="notificationMode" value="EMAIL" /></>;
  return <>
    <div className="grid gap-2"><label htmlFor="requested-access-mode" className={labelClass}>Mode d’accès souhaité</label><select id="requested-access-mode" name="requestedAccessMode" defaultValue="EMAIL_LINK" className={fieldClass}><option value="EMAIL_LINK">Lien par email</option><option value="ASSISTED_PASSWORD">Identifiant et mot de passe — activation en agence</option></select></div>
    <div className="grid gap-2"><label htmlFor="notification-mode" className={labelClass}>Information des nouvelles fiches</label><select id="notification-mode" name="notificationMode" defaultValue="EMAIL" className={fieldClass}><option value="EMAIL">Email</option><option value="MANUAL">Annonce manuelle par le responsable</option></select><p className="text-xs text-muted-foreground">Sans email, choisissez l’accès accompagné et l’annonce manuelle. Aucun message n’est envoyé automatiquement dans ce parcours.</p></div>
  </>;
}
