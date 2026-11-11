import * as XLSX from "xlsx";
import { assertSafeXlsxContainer } from "@/lib/payroll/xlsx-guard";
import { canonicalEmployeeId } from "./identity";
import { EmployeeImportInputError, EMPLOYEE_IMPORT_MAX_BYTES, EMPLOYEE_IMPORT_MAX_ROWS, EmployeeImportIdentitySchema, type EmployeeImportRow } from "./import-schema";

export async function parseEmployeeImport(file: File): Promise<EmployeeImportRow[]> {
  if (!file.name.toLowerCase().endsWith(".xlsx")) throw new EmployeeImportInputError("Utilisez le modèle XLSX salariés, indépendant des fichiers de paie.");
  if (!file.size || file.size > EMPLOYEE_IMPORT_MAX_BYTES) throw new EmployeeImportInputError("Le fichier doit contenir entre 1 octet et 4 Mo.");
  try { await assertSafeXlsxContainer(file); } catch { throw new EmployeeImportInputError("Classeur XLSX invalide ou trop complexe."); }
  let workbook: XLSX.WorkBook;
  try { workbook = XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: "array", cellFormula: true, cellNF: true, cellText: true, cellHTML: false, bookVBA: false }); }
  catch { throw new EmployeeImportInputError("Le classeur XLSX ne peut pas être lu."); }
  if (workbook.SheetNames.length !== 1 || workbook.SheetNames[0] !== "salaries") throw new EmployeeImportInputError("Conservez une seule feuille nommée « salaries ».");
  const sheet = workbook.Sheets.salaries;
  const populated = new Map<number, Map<number, XLSX.CellObject>>();
  for (const [address, cell] of Object.entries(sheet)) {
    if (!/^[A-Z]+\d+$/.test(address) || (cell.v == null && !cell.f)) continue;
    const { r, c } = XLSX.utils.decode_cell(address);
    if (c > 4) throw new EmployeeImportInputError("Utilisez le modèle salariés v1 (3 colonnes) ou v2 (5 colonnes).");
    const row = populated.get(r + 1) ?? new Map<number, XLSX.CellObject>(); row.set(c, cell); populated.set(r + 1, row);
  }
  const extended = populated.get(1)?.has(3) || populated.get(1)?.has(4);
  const columns = extended ? ["matricule", "nom_complet", "email", "requested_access_mode", "notification_mode"] as const : ["matricule", "nom_complet", "email"] as const;
  if (!columns.every((name, column) => populated.get(1)?.get(column)?.v === name && !populated.get(1)?.get(column)?.f)) throw new EmployeeImportInputError("En-têtes attendus : matricule, nom_complet, email, puis requested_access_mode et notification_mode pour le modèle v2.");
  const result: EmployeeImportRow[] = [];
  for (const [number, cells] of [...populated].sort(([a], [b]) => a - b)) {
    if (number === 1) continue;
    if (result.length >= EMPLOYEE_IMPORT_MAX_ROWS) throw new EmployeeImportInputError("Le fichier dépasse 1 000 lignes salariés.");
    if ([...cells.keys()].some(column => column >= columns.length)) throw new EmployeeImportInputError("Le nombre de colonnes doit correspondre au modèle v1 ou v2 choisi.");
    const issues: string[] = [];
    const values = columns.map((name, column) => {
      const cell = cells.get(column);
      if (cell?.f || cell?.t === "e") issues.push(`${name} : les formules et erreurs Excel sont interdites. Remplacez-les par du texte.`);
      if (name === "matricule" && cell && cell.t !== "s") issues.push("Le matricule doit être une cellule texte pour préserver ses zéros initiaux.");
      return String(cell?.v ?? "").trim().slice(0, column === 0 ? 200 : 512);
    });
    const raw = { matricule: canonicalEmployeeId(values[0]), nom_complet: values[1], email: values[2].toLowerCase() || null, requested_access_mode: values[3] || "EMAIL_LINK", notification_mode: values[4] || "EMAIL" };
    const parsed = EmployeeImportIdentitySchema.safeParse(raw);
    if (!parsed.success) issues.push(...parsed.error.issues.map((issue) => `${issue.path.join(".")} : ${issue.message}`));
    result.push({ row_number: number, ...(parsed.success ? parsed.data : { ...raw, requested_access_mode: undefined, notification_mode: undefined }), issues });
  }
  if (!result.length) throw new EmployeeImportInputError("Le fichier ne contient aucun salarié.");
  return result;
}

export function buildEmployeeImportTemplate(version: 1 | 2 = 2): Uint8Array {
  const sheet = XLSX.utils.aoa_to_sheet(version === 1 ? [["matricule", "nom_complet", "email"], ["00001", "Exemple Salarié", "salarie@example.com"]] : [["matricule", "nom_complet", "email", "requested_access_mode", "notification_mode"], ["00001", "Exemple Salarié", "salarie@example.com", "EMAIL_LINK", "EMAIL"], ["00002", "Exemple accompagné", "", "ASSISTED_PASSWORD", "MANUAL"]]);
  sheet.A2.z = "@";
  if (version === 2) sheet.A3.z = "@";
  sheet["!cols"] = [{ wch: 20 }, { wch: 40 }, { wch: 40 }, ...(version === 2 ? [{ wch: 28 }, { wch: 24 }] : [])];
  const workbook = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(workbook, sheet, "salaries");
  return XLSX.write(workbook, { type: "array", bookType: "xlsx", compression: true });
}
