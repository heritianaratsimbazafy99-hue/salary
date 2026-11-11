import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ issue: vi.fn(), recover: vi.fn(), reconcile: vi.fn() }));
vi.mock("@/components/assisted-access/actions", () => ({ issueAccessAction: mocks.issue, requestRecoveryAction: mocks.recover, reconcileAccessAction: mocks.reconcile }));
import { IssueTicketForm } from "@/components/assisted-access/OperatorForms";
const ticket = "a".repeat(64);
beforeEach(() => { vi.clearAllMocks(); mocks.issue.mockResolvedValue({ issued: { ticket, login_identifier: "MP-0123456789ABCDEF", expires_at: "2026-11-12T00:00:00Z", revision: 1 } }); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });
async function issue() {
  fireEvent.submit(screen.getByRole("form", { name: "Préparer un ticket accompagné" }));
  await waitFor(() => expect(screen.getByTestId("assisted-ticket")).toHaveTextContent(ticket));
}
describe("confidential ticket operator presentation", () => {
  it("never offers an agency operator a reset or phone-change operation", () => {
    render(<IssueTicketForm employeeId="employee-1" hr={false} enrollmentEnabled enrolled={false} />);
    expect(screen.queryByRole("option", { name: "Récupération du mot de passe" })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Changement du numéro personnel" })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Numéro personnel vérifié" })).toHaveAttribute("type", "tel");
  });
  it("disables initial enrollment but keeps RH recovery available with a closed pilot", () => {
    render(<IssueTicketForm employeeId="employee-1" hr enrollmentEnabled={false} enrolled />);
    expect(screen.getByRole("button", { name: "Préparer le ticket confidentiel" })).toBeEnabled();
    fireEvent.change(screen.getByRole("combobox", { name: "Opération" }), { target: { value: "ACTIVATION" } });
    expect(screen.getByRole("button", { name: "Préparer le ticket confidentiel" })).toBeDisabled();
  });
  it("clears a receipt permanently on operator dismissal without reissuing it", async () => {
    render(<IssueTicketForm employeeId="employee-1" hr={false} enrollmentEnabled enrolled={false} />);
    await issue();
    expect(mocks.issue).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Masquer définitivement le ticket" }));
    expect(screen.queryByTestId("assisted-ticket")).not.toBeInTheDocument();
    expect(mocks.issue).toHaveBeenCalledTimes(1);
    expect(localStorage).toBeUndefined();
  });
  it("clears the receipt on pagehide so a browser history restore cannot display it", async () => {
    render(<IssueTicketForm employeeId="employee-1" hr={false} enrollmentEnabled enrolled={false} />);
    await issue(); act(() => window.dispatchEvent(new Event("pagehide")));
    expect(screen.queryByTestId("assisted-ticket")).not.toBeInTheDocument();
  });
  it("automatically removes the one-time receipt after two minutes", async () => {
    vi.useFakeTimers();
    render(<IssueTicketForm employeeId="employee-1" hr={false} enrollmentEnabled enrolled={false} />);
    await act(async () => { fireEvent.submit(screen.getByRole("form", { name: "Préparer un ticket accompagné" })); });
    expect(screen.getByTestId("assisted-ticket")).toHaveTextContent(ticket);
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(screen.queryByTestId("assisted-ticket")).not.toBeInTheDocument();
  });
});
