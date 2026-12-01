/** Plain-French labels for the audit journal. Unknown codes fall back to a readable form. */

export const AUDIT_ROLE_LABEL: Record<string, string> = {
  employee: "Salarié",
  agency_manager: "Responsable d’agence",
  hr_central: "RH centrale",
  super_admin: "Super administrateur",
  team_manager: "Manager RH",
  client_viewer: "Client",
};

export const AUDIT_RESOURCE_LABEL: Record<string, string> = {
  agency: "Agence",
  agency_employment: "Rattachement à une agence",
  agency_manager: "Responsable d’agence",
  assisted_access: "Accès par identifiant",
  employee: "Salarié",
  employee_document: "Document RH",
  employee_import: "Import de salariés",
  export_job: "Export",
  hr_assignment: "Affectation",
  hr_department: "Département",
  hr_replacement: "Remplacement",
  hr_report: "Rapport RH",
  hr_request: "Demande RH",
  hr_site: "Site",
  hr_team: "Équipe",
  leave_request: "Demande de congé",
  monitoring_smoke: "Test de supervision",
  payroll_analytics: "Analyses de paie",
  payroll_import: "Import de paie",
  payroll_import_row: "Ligne d’import de paie",
  payslip: "Fiche de paie",
  profile: "Compte utilisateur",
};

/** Exact labels for known action codes; broader families are handled by the journal rules. */
export const AUDIT_ACTION_LABEL: Record<string, string> = {
  ANALYTICS_VIEWED: "Consultation des analyses de paie",
  EMPLOYEE_INVITATIONS_RESENT: "Invitations renvoyées aux salariés",
  LOGIN: "Connexion",
  PAYROLL_EXPORT_REQUESTED: "Export de fiches demandé",
  PAYROLL_IMPORT_ATTEMPTED: "Import de paie déposé",
  PAYROLL_IMPORT_COMPLETED: "Import de paie analysé",
  PAYROLL_IMPORT_MAPPING_RESOLVED: "Colonnes de l’import classées",
  PAYROLL_IMPORT_PUBLISHED: "Fiches de paie publiées",
  PAYROLL_IMPORT_CANCELLED: "Import de paie annulé",
  PAYROLL_DEPARTURE_APPROVED: "Paie de salariés partis validée par la RH",
  PAYROLL_NOTIFICATIONS_RETRIED: "Notifications de paie relancées",
  "agency.created": "Agence créée",
  "agency.updated": "Agence modifiée",
  "assisted_access.completed": "Mot de passe choisi par le salarié",
  "assisted_access.not_applied": "Accès par identifiant non appliqué",
  "assisted_access.reconcile": "Accès par identifiant rapproché",
  "assisted_access.recovery_requested": "Récupération d’accès demandée",
  "employee.access_updated": "Accès salarié modifié",
  "employee.created": "Salarié créé",
  "employee.departed": "Départ du salarié enregistré",
  "employee.email_verification_cancelled": "Vérification d’email annulée",
  "employee.email_verification_expired": "Vérification d’email expirée",
  "employee.email_verification_requested": "Vérification d’email demandée",
  "employee.email_verified": "Nouvel email vérifié",
  "employee.invitation_requested": "Invitation demandée",
  "employee.updated": "Salarié modifié",
  "employee_import.committed": "Import de salariés validé",
  "employee_import.previewed": "Import de salariés prévisualisé",
  "employee_import.reviewed": "Import de salariés revu",
  "hr_access.created": "Accès RH créé",
  "hr_access.restored": "Accès RH rétabli",
  "hr_access.revoked": "Accès RH retiré",
  "hr_access.updated": "Accès RH modifié",
  "hr_assignment.created": "Affectation créée",
  "hr_assignment.updated": "Affectation modifiée",
  "hr_cnaps.updated": "Suivi CNAPS mis à jour",
  "hr_department.created": "Département créé",
  "hr_department.updated": "Département modifié",
  "hr_document.uploaded": "Document RH déposé",
  "hr_document.withdrawn": "Document RH retiré",
  "hr_employee.created": "Dossier collaborateur créé",
  "hr_employee_record.created": "Dossier RH créé",
  "hr_employee_record.updated": "Dossier RH modifié",
  "hr_leave.approved": "Congé approuvé",
  "hr_leave.cancelled": "Congé annulé",
  "hr_leave.refused": "Congé refusé",
  "hr_leave.requested": "Congé demandé",
  "hr_leave_balance.adjusted": "Solde de congés corrigé",
  "hr_private_details.updated": "Coordonnées privées modifiées",
  "hr_replacement.cancelled": "Remplacement annulé",
  "hr_replacement.confirmed": "Remplacement confirmé",
  "hr_report.exported": "Rapport RH exporté",
  "hr_report_subscription.disabled": "Abonnement au rapport RH désactivé",
  "hr_report_subscription.enabled": "Abonnement au rapport RH activé",
  "hr_request.created": "Demande RH créée",
  "hr_request.replied": "Réponse à une demande RH",
  "hr_site.created": "Site créé",
  "hr_site.updated": "Site modifié",
  "hr_team.created": "Équipe créée",
  "hr_team.updated": "Équipe modifiée",
  "manager.created": "Responsable d’agence créé",
  "manager.updated": "Responsable d’agence modifié",
  "payroll.departure_approved": "Paie d’un salarié parti approuvée",
};

/** "payroll_import_row" → "Payroll import row": last resort for codes not yet labelled. */
export function readableCode(raw: string) {
  const text = raw.replace(/[._]+/g, " ").trim().toLowerCase();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : raw;
}

export function auditRoleLabel(role: string | null) {
  if (!role) return "Système";
  return AUDIT_ROLE_LABEL[role] ?? readableCode(role);
}

export function auditResourceLabel(resourceType: string) {
  return AUDIT_RESOURCE_LABEL[resourceType] ?? readableCode(resourceType);
}
