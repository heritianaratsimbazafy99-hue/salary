import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ColumnMappingForm } from "@/components/imports/ColumnMappingForm";
import { ManualCorrectionForm } from "@/components/imports/ManualCorrectionForm";
import { PayrollImportUploadForm } from "@/components/imports/PayrollImportUploadForm";
import { AccessDenied } from "@/components/shell/AccessDenied";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const row = { id: "row-1", employeeName: "Aina", grossAmount: 100, deductionsTotal: 10, netAmount: 90, updatedAt: "2026-12-01T00:00:00Z" };

describe("ManualCorrectionForm", () => {
  it("blocks resubmitting an outdated row after a conflict and offers a reload", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(409, { error: { message: "Cette ligne a été modifiée entre-temps. Rechargez la page puis refaites la correction.", details: { reason: "STALE_ROW" } } }));
    vi.stubGlobal("fetch", fetchMock);
    render(<ManualCorrectionForm importId="import-1" row={row} />);
    fireEvent.click(screen.getByRole("button", { name: "Corriger Aina" }));
    fireEvent.change(screen.getByLabelText("Motif"), { target: { value: "Erreur de saisie" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer la correction" }));

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("modifiée entre-temps"));
    expect(screen.getByRole("button", { name: "Enregistrer la correction" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Recharger la page" })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("never shows a JSON parsing error for a gateway timeout page", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<html>504 Gateway Timeout</html>", { status: 504 })));
    render(<ManualCorrectionForm importId="import-1" row={row} />);
    fireEvent.click(screen.getByRole("button", { name: "Corriger Aina" }));
    fireEvent.change(screen.getByLabelText("Motif"), { target: { value: "Erreur de saisie" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer la correction" }));

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("trop de temps à répondre"));
    expect(screen.getByRole("alert")).not.toHaveTextContent(/SyntaxError|JSON/);
    expect(screen.getByRole("button", { name: "Enregistrer la correction" })).toBeEnabled();
  });
});

describe("ColumnMappingForm", () => {
  it("lets the manager continue when every column is already recognised", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { data: { importId: "import-1", mappedColumnCount: 0, status: "READY_FOR_PREVIEW" } }));
    vi.stubGlobal("fetch", fetchMock);
    render(<ColumnMappingForm importId="import-1" unknownColumns={[]} />);

    fireEvent.click(screen.getByRole("button", { name: "Continuer" }));

    await waitFor(() => expect(assign).toHaveBeenCalledWith("/manager/imports/import-1"));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ mappings: [] });
  });

  it("shows the server message in French when the list is refused", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(422, { error: { message: "Associez chaque colonne non reconnue à une catégorie avant de continuer (1 restante)." } })));
    render(<ColumnMappingForm importId="import-1" unknownColumns={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Continuer" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Associez chaque colonne"));
  });
});

describe("PayrollImportUploadForm", () => {
  it("reports a network failure in French", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const { container } = render(<PayrollImportUploadForm agencyId="agency-1" />);
    fireEvent.submit(container.querySelector("form")!);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Connexion impossible. Vérifiez votre réseau puis réessayez."));
  });
});

describe("AccessDenied", () => {
  it("uses accents and sends a known role back to its own space", () => {
    render(<AccessDenied context="Espace manager" role="employee" />);
    expect(screen.getByRole("heading", { name: "Accès refusé" })).toBeInTheDocument();
    expect(screen.getByText("Votre rôle ne permet pas d’ouvrir cette page.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Retour à mon espace" })).toHaveAttribute("href", "/employee/payslips");
  });

  it("falls back to the home page without a role", () => {
    render(<AccessDenied context="Espace manager" />);
    expect(screen.getByRole("link", { name: "Retour à l’accueil" })).toHaveAttribute("href", "/");
  });
});
