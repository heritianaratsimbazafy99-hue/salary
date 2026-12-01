import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ issue: vi.fn(), recover: vi.fn(), reconcile: vi.fn() }));
vi.mock("@/components/assisted-access/actions", () => ({ issueAccessAction: mocks.issue, requestRecoveryAction: mocks.recover, reconcileAccessAction: mocks.reconcile }));
import { IssueTicketForm } from "@/components/assisted-access/OperatorForms";
const ticket = "a".repeat(64);
const writeText = vi.fn();
beforeEach(() => { vi.clearAllMocks(); writeText.mockResolvedValue(undefined); Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } }); mocks.issue.mockResolvedValue({ issued: { ticket, login_identifier: "MP-0123456789ABCDEF", expires_at: new Date(Date.now() + 7_200_000).toISOString(), revision: 1 } }); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });
async function issue() {
  fireEvent.submit(screen.getByRole("form", { name: "Préparer un lien individuel" }));
  await waitFor(() => expect(screen.getByTestId("assisted-link-receipt")).toHaveTextContent("Lien individuel prêt à transmettre"));
}
describe("individual link operator presentation", () => {
  it("never offers an agency operator a reset or phone-change operation", () => {
    render(<IssueTicketForm employeeId="employee-1" hr={false} enrollmentEnabled enrolled={false} />);
    expect(screen.queryByRole("option", { name: "Récupération du mot de passe" })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Changement du numéro personnel" })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Numéro personnel vérifié" })).toHaveAttribute("type", "tel");
  });
  it("disables initial enrollment but keeps RH recovery available with a closed pilot", () => {
    render(<IssueTicketForm employeeId="employee-1" hr enrollmentEnabled={false} enrolled />);
    expect(screen.getByRole("button", { name: "Préparer le lien individuel" })).toBeEnabled();
    fireEvent.change(screen.getByRole("combobox", { name: "Opération" }), { target: { value: "ACTIVATION" } });
    expect(screen.getByRole("button", { name: "Préparer le lien individuel" })).toBeDisabled();
  });
  it("clears a receipt permanently on operator dismissal without reissuing it", async () => {
    render(<IssueTicketForm employeeId="employee-1" hr={false} enrollmentEnabled enrolled={false} />);
    await issue();
    expect(mocks.issue).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Masquer définitivement le lien" }));
    expect(screen.queryByTestId("assisted-link-receipt")).not.toBeInTheDocument();
    expect(mocks.issue).toHaveBeenCalledTimes(1);
    expect(localStorage).toBeUndefined();
    expect(writeText).not.toHaveBeenCalled();
  });
  it("clears the receipt on pagehide so a browser history restore cannot display it", async () => {
    render(<IssueTicketForm employeeId="employee-1" hr={false} enrollmentEnabled enrolled={false} />);
    await issue(); act(() => window.dispatchEvent(new Event("pagehide")));
    expect(screen.queryByTestId("assisted-link-receipt")).not.toBeInTheDocument();
  });
  it("automatically removes the one-time receipt after two minutes", async () => {
    vi.useFakeTimers();
    render(<IssueTicketForm employeeId="employee-1" hr={false} enrollmentEnabled enrolled={false} />);
    await act(async () => { fireEvent.submit(screen.getByRole("form", { name: "Préparer un lien individuel" })); });
    expect(screen.getByTestId("assisted-link-receipt")).toHaveTextContent("Lien individuel prêt à transmettre");
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(screen.queryByTestId("assisted-link-receipt")).not.toBeInTheDocument();
  });
  it("copies only on operator request without exposing the secret in the receipt", async () => {
    render(<IssueTicketForm employeeId="employee-1" hr enrollmentEnabled enrolled={false} />);
    await issue();
    expect(document.body.textContent).not.toContain(ticket);
    expect(writeText).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Copier le lien" })); });
    const link = writeText.mock.calls[0][0] as string;
    expect(new URL(link).search).toBe("");
    expect(new URL(link).hash).toBe(`#identifier=MP-0123456789ABCDEF&ticket=${ticket}`);
    expect(screen.getByRole("status")).toHaveTextContent("Lien copié");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Copier le message WhatsApp" })); });
    expect(writeText.mock.calls[1][0]).toContain(link);
    expect(writeText.mock.calls[1][0]).toContain("2 heures après sa création");
    expect(mocks.issue).toHaveBeenCalledTimes(1);
  });
  it("offers a selectable link when automatic clipboard access is unavailable", async () => {
    writeText.mockRejectedValue(new Error("clipboard denied"));
    render(<IssueTicketForm employeeId="employee-1" hr enrollmentEnabled enrolled={false} />);
    await issue();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Copier le lien" })); });
    expect(screen.getByRole("textbox", { name: "Lien individuel à copier" })).toHaveValue(`${window.location.origin}/auth/employee/activate#identifier=MP-0123456789ABCDEF&ticket=${ticket}`);
    fireEvent.click(screen.getByRole("button", { name: "Masquer définitivement le lien" }));
    expect(screen.queryByRole("textbox", { name: "Lien individuel à copier" })).not.toBeInTheDocument();
  });

});
