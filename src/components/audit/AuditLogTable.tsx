import type { LucideIcon } from "lucide-react";
import {
  Activity,
  BarChart3,
  Building2,
  CalendarDays,
  Download,
  Eye,
  FileUp,
  KeyRound,
  Mail,
  PencilLine,
  Rocket,
  ScrollText,
  UserCog,
  UserX,
} from "lucide-react";

import { DISPLAY_TIME_ZONE } from "@/components/ui/format";
import { EmptyState } from "@/components/ui/Surface";
import { toneTile, type Tone } from "@/components/ui/tones";
import { AUDIT_ACTION_LABEL, auditResourceLabel, auditRoleLabel } from "@/lib/audit/labels";

type AuditLog = {
  id: string;
  actorRole: string | null;
  action: string;
  resourceType: string;
  createdAt: string;
  actorName?: string | null;
  agencyName?: string | null;
  employeeName?: string | null;
};

const ROLE_TONE: Record<string, Tone> = {
  employee: "teal",
  agency_manager: "primary",
  hr_central: "accent",
  super_admin: "amber",
  team_manager: "primary",
  client_viewer: "neutral",
};

/** Family description + icon for an audit action code (the exact label comes from AUDIT_ACTION_LABEL). */
export function describeAuditAction(action: string): { title: string; icon: LucideIcon; tone: Tone } {
  const rules: Array<[RegExp, string, LucideIcon, Tone]> = [
    [/^hr_document\.withdrawn$/, "Document RH retiré", UserX, "danger"],
    [/^hr_document\./, "Document RH déposé", FileUp, "primary"],
    [/^hr_(employee|employee_record|private_details)\./, "Dossier collaborateur", UserCog, "primary"],
    [/^hr_cnaps\./, "Suivi CNAPS", ScrollText, "amber"],
    [/^hr_leave_balance\./, "Correction de solde de congés", PencilLine, "amber"],
    [/^hr_leave\./, "Congé ou absence", CalendarDays, "teal"],
    [/^hr_(assignment|replacement)\./, "Planning et remplacements", CalendarDays, "primary"],
    [/^hr_request\./, "Demande RH", Mail, "teal"],
    [/^hr_report(_subscription)?\./, "Rapport RH", Download, "teal"],
    [/^hr_access\.revoked$/, "Accès RH retiré", UserX, "danger"],
    [/^hr_access\./, "Gestion des accès RH", UserCog, "primary"],
    [/^hr_(site|department|team)\./, "Organisation RH", Building2, "primary"],
    [/PUBLISH/, "Publication de fiches", Rocket, "success"],
    [/EXPORT/, "Export de données", Download, "teal"],
    [/ANALYTICS/, "Consultation des analyses", BarChart3, "primary"],
    [/VIEW|READ/, "Consultation", Eye, "primary"],
    [/ADJUST|CORRECT/, "Correction manuelle", PencilLine, "amber"],
    [/AGENCY/, "Modification d'agence", Building2, "primary"],
    [/DISABLE|REVOKE|DEACTIVAT/, "Accès retiré", UserX, "danger"],
    [/MANAGER|USER|PROFILE|ACCESS/, "Gestion des accès", UserCog, "primary"],
    [/INVIT|NOTIF|EMAIL/, "Envoi d'emails", Mail, "teal"],
    [/LOGIN|AUTH|SESSION/, "Connexion", KeyRound, "neutral"],
    [/IMPORT/, "Import de paie", FileUp, "primary"],
    [/MONITOR|SMOKE|SENTRY/, "Test de supervision", Activity, "neutral"],
  ];
  const match = rules.find(([pattern]) => pattern.test(action));
  return match
    ? { title: match[1], icon: match[2], tone: match[3] }
    : { title: "Action enregistrée", icon: ScrollText, tone: "neutral" };
}

// Group and label days in Madagascar time so an evening event never lands on the next day.
const dayKeyFormat = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: DISPLAY_TIME_ZONE });
const dayLabelFormat = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: DISPLAY_TIME_ZONE });
const timeFormat = new Intl.DateTimeFormat("fr-FR", { timeStyle: "short", timeZone: DISPLAY_TIME_ZONE });

function dayKey(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dayKeyFormat.format(date);
}

function dayLabel(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return dayLabelFormat.format(date);
}

function timeLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : timeFormat.format(date);
}

/** Audit journal rendered as a day-grouped timeline. */
export function AuditLogTable({ logs }: { logs: AuditLog[] }) {
  if (logs.length === 0) {
    return (
      <EmptyState icon={ScrollText} title="Aucun événement d’audit." description="Les actions sensibles apparaîtront ici dès qu’elles seront réalisées." />
    );
  }

  const groups = new Map<string, AuditLog[]>();
  for (const log of logs) {
    const key = dayKey(log.createdAt);
    groups.set(key, [...(groups.get(key) ?? []), log]);
  }

  return (
    <div className="grid gap-6">
      {[...groups.entries()].map(([key, entries]) => (
        <section aria-label={dayLabel(entries[0]!.createdAt)} key={key}>
          <p className="sticky top-16 z-10 mb-3 inline-flex rounded-full border border-border bg-surface/90 px-3 py-1 text-xs font-bold text-muted-foreground shadow-[var(--shadow-xs)] backdrop-blur first-letter:uppercase lg:top-2">
            {dayLabel(entries[0]!.createdAt)}
          </p>
          <ol className="relative grid gap-3 pl-6 before:absolute before:bottom-3 before:left-[0.6875rem] before:top-3 before:w-px before:bg-border">
            {entries.map((log) => {
              const meta = describeAuditAction(log.action);
              const label = AUDIT_ACTION_LABEL[log.action] ?? meta.title;
              const role = auditRoleLabel(log.actorRole);
              const target = [log.employeeName, log.agencyName].filter(Boolean).join(" · ");
              return (
                <li className="relative" key={log.id}>
                  <span aria-hidden="true" className="absolute -left-6 top-5 size-2.5 rounded-full border-2 border-surface bg-primary/50 ring-2 ring-border" />
                  <article className="flex flex-wrap items-start gap-3 rounded-2xl border border-border/80 bg-surface p-4 shadow-[var(--shadow-xs)] transition hover:shadow-[var(--shadow-sm)]">
                    <span className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${toneTile[meta.tone]}`}>
                      <meta.icon className="size-5" aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h3 className="font-display text-sm font-semibold" title={log.action}>{label}</h3>
                        <time className="text-xs font-medium tabular-nums text-muted-foreground" dateTime={log.createdAt}>
                          {timeLabel(log.createdAt)}
                        </time>
                      </div>
                      <p className="mt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                        Par <span className="font-semibold text-foreground">{log.actorName ?? role}</span>
                        {target ? <> · concerne <span className="font-semibold text-foreground">{target}</span></> : null}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                        <span className={`inline-flex items-center rounded-full px-2 py-0.5 font-semibold ${toneTile[ROLE_TONE[log.actorRole ?? ""] ?? "neutral"]}`}>
                          {role}
                        </span>
                        <span className="inline-flex min-w-0 max-w-full items-center rounded-md px-2 py-0.5 text-muted-foreground ring-1 ring-border [overflow-wrap:anywhere]">
                          {auditResourceLabel(log.resourceType)}
                        </span>
                      </div>
                    </div>
                  </article>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}
