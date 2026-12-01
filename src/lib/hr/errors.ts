/** PT409 conflicts that are not a stale page: each needs its own action. */
const HR_CONFLICT_MESSAGES: Record<string, string> = {
  identity_dependencies:
    "Un import de paie non publié (ou une invitation en attente) contient ce salarié. Publiez ou annulez cet import avant de modifier le matricule.",
  contract_conflict:
    "Le dossier RH du salarié (statut ou dates de contrat) ne permet pas un retour à cette date. Mettez à jour le contrat avant de valider.",
};

/** User-facing message for an HR RPC failure. Internal details are never exposed. */
export function hrRpcErrorMessage(error: { code?: string; message?: string } | null, fallback: string): string {
  switch (error?.code) {
    case "PT409":
      return (error.message && HR_CONFLICT_MESSAGES[error.message])
        || "Les données ont changé depuis l’ouverture de la page. Rechargez-la puis recommencez.";
    case "42501":
      return "Action non autorisée.";
    case "P0002":
      return "Élément introuvable.";
    case "23505":
      return "Ce nom ou ce code est déjà utilisé.";
    case "22023":
      return error.message === "inactive_agency"
        ? "Sélectionnez une agence active."
        : error.message === "inactive_site"
          ? "Sélectionnez un site actif de la même agence."
          : error.message === "invalid_scope"
            ? "Périmètre invalide : choisissez des sites et départements actifs d’une seule agence."
            : fallback;
    default:
      return fallback;
  }
}
