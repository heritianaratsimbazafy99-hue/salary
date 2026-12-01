import Link from "next/link";
import { ChevronLeft, ChevronRight, Eye, EyeOff, Mail, UserRound } from "lucide-react";

import { ExportDownload } from "@/components/exports/ExportDownload";
import { formatDateTime, formatPeriod } from "@/components/ui/format";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/Table";
import {
  accountLabel,
  channelLabel,
  countTrackingFilters,
  failureReasonLabel,
  filterTrackingRows,
  notificationLabel,
  paginateTrackingRows,
  TRACKING_FILTER_LABELS,
  TRACKING_FILTERS,
  type Tone,
  type TrackingFilter,
  type TrackingRow,
} from "@/lib/payroll/publication-tracking";

const toneClass: Record<Tone, string> = {
  success: "bg-success/12 text-success ring-success/20",
  warning: "bg-amber/15 text-amber-foreground ring-amber/30",
  info: "bg-teal/12 text-teal ring-teal/20",
  danger: "bg-danger/10 text-danger ring-danger/20",
  neutral: "bg-muted text-muted-foreground ring-border",
};

function Pill({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-bold ring-1 ring-inset ${toneClass[tone]}`}>{children}</span>;
}

type Props = {
  rows: TrackingRow[];
  filter: TrackingFilter;
  page: number;
  /** Builds the link for a filter/page combination, keeping the page's other parameters. */
  hrefFor: (input: { filter: TrackingFilter; page: number }) => string;
  /** Adds agency and period columns (central HR view across agencies). */
  showAgency?: boolean;
  exportScope: { agencyId?: string; importId?: string; periodStart?: string; periodEnd?: string };
  truncated?: boolean;
};

export const TRACKING_SECTION_ID = "suivi-destinataires";

/**
 * Per-recipient follow-up of a publication: notification, account activation and
 * consultation. Server component: filters and pages are plain links, so the list
 * works without JavaScript and each state has a shareable URL.
 */
export function PublicationTracking({ rows, filter, page, hrefFor, showAgency = false, exportScope, truncated = false }: Props) {
  const counts = countTrackingFilters(rows);
  const filtered = filterTrackingRows(rows, filter);
  const pagination = paginateTrackingRows(filtered, page);
  const viewedCount = rows.length - counts.not_viewed;

  return (
    <div className="grid gap-4" id={TRACKING_SECTION_ID}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {rows.length} destinataire{rows.length > 1 ? "s" : ""} · {viewedCount} fiche{viewedCount > 1 ? "s" : ""} consultée{viewedCount > 1 ? "s" : ""}
        </p>
        <ExportDownload exportType="PUBLICATION_TRACKING" trackingFilter={filter} {...exportScope} />
      </div>
      {truncated ? <p role="status" className="rounded-xl bg-amber/10 px-3 py-2 text-sm">Seules les 5 000 premières lignes sont affichées. Réduisez la période ou choisissez une agence.</p> : null}
      <nav aria-label="Filtrer le suivi des destinataires">
        <ul className="flex flex-wrap gap-2">
          {TRACKING_FILTERS.map((option) => {
            const isCurrent = option === filter;
            return (
              <li key={option}>
                <Link
                  aria-current={isCurrent ? "page" : undefined}
                  className={`inline-flex min-h-10 items-center gap-2 rounded-full border px-3.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${isCurrent ? "border-primary bg-primary text-primary-foreground" : "border-border bg-surface text-foreground hover:bg-muted"}`}
                  href={hrefFor({ filter: option, page: 1 })}
                  scroll={false}
                >
                  {TRACKING_FILTER_LABELS[option]}
                  <span className={`rounded-full px-1.5 text-xs ${isCurrent ? "bg-primary-foreground/20" : "bg-muted"}`}>{counts[option]}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {filtered.length === 0 ? (
        <p className="rounded-2xl bg-muted px-4 py-6 text-center text-sm text-muted-foreground">
          {rows.length === 0 ? "Aucune fiche publiée dans cette sélection." : "Aucun destinataire ne correspond à ce filtre."}
        </p>
      ) : (
        <Table aria-label="Suivi des destinataires" containerClassName="max-h-[70vh]">
          <TableHeader>
            <TableRow>
              {showAgency ? <TableHead>Agence et période</TableHead> : null}
              <TableHead>Salarié</TableHead>
              <TableHead>Canal</TableHead>
              <TableHead>Notification</TableHead>
              <TableHead>Compte</TableHead>
              <TableHead>Fiche</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {pagination.rows.map((row) => {
              const notification = notificationLabel(row.notificationStatus);
              const account = accountLabel(row.accountStatus);
              return (
                <TableRow key={`${row.importId}-${row.employeeId}`}>
                  {showAgency ? (
                    <TableCell>
                      <span className="block font-semibold">{row.agencyName}</span>
                      <span className="text-xs text-muted-foreground first-letter:uppercase">{formatPeriod(row.periodStart, row.periodEnd)}</span>
                    </TableCell>
                  ) : null}
                  <TableCell>
                    <span className="block font-semibold">{row.fullName}</span>
                    <span className="text-xs text-muted-foreground">Matricule {row.matricule}</span>
                  </TableCell>
                  <TableCell>
                    <span className="inline-flex items-center gap-1.5">
                      {row.channel === "EMAIL" ? <Mail aria-hidden="true" className="size-4 text-muted-foreground" /> : <UserRound aria-hidden="true" className="size-4 text-muted-foreground" />}
                      {channelLabel(row.channel)}
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    <Pill tone={notification.tone}>{notification.label}</Pill>
                    {row.notificationStatus === "FAILED" ? <span className="mt-1 block max-w-xs text-xs text-danger">{failureReasonLabel(row.failureReason)}</span> : null}
                    {row.notificationStatus === "SENT" && row.notifiedAt ? <span className="mt-1 block text-xs text-muted-foreground">le {formatDateTime(row.notifiedAt)}</span> : null}
                  </TableCell>
                  <TableCell><Pill tone={account.tone}>{account.label}</Pill></TableCell>
                  <TableCell className="whitespace-normal">
                    {row.firstViewedAt ? (
                      <>
                        <Pill tone="success"><Eye aria-hidden="true" className="size-3.5" />Consultée</Pill>
                        <span className="mt-1 block text-xs text-muted-foreground">le {formatDateTime(row.firstViewedAt)}</span>
                        {row.lastViewedAt && row.lastViewedAt !== row.firstViewedAt ? <span className="block text-xs text-muted-foreground">dernière fois le {formatDateTime(row.lastViewedAt)}</span> : null}
                      </>
                    ) : (
                      <Pill tone="neutral"><EyeOff aria-hidden="true" className="size-3.5" />Non consultée</Pill>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}

      {pagination.pageCount > 1 ? (
        <nav aria-label="Pagination du suivi" className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <p>
            Lignes {pagination.start + 1} à {pagination.start + pagination.rows.length} sur {pagination.total} · page {pagination.page} sur {pagination.pageCount}
          </p>
          <div className="flex gap-2">
            {pagination.page > 1 ? (
              <Link className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-border px-3 font-semibold hover:bg-muted" href={hrefFor({ filter, page: pagination.page - 1 })} scroll={false}>
                <ChevronLeft aria-hidden="true" className="size-4" />Page précédente
              </Link>
            ) : null}
            {pagination.page < pagination.pageCount ? (
              <Link className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-border px-3 font-semibold hover:bg-muted" href={hrefFor({ filter, page: pagination.page + 1 })} scroll={false}>
                Page suivante<ChevronRight aria-hidden="true" className="size-4" />
              </Link>
            ) : null}
          </div>
        </nav>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Une fiche est « consultée » quand le salarié l’ouvre dans son espace ou télécharge son PDF. Les consultations sont enregistrées depuis la mise en service de ce suivi et conservées un an avec la fiche.
      </p>
    </div>
  );
}
