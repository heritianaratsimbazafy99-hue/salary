import type { SupabaseClient } from "@supabase/supabase-js";

import {
  ENTITY_BRANDS,
  GROUP_RGB,
  PRODUCT_NAME,
  brandDisplayName,
  brandSignature,
  parseManagingEntity,
  type ManagingEntity,
} from "../brand/brand";

const DEFAULT_APP_URL = "http://localhost:3000";
const PAYSLIP_PATH = "/employee/payslips";

const FRENCH_MONTHS = [
  "janvier", "février", "mars", "avril", "mai", "juin",
  "juillet", "août", "septembre", "octobre", "novembre", "décembre",
] as const;
const PASSWORD_REASSURANCE = `${PRODUCT_NAME} ne vous demandera jamais votre mot de passe par email.`;

/**
 * Entity of Groupe TRIO that runs the recipient's agency. `null`/`undefined`
 * (unknown agency, group-wide message) renders the Groupe TRIO brand.
 */
export type EmailEntity = ManagingEntity | null | undefined;

type PayslipPublishedEmailInput = {
  employeeName: string;
  appUrl: string;
  invitationToken?: string;
  /** First day of the pay period (YYYY-MM-DD). Rendered as "novembre 2026". */
  periodStart?: string;
  /**
   * Invitation emails only: false when this is the employee's first published
   * payslip. Any other value (true or unknown) uses the neutral "nouvelle fiche"
   * wording, which stays correct for a second month without activation.
   */
  hasEarlierPayslips?: boolean;
  /** Entity that issued the payslip; named in the body and drives the look. */
  entity?: EmailEntity;
};

/** "2026-11-01" -> "novembre 2026"; null for anything that is not a calendar month. */
export function formatPayPeriodLabel(periodStart: string | undefined | null) {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(periodStart?.trim() ?? "");
  if (!match) return null;
  const month = FRENCH_MONTHS[Number(match[2]) - 1];
  return month ? `${month} ${match[1]}` : null;
}

export function buildPayslipPublishedEmail(input: PayslipPublishedEmailInput) {
  const period = formatPayPeriodLabel(input.periodStart);
  const name = input.employeeName;
  const entity = input.entity ?? null;
  // The issuer is only named when it is known: the group never "issues" a payslip.
  const issuedBy = entity ? `, émise par ${ENTITY_BRANDS[entity].name},` : "";

  if (input.invitationToken) {
    const url = buildInvitationUrl(input.appUrl, input.invitationToken);
    const availability = `${input.hasEarlierPayslips === false ? "Votre première fiche de paie" : "Une nouvelle fiche de paie"}${period ? ` (${period})` : ""}${issuedBy} est disponible.`;
    const validity = "Ce lien personnel est valable 14 jours. Un lien de confirmation sera envoyé à cette adresse email.";
    return {
      subject: `Activez votre espace salarié ${PRODUCT_NAME}`,
      html: brandedHtml(entity, [
        paragraph(`Bonjour ${name},`),
        paragraph(`${availability} Activez votre espace sécurisé pour la consulter.`),
        callToAction(entity, url, "Activer mon espace salarié"),
        paragraph(validity),
        paragraph(PASSWORD_REASSURANCE),
      ]),
      text: `Bonjour ${name},\n\n${availability} Activez votre espace sécurisé pour la consulter.\n\nActiver mon espace salarié : ${url}\n\n${validity}\n\n${PASSWORD_REASSURANCE}\n${textSignature(entity)}`,
    };
  }
  const payslipUrl = buildPayslipUrl(input.appUrl);
  const availability = period
    ? `Votre fiche de paie interne de ${period}${issuedBy} est disponible dans votre espace sécurisé.`
    : `Une nouvelle fiche de paie interne${issuedBy} est disponible dans votre espace sécurisé.`;

  return {
    subject: period ? `Nouvelle fiche de paie disponible — ${period}` : "Nouvelle fiche de paie disponible",
    html: brandedHtml(entity, [
      paragraph(`Bonjour ${name},`),
      paragraph(availability),
      callToAction(entity, payslipUrl, "Ouvrir mon espace"),
      paragraph(PASSWORD_REASSURANCE),
    ]),
    text: `Bonjour ${name},\n\n${availability}\n\nOuvrir mon espace : ${payslipUrl}\n\n${PASSWORD_REASSURANCE}\n${textSignature(entity)}`,
  };
}

export function buildEmployeeActivationEmail(input: { confirmationUrl: string; entity?: EmailEntity }) {
  let confirmationUrl: URL;
  try {
    confirmationUrl = new URL(input.confirmationUrl);
  } catch {
    throw new Error("Lien de confirmation invalide.");
  }
  const secureProtocol = confirmationUrl.protocol === "https:" ||
    (confirmationUrl.protocol === "http:" && isLocalDevelopmentHost(confirmationUrl.hostname));
  if (!secureProtocol || confirmationUrl.username || confirmationUrl.password ||
      confirmationUrl.pathname !== "/auth/callback" || !confirmationUrl.searchParams.get("token_hash")) {
    throw new Error("Lien de confirmation invalide.");
  }
  const entity = input.entity ?? null;

  return {
    subject: `Confirmez votre accès à ${PRODUCT_NAME}`,
    html: brandedHtml(entity, [
      paragraph("Bonjour,"),
      paragraph(`Confirmez votre adresse email pour activer votre espace salarié sécurisé ${PRODUCT_NAME}${proposedBy(entity)}.`),
      callToAction(entity, confirmationUrl.toString(), "Confirmer mon accès"),
      paragraph("Ce lien est valable 15 minutes. Ouvrez ce lien dans le navigateur utilisé pour demander votre activation. Si vous n’êtes pas à l’origine de cette demande, ignorez cet email."),
    ]),
  };
}

/** Invitation requested by an agency manager, before any payslip is published. */
export function buildAgencyInvitationEmail(input: { appUrl: string; invitationToken: string; entity?: EmailEntity }) {
  const entity = input.entity ?? null;
  return {
    subject: `Bienvenue dans votre espace salarié ${PRODUCT_NAME}`,
    html: brandedHtml(entity, [
      paragraph(`Votre espace salarié ${PRODUCT_NAME}${proposedBy(entity, true)} est prêt à être activé.`),
      callToAction(entity, buildInvitationUrl(input.appUrl, input.invitationToken), "Activer mon espace salarié"),
      paragraph("Ce lien personnel expire après 14 jours. Un email de vérification vous sera demandé. Vos fiches apparaîtront après leur publication."),
    ]),
  };
}

/** Proof of ownership of a corrected address, for an employee without an account. */
export function buildEmailChangeVerificationEmail(input: { verificationUrl: string; entity?: EmailEntity }) {
  let verificationUrl: URL;
  try {
    verificationUrl = new URL(input.verificationUrl);
  } catch {
    throw new Error("Lien de vérification invalide.");
  }
  if (!["https:", "http:"].includes(verificationUrl.protocol) || verificationUrl.username || verificationUrl.password) {
    throw new Error("Lien de vérification invalide.");
  }
  const entity = input.entity ?? null;

  return {
    subject: `Confirmez votre nouvelle adresse ${PRODUCT_NAME}`,
    html: brandedHtml(entity, [
      paragraph("Le service RH a approuvé une correction de votre adresse de connexion. Confirmez uniquement si cette demande vous concerne."),
      callToAction(entity, verificationUrl.toString(), "Vérifier ma nouvelle adresse"),
      paragraph("Ce lien expire dans 30 minutes. La confirmation modifie uniquement l’adresse de votre emploi et ne crée ni ne rattache de compte. Une invitation distincte sera nécessaire pour activer votre accès."),
    ]),
  };
}

function buildPayslipUrl(appUrl: string) {
  return new URL(PAYSLIP_PATH, safeAppOrigin(appUrl)).toString();
}

function buildInvitationUrl(appUrl: string, invitationToken: string) {
  const invitationUrl = new URL("/auth/invitation", safeAppOrigin(appUrl));
  invitationUrl.searchParams.set("token", invitationToken);
  return invitationUrl.toString();
}

function safeAppOrigin(appUrl: string) {
  try {
    const url = new URL(appUrl.trim());

    if (url.protocol === "https:") {
      return url.origin;
    }

    if (url.protocol === "http:" && isLocalDevelopmentHost(url.hostname)) {
      return url.origin;
    }

    return DEFAULT_APP_URL;
  } catch {
    return DEFAULT_APP_URL;
  }
}

function isLocalDevelopmentHost(hostname: string) {
  const normalizedHostname = hostname.toLowerCase();

  return (
    normalizedHostname === "localhost" ||
    normalizedHostname === "127.0.0.1" ||
    normalizedHostname === "::1" ||
    normalizedHostname === "[::1]"
  );
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

// ---------------------------------------------------------------------------
// Branded layout. Tables and inline styles only: no external image, font,
// stylesheet or script, so every mail client renders it and nothing is tracked.
// ---------------------------------------------------------------------------

const EMAIL_FONT = "Arial, Helvetica, sans-serif";

function proposedBy(entity: ManagingEntity | null, enclosed = false) {
  if (!entity) return "";
  return `, proposé par ${ENTITY_BRANDS[entity].name}${enclosed ? "," : ""}`;
}

function hexColour(rgb: readonly [number, number, number]) {
  return `#${rgb.map((channel) => Math.min(255, Math.max(0, Math.round(channel))).toString(16).padStart(2, "0")).join("")}`;
}

function brandColours(entity: ManagingEntity | null) {
  const { rgb, accentRgb } = entity ? ENTITY_BRANDS[entity] : GROUP_RGB;
  return { main: hexColour(rgb), accent: hexColour(accentRgb) };
}

/** Plain text in, escaped paragraph out. */
function paragraph(text: string) {
  return `<p style="margin:0 0 16px;">${escapeHtml(text)}</p>`;
}

/** The message's single link, as a button that degrades to a plain link. */
function callToAction(entity: ManagingEntity | null, url: string, label: string) {
  const { main } = brandColours(entity);
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px;"><tr><td bgcolor="${main}" style="background-color:${main};border-radius:6px;padding:12px 22px;"><a href="${escapeHtml(url)}" style="font-family:${EMAIL_FONT};font-size:16px;line-height:20px;font-weight:bold;color:#ffffff;text-decoration:none;">${escapeHtml(label)}</a></td></tr></table>`;
}

/** `blocks` are trusted HTML produced by the helpers above (already escaped). */
function brandedHtml(entity: ManagingEntity | null, blocks: string[]) {
  const { main, accent } = brandColours(entity);
  const issuer = escapeHtml(brandDisplayName(entity));
  const product = escapeHtml(PRODUCT_NAME);
  return [
    `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>`,
    `<body style="margin:0;padding:0;background-color:#f3f5f7;">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f3f5f7;"><tr><td align="center" style="padding:24px 12px;">`,
    `<table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;background-color:#ffffff;border:1px solid #dfe3e8;">`,
    `<tr><td bgcolor="${main}" style="background-color:${main};padding:20px 28px;font-family:${EMAIL_FONT};color:#ffffff;"><div style="font-size:20px;line-height:26px;font-weight:bold;">${issuer}</div><div style="font-size:13px;line-height:18px;">${product}</div></td></tr>`,
    `<tr><td bgcolor="${accent}" height="4" style="background-color:${accent};height:4px;line-height:4px;font-size:0;">&nbsp;</td></tr>`,
    `<tr><td style="padding:28px 28px 12px;font-family:${EMAIL_FONT};font-size:16px;line-height:24px;color:#1f2933;">${blocks.join("")}</td></tr>`,
    `<tr><td style="padding:16px 28px 24px;border-top:1px solid #dfe3e8;font-family:${EMAIL_FONT};font-size:12px;line-height:18px;color:#5b6672;">${escapeHtml(brandSignature(entity))}<br>${product}</td></tr>`,
    `</table></td></tr></table></body></html>`,
  ].join("");
}

function textSignature(entity: ManagingEntity | null) {
  return `\n${brandSignature(entity)}\n${PRODUCT_NAME}\n`;
}

// ---------------------------------------------------------------------------
// Sender display name
// ---------------------------------------------------------------------------

/** Deliberately strict: anything unusual keeps the configured sender untouched. */
const SENDER_ADDRESS_PATTERN = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;

/** "Smilebox · TrioPay" for an entity, "TrioPay" for the group. */
export function senderDisplayName(entity?: EmailEntity) {
  const name = entity ? `${ENTITY_BRANDS[entity].name} · ${PRODUCT_NAME}` : PRODUCT_NAME;
  // Control/format characters and RFC 5322 specials could break or spoof the header.
  return name.replace(/[\p{Cc}\p{Cf}"<>\\,;:()[\]@]/gu, " ").replace(/\s+/g, " ").trim();
}

/**
 * `from` header for one message: the configured sender address (the verified
 * one, never changed) under the display name of the issuing entity. Accepts
 * `Name <address>` and a bare `address`; a value that cannot be parsed safely
 * is returned unchanged.
 */
export function brandedSender(configuredFrom: string, entity?: EmailEntity) {
  const trimmed = configuredFrom.trim();
  const bracketed = /^[^<>]*<([^<>]*)>$/.exec(trimmed);
  const address = (bracketed ? bracketed[1] : trimmed).trim();
  const displayName = senderDisplayName(entity);
  if (!SENDER_ADDRESS_PATTERN.test(address) || !displayName) return configuredFrom;
  return `${displayName} <${address}>`;
}

// ---------------------------------------------------------------------------
// Entity lookup
// ---------------------------------------------------------------------------

/**
 * Entity that runs an agency, read with the caller's own (service) client.
 * Branding is cosmetic: any failure returns null (Groupe TRIO brand) and must
 * never block or fail a send.
 */
export async function loadAgencyManagingEntity(
  supabase: Pick<SupabaseClient, "from">,
  agencyId: unknown,
): Promise<ManagingEntity | null> {
  if (typeof agencyId !== "string" || !agencyId) return null;
  try {
    const { data, error } = await supabase.from("agencies").select("managing_entity").eq("id", agencyId).maybeSingle();
    if (error) return null;
    return parseManagingEntity((data as { managing_entity?: unknown } | null)?.managing_entity);
  } catch {
    return null;
  }
}

export type ContractAlertItem = { fullName: string; matricule: string; siteName: string; contractType: string; contractEnd: string; daysLeft: number; agencyName: string };

const DIGEST_TABLE_STYLE = `border-collapse:collapse;margin:0 0 16px;font-family:${EMAIL_FONT};font-size:14px;line-height:20px;`;

/** One daily digest per HR recipient (never one email per contract). Group brand: HR staff work across entities. */
export function buildContractAlertEmail(input: { recipientName: string; appUrl: string; items: ContractAlertItem[] }) {
  const url = new URL("/hr/dashboard", safeAppOrigin(input.appUrl)).toString();
  const rows = input.items.map((item) => `<tr><td>${escapeHtml(item.fullName)} (${escapeHtml(item.matricule)})</td><td>${escapeHtml(item.agencyName)} · ${escapeHtml(item.siteName)}</td><td>${escapeHtml(item.contractType)}</td><td>${escapeHtml(item.contractEnd)}</td><td>J-${item.daysLeft}</td></tr>`).join("");
  return {
    subject: `${input.items.length} contrat(s) arrivent à échéance`,
    html: brandedHtml(null, [
      paragraph(`Bonjour ${input.recipientName},`),
      paragraph("Les contrats suivants arrivent à échéance (seuils J-30, J-15 et J-7) :"),
      `<table cellpadding="6" border="1" style="${DIGEST_TABLE_STYLE}"><thead><tr><th>Collaborateur</th><th>Agence · site</th><th>Contrat</th><th>Fin</th><th>Échéance</th></tr></thead><tbody>${rows}</tbody></table>`,
      callToAction(null, url, "Ouvrir le tableau de bord RH"),
    ]),
  };
}

export type MonthlyReportSummary = { label: string; value: string }[];

/** Monthly summary for a recipient's own scope; the detailed CSV is attached. Group brand, like the alerts. */
export function buildMonthlyReportEmail(input: { recipientName: string; appUrl: string; agencyName: string; monthLabel: string; summary: MonthlyReportSummary; dashboardPath: string }) {
  const url = new URL(input.dashboardPath, safeAppOrigin(input.appUrl)).toString();
  const rows = input.summary.map((row) => `<tr><td>${escapeHtml(row.label)}</td><td><strong>${escapeHtml(row.value)}</strong></td></tr>`).join("");
  return {
    subject: `Rapport RH ${input.monthLabel} — ${input.agencyName}`,
    html: brandedHtml(null, [
      paragraph(`Bonjour ${input.recipientName},`),
      paragraph(`Voici le rapport RH de ${input.monthLabel} pour ${input.agencyName}, limité à votre périmètre. Le détail par site est joint au format CSV.`),
      `<table cellpadding="6" border="1" style="${DIGEST_TABLE_STYLE}"><tbody>${rows}</tbody></table>`,
      callToAction(null, url, "Ouvrir le tableau de bord"),
    ]),
  };
}
