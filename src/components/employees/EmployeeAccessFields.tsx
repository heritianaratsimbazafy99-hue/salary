import { fieldClass, labelClass } from "@/components/ui/Input";
import { PRODUCT_NAME } from "@/lib/brand/brand";

/** Access preference prepares a dossier; activation still requires an agency visit. */
export function EmployeeAccessFields({ enabled = false }: { enabled?: boolean }) {
  if (!enabled) return <><input type="hidden" name="requestedAccessMode" value="EMAIL_LINK" /><input type="hidden" name="notificationMode" value="EMAIL" /></>;
  return <>
    <div className="grid gap-2"><label htmlFor="requested-access-mode" className={labelClass}>Comment le salarié se connecte</label><select id="requested-access-mode" name="requestedAccessMode" defaultValue="EMAIL_LINK" className={fieldClass}><option value="EMAIL_LINK">Il reçoit un lien par email</option><option value="ASSISTED_PASSWORD">{`Il a un identifiant ${PRODUCT_NAME} (activation en agence)`}</option></select></div>
    <div className="grid gap-2"><label htmlFor="notification-mode" className={labelClass}>Comment il apprend qu’une fiche est disponible</label><select id="notification-mode" name="notificationMode" defaultValue="EMAIL" className={fieldClass}><option value="EMAIL">Par email</option><option value="MANUAL">Le responsable le prévient lui-même</option></select><p className="text-xs text-muted-foreground">Sans adresse email : choisissez l’identifiant {PRODUCT_NAME} et la prévenance par le responsable. Aucun message n’est alors envoyé automatiquement.</p></div>
  </>;
}
