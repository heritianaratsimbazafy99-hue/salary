import { PRODUCT_NAME } from "../brand/brand";

export type AssistedAccessLinkCredentials = { identifier: string; ticket: string };
const identifierPattern = /^MP-[0-9A-F]{16}$/;
const ticketPattern = /^[a-f0-9]{64}$/;

export function parseAssistedAccessFragment(fragment: string): AssistedAccessLinkCredentials | null {
  if (!fragment.startsWith("#") || fragment.length > 200) return null;
  const params = new URLSearchParams(fragment.slice(1));
  if (Array.from(params.keys()).some((key) => key !== "identifier" && key !== "ticket") || params.getAll("identifier").length !== 1 || params.getAll("ticket").length !== 1) return null;
  const identifier = params.get("identifier") ?? "";
  const ticket = params.get("ticket") ?? "";
  return identifierPattern.test(identifier) && ticketPattern.test(ticket) ? { identifier, ticket } : null;
}

export function buildAssistedAccessLink(appUrl: string, credentials: AssistedAccessLinkCredentials): string {
  if (!identifierPattern.test(credentials.identifier) || !ticketPattern.test(credentials.ticket)) throw new Error("Lien individuel invalide.");
  const url = new URL("/auth/employee/activate", appUrl);
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) throw new Error("Adresse de l’application invalide.");
  url.hash = new URLSearchParams(credentials).toString();
  return url.toString();
}

export function buildAssistedAccessWhatsAppMessage(link: string): string {
  // Entity-neutral: the operator form does not know which agency the employee belongs to.
  return `Voici votre lien individuel ${PRODUCT_NAME} pour choisir votre mot de passe : ${link}\nIl est valable 2 heures après sa création et utilisable une seule fois. Ouvrez-le vous-même et gardez-le confidentiel. Les RH ne vous demanderont jamais votre mot de passe.`;
}
