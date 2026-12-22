import "server-only";

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import { formatDateTime, formatPeriod } from "@/components/ui/format";
import { ENTITY_BRANDS, GROUP_BRAND, GROUP_RGB, PRODUCT_NAME, type ManagingEntity } from "@/lib/brand/brand";
import type { EmployeePayslip } from "./employee";
import { toPayslipDocumentModel } from "./document-model";
import { PAY_ITEM_CATEGORY_LABEL } from "./labels";

export class PdfExportError extends Error {}

const money = (value: number) => {
  if (!Number.isFinite(value)) throw new PdfExportError("Montant de fiche invalide.");
  return new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value).replace(/[\u202f\u00a0]/g, " ");
};

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 52;
/** Issuer band at the top of a payslip's first page, and the rule beneath it. */
const BAND_HEIGHT = 58;
const ACCENT_HEIGHT = 3;
/** Thin reminder of the issuer on a payslip's continuation pages. */
const CONTINUATION_RULE_HEIGHT = 6;
const WHITE = rgb(1, 1, 1);

const toPdfColor = ([red, green, blue]: readonly [number, number, number]) => rgb(red / 255, green / 255, blue / 255);

/** Colours of the entity that issues the payslip, or of the group when unknown. */
function issuerPalette(entity: ManagingEntity | null) {
  const source = entity ? ENTITY_BRANDS[entity] : GROUP_RGB;
  return { brand: toPdfColor(source.rgb), accent: toPdfColor(source.accentRgb) };
}

/** One image per issuer per PDF, even for a mixed batch of 100 payslips. */
async function embedIssuerLogos(document: PDFDocument, payslips: EmployeePayslip[]) {
  const logos: Partial<Record<ManagingEntity, PDFImage>> = {};
  for (const entity of new Set(payslips.map((payslip) => payslip.managingEntity))) {
    if (!entity) continue;
    // Literal local paths also let Next trace both files for the server functions.
    const bytes = entity === "madajob"
      ? await readFile(join(process.cwd(), "public/madajob-logo.png"))
      : await readFile(join(process.cwd(), "public/brand/smilebox.png"));
    logos[entity] = await document.embedPng(new Uint8Array(bytes));
  }
  return logos;
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  if (text.length > 20000) throw new PdfExportError("Une rubrique est trop longue pour le PDF. Utilisez le format CSV.");
  const lines: string[] = [];
  for (const paragraph of text.replace(/\r/g, "").split("\n")) {
    let line = "";
    for (const character of paragraph.replace(/\t/g, "    ")) {
      try {
        if (font.widthOfTextAtSize(line + character, size) > width && line) {
          lines.push(line);
          line = "";
        }
        font.encodeText(character);
      } catch {
        throw new PdfExportError("Un caractère de cette fiche n’est pas pris en charge en PDF. Utilisez le format CSV.");
      }
      line += character;
    }
    lines.push(line);
  }
  return lines;
}

export async function renderEmployeePayslipPdf(payslip: EmployeePayslip): Promise<Uint8Array> {
  return renderPayslipsPdf([payslip]);
}

export async function renderPayslipsPdf(payslips: EmployeePayslip[]): Promise<Uint8Array> {
  if (!payslips.length || payslips.length > 100) throw new PdfExportError("Sélectionnez entre 1 et 100 fiches pour le PDF.");
  const document = await PDFDocument.create();
  document.setTitle("Fiches de paie internes");
  document.setCreator(PRODUCT_NAME);
  const regular = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);
  const logos = await embedIssuerLogos(document, payslips);
  // Assigned by addIssuerPage before anything is written.
  let page!: PDFPage;
  let y = 790;
  let palette = issuerPalette(null);
  const newPage = () => {
    if (document.getPageCount() >= 500) throw new PdfExportError("Document trop volumineux. Réduisez la sélection.");
    page = document.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    return page;
  };
  // Continuation page of the current payslip: keeps a rule in its issuer's colour.
  const addPage = () => {
    newPage().drawRectangle({ x: 0, y: PAGE_HEIGHT - CONTINUATION_RULE_HEIGHT, width: PAGE_WIDTH, height: CONTINUATION_RULE_HEIGHT, color: palette.brand });
    y = 790;
  };
  // First page of a payslip: a band in the issuer's colour naming the entity and the group.
  const addIssuerPage = (entity: ManagingEntity | null, issuerName: string) => {
    palette = issuerPalette(entity);
    const top = newPage();
    top.drawRectangle({ x: 0, y: PAGE_HEIGHT - BAND_HEIGHT, width: PAGE_WIDTH, height: BAND_HEIGHT, color: palette.brand });
    top.drawRectangle({ x: 0, y: PAGE_HEIGHT - BAND_HEIGHT - ACCENT_HEIGHT, width: PAGE_WIDTH, height: ACCENT_HEIGHT, color: palette.accent });
    const logo = entity && logos[entity];
    let issuerX = MARGIN;
    if (logo) {
      const { width, height } = logo.scaleToFit(80, BAND_HEIGHT - 12);
      const logoY = PAGE_HEIGHT - (BAND_HEIGHT + height) / 2;
      top.drawRectangle({ x: MARGIN, y: logoY, width, height, color: WHITE });
      top.drawImage(logo, { x: MARGIN, y: logoY, width, height });
      issuerX += width + 12;
    }
    top.drawText(issuerName, { x: issuerX, y: PAGE_HEIGHT - 36, size: 18, font: bold, color: WHITE });
    // The group signs every entity's documents; alone, it is already the issuer.
    if (entity) {
      const width = regular.widthOfTextAtSize(GROUP_BRAND.name, 10);
      top.drawText(GROUP_BRAND.name, { x: PAGE_WIDTH - MARGIN - width, y: PAGE_HEIGHT - 33, size: 10, font: regular, color: WHITE });
    }
    y = PAGE_HEIGHT - BAND_HEIGHT - ACCENT_HEIGHT - 44;
  };
  const write = (text: string, size = 10, strong = false) => {
    const font = strong ? bold : regular;
    const lines = wrap(text, font, size, 491);
    for (const line of lines) {
      if (y < 75) addPage();
      page.drawText(line, { x: MARGIN, y, size, font, color: rgb(0.12, 0.18, 0.23) });
      y -= size + 6;
    }
  };
  for (const payslip of payslips) {
    const model = toPayslipDocumentModel(payslip);
    addIssuerPage(model.managingEntity, model.issuerName);
    write(model.companyLabel, 20, true);
    write("Document interne - ne constitue pas un bulletin légal", 9);
    y -= 16;
    write(model.employeeName, 15, true);
    // Standard PDF fonts cannot encode "→", hence the plain " au " separator.
    write(`Période : ${formatPeriod(model.periodStart, model.periodEnd, { separator: " au " })}`);
    write(`Publiée le ${formatDateTime(model.publishedAt)}`);
    write("Montants en ariary (MGA)", 9);
    write(`Référence : ${model.id}`, 8);
    y -= 18;
    write(`Brut : ${money(model.grossAmount)}`, 12, true);
    write(`Retenues : ${money(model.deductionsTotal)}`, 12);
    write(`Net : ${money(model.netAmount)}`, 15, true);
    y -= 20;
    write("Détail des rubriques", 13, true);
    if (!model.payItems.length) write("Aucune rubrique détaillée.");
    for (const item of model.payItems) {
      const category = PAY_ITEM_CATEGORY_LABEL[item.category];
      write(category && category !== item.label ? `${item.label} (${category})` : item.label, 10, true);
      write("amount" in item ? money(item.amount) : item.text);
      y -= 5;
    }
  }
  const pages = document.getPages();
  pages.forEach((item, index) => item.drawText(`Usage interne | ${index + 1} / ${pages.length}`, { x: MARGIN, y: 35, size: 8, font: regular, color: rgb(0.4, 0.45, 0.5) }));
  if (pages.length > 500) throw new PdfExportError("Document trop volumineux. Réduisez la sélection.");
  return document.save();
}
