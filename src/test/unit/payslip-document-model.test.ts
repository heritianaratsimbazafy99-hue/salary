import { describe, expect, it, vi } from "vitest";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import { toPayslipDocumentModel } from "@/lib/payslips/document-model";
import { renderEmployeePayslipPdf, renderPayslipsPdf } from "@/lib/payslips/pdf";
import type { EmployeePayslip } from "@/lib/payslips/employee";
import { PRODUCT_NAME, type ManagingEntity } from "@/lib/brand/brand";
vi.mock("server-only", () => ({}));

const payslip: EmployeePayslip = {
  id: "fiche-1", employeeName: "Élodie Rakoto", periodStart: "2026-06-01", periodEnd: "2026-06-30", periodLabel: "Juin 2026", publishedAt: "2026-06-30T10:00:00Z",
  grossAmount: 2500.75, deductionsTotal: 500.25, netAmount: 2000.5, managingEntity: "madajob",
  payItems: [{ id: "1", label: "Salaire", category: "gain", amount: 2500.75 }, { id: "2", label: "Remarque", category: "information", text: "Présence complète" }],
};

describe("payslip document and PDF", () => {
  it("preserves exact data and copies pay items", () => {
    const model = toPayslipDocumentModel(payslip);
    expect(model).toMatchObject(payslip);
    expect(model.companyLabel).toBe("Fiche de paie interne · Madajob");
    expect(model.issuerName).toBe("Madajob");
    expect(model.payItems).not.toBe(payslip.payItems);
  });
  it("names the issuer of the document, the group when the entity is unknown", () => {
    expect(toPayslipDocumentModel({ ...payslip, managingEntity: "smilebox" }).companyLabel).toBe("Fiche de paie interne · Smilebox");
    const group = toPayslipDocumentModel({ ...payslip, managingEntity: null });
    expect(group.companyLabel).toBe("Fiche de paie interne · Groupe TRIO");
    expect(group.issuerName).toBe("Groupe TRIO");
    // Objects built before the attribution existed carry no entity at all.
    const { managingEntity: _omitted, ...legacy } = payslip;
    void _omitted;
    expect(toPayslipDocumentModel(legacy as EmployeePayslip)).toMatchObject({ managingEntity: null, companyLabel: "Fiche de paie interne · Groupe TRIO" });
  });
  it.each<[string, ManagingEntity | null]>([["Madajob", "madajob"], ["Smilebox", "smilebox"], ["Groupe TRIO", null]])(
    "renders a valid PDF branded for %s", async (_issuer, managingEntity) => {
      const bytes = await renderEmployeePayslipPdf({ ...payslip, managingEntity });
      expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
      const document = await PDFDocument.load(bytes);
      expect(document.getPageCount()).toBe(1);
      expect(document.getCreator()).toBe(PRODUCT_NAME);
    },
  );
  it("draws each issuer's band in its own colour and keeps the internal-document notice", async () => {
    const contents = await Promise.all(([["madajob", "Madajob"], ["smilebox", "Smilebox"], [null, "Groupe TRIO"]] as const).map(
      async ([managingEntity, issuer]) => ({ issuer, text: await pageContent(await renderEmployeePayslipPdf({ ...payslip, managingEntity }), 0) }),
    ));
    // Fill colours of the issuer band, as pdf-lib writes them (r g b rg).
    expect(contents[0].text).toContain(fillOperator([37, 89, 136]));
    expect(contents[1].text).toContain(fillOperator([194, 73, 4]));
    expect(contents[2].text).toContain(fillOperator([0, 105, 180]));
    expect(contents[0].text).not.toContain(fillOperator([194, 73, 4]));
    for (const { issuer, text } of contents) {
      expect(text).toContain(hex(issuer));
      expect(text).toContain(hex("Groupe TRIO"));
      expect(text).toContain(hex("Document interne - ne constitue pas un bulletin légal"));
    }
  });
  it("brands every payslip of a batch with its own issuer, continuation pages included", async () => {
    const long = { ...payslip, managingEntity: "smilebox" as const, payItems: Array.from({ length: 80 }, (_, index) => ({ id: String(index), category: "information", label: `Rubrique ${index}`, text: "Texte" })) };
    const bytes = await renderPayslipsPdf([long, payslip]);
    const document = await PDFDocument.load(bytes);
    const pages = document.getPageCount();
    expect(pages).toBeGreaterThan(2);
    expect(await pageContent(bytes, 0)).toContain(fillOperator([194, 73, 4]));
    expect(await pageContent(bytes, 1)).toContain(fillOperator([194, 73, 4]));
    expect(await pageContent(bytes, 1)).not.toContain(hex("Smilebox"));
    const last = await pageContent(bytes, pages - 1);
    expect(last).toContain(fillOperator([37, 89, 136]));
    expect(last).toContain(hex("Madajob"));
  });
  it("draws only the matching logo per payslip and reuses the image for repeated issuers", async () => {
    const smilebox = { ...payslip, managingEntity: "smilebox" as const };
    const bytes = await renderPayslipsPdf([smilebox, payslip, { ...payslip, managingEntity: null }, smilebox]);
    const document = await PDFDocument.load(bytes);
    const images = document.getPages().map((page) => {
      const resources = page.node.Resources()?.lookupMaybe(PDFName.of("XObject"), PDFDict);
      return resources?.values() ?? [];
    });
    expect(images.map((refs) => refs.length)).toEqual([1, 1, 0, 1]);
    expect(images[0][0]).toBe(images[3][0]);
    for (const [index, width, height] of [[0, 259, 160], [1, 882, 812]]) {
      const image = document.context.lookup(images[index][0]);
      if (!(image instanceof PDFRawStream)) throw new Error("Missing issuer image");
      expect(image.dict.lookup(PDFName.of("Width"), PDFNumber).asNumber()).toBe(width);
      expect(image.dict.lookup(PDFName.of("Height"), PDFNumber).asNumber()).toBe(height);
      expect(await pageContent(bytes, index)).toContain(" Do");
    }
  });
  it("handles no pay items and renders a real PDF", async () => {
    const bytes = await renderEmployeePayslipPdf({ ...payslip, payItems: [] });
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    const document = await PDFDocument.load(bytes);
    expect(document.getPageCount()).toBe(1);
  });
  it("paginates long rubrics and separates employees", async () => {
    const long = { ...payslip, payItems: Array.from({ length: 80 }, (_, index) => ({ id: String(index), category: "information", label: `Rubrique ${index}`, text: "Texte détaillé ".repeat(10) })) };
    const bytes = await renderPayslipsPdf([long, payslip]);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(3);
  });
  it("renders human dates and category labels with the standard PDF font", async () => {
    const bytes = await renderEmployeePayslipPdf({
      ...payslip,
      periodStart: "2026-12-15",
      periodEnd: "2027-01-14",
      payItems: [{ id: "1", label: "Prime", category: "OVERTIME", amount: 10 }],
    });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
  });
  it("rejects unrepresentable text without silently replacing names", async () => {
    await expect(renderEmployeePayslipPdf({ ...payslip, employeeName: "社員" })).rejects.toThrow("caractère");
  });
  it("rejects invalid numbers and oversized batches", async () => {
    expect(() => toPayslipDocumentModel({ ...payslip, netAmount: NaN })).toThrow();
    await expect(renderPayslipsPdf(Array(101).fill(payslip))).rejects.toThrow("100 fiches");
  });
});

/** pdf-lib writes Helvetica text as hex strings of WinAnsi codes. */
function hex(text: string) {
  return [...text].map((character) => character.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")).join("");
}

function fillOperator([red, green, blue]: [number, number, number]) {
  return `${red / 255} ${green / 255} ${blue / 255} rg`;
}

/** Drawing operators of one page, inflated so colours and text can be read back. */
async function pageContent(bytes: Uint8Array, index: number) {
  const document = await PDFDocument.load(bytes);
  const contents = document.getPage(index).node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray().map((ref) => document.context.lookup(ref)) : [contents];
  return streams
    .map((stream) => (stream instanceof PDFRawStream ? new TextDecoder("latin1").decode(decodePDFRawStream(stream).decode()) : ""))
    .join("\n");
}
