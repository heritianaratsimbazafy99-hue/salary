import "@testing-library/jest-dom/vitest";
import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const choosePassword = vi.hoisted(() => vi.fn());
vi.mock("@/app/auth/employee/actions", () => ({ employeeChoosePassword: choosePassword }));
import { ActivationForm } from "@/app/auth/employee/ActivationForm";
const identifier = "MP-0123456789ABCDEF";
const ticket = "a".repeat(64);
const fragment = `#identifier=${identifier}&ticket=${ticket}`;
function navigateFragment(hash: string) {
  window.history.replaceState(null, "", `/auth/employee/activate${hash}`);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}
beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/auth/employee/activate");
  choosePassword.mockResolvedValue({ success: "Votre mot de passe est enregistré.", identifier });
});
afterEach(() => { cleanup(); vi.useRealTimers(); window.history.replaceState(null, "", "/"); });
describe("individual link password choice", () => {
  it("keeps the form available beyond ten minutes and clears it after two hours", async () => {
    vi.useFakeTimers();
    await act(async () => { render(<ActivationForm />); navigateFragment(fragment); });
    await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000); });
    expect(screen.getByLabelText("Votre nouveau mot de passe")).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(110 * 60_000); });
    expect(document.querySelector("input")).toBeNull();
    expect(choosePassword).not.toHaveBeenCalled();
  });

  it("clears the initial fragment, survives StrictMode and makes no request on opening", async () => {
    window.history.replaceState(null, "", `/auth/employee/activate${fragment}`);
    await act(async () => { render(<StrictMode><ActivationForm /></StrictMode>); });
    expect(window.location.hash).toBe("");
    expect(screen.getByLabelText("Votre nouveau mot de passe")).toBeInTheDocument();
    expect(document.querySelector('[name="identifier"], [name="ticket"]')).toBeNull();
    expect(document.body.innerHTML).not.toContain(ticket);
    expect(choosePassword).not.toHaveBeenCalled();
  });
  it("asks for the RH link without manual identifier or ticket entry", async () => {
    await act(async () => { render(<ActivationForm />); });
    expect(screen.getByRole("status")).toHaveTextContent("Ouvrez le lien individuel transmis par les RH");
    expect(screen.queryByRole("button", { name: "Enregistrer mon mot de passe" })).not.toBeInTheDocument();
    expect(document.querySelector("input")).toBeNull();
    await act(async () => { navigateFragment("#ticket=malformed"); });
    expect(window.location.hash).toBe("");
    expect(choosePassword).not.toHaveBeenCalled();
  });
  it("submits credentials only with the password, then resets success when another link opens in the same tab", async () => {
    await act(async () => { render(<ActivationForm />); navigateFragment(fragment); });
    fireEvent.change(screen.getByLabelText("Votre nouveau mot de passe"), { target: { value: "Ma phrase confidentielle" } });
    fireEvent.change(screen.getByLabelText("Confirmer le mot de passe"), { target: { value: "Ma phrase confidentielle" } });
    await act(async () => { fireEvent.submit(screen.getByRole("form", { name: "Choisir mon mot de passe" })); });
    expect(choosePassword).toHaveBeenCalledTimes(1);
    const data = choosePassword.mock.calls[0][1] as FormData;
    expect(data.get("identifier")).toBe(identifier); expect(data.get("ticket")).toBe(ticket);
    expect(data.get("password")).toBe("Ma phrase confidentielle");
    expect(screen.getByTestId("activated-employee-identifier")).toHaveTextContent(identifier);
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    await act(async () => { navigateFragment(fragment.replace(ticket, "b".repeat(64))); });
    expect(screen.queryByTestId("activated-employee-identifier")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Votre nouveau mot de passe")).toHaveValue("");
    expect(window.location.hash).toBe("");
    expect(choosePassword).toHaveBeenCalledTimes(1);
  });
  it("discards credentials and entered passwords on pagehide", async () => {
    await act(async () => { render(<ActivationForm />); navigateFragment(fragment); });
    fireEvent.change(screen.getByLabelText("Votre nouveau mot de passe"), { target: { value: "Ma phrase confidentielle" } });
    await act(async () => { window.dispatchEvent(new Event("pagehide")); });
    expect(document.querySelector("input")).toBeNull();
    expect(choosePassword).not.toHaveBeenCalled();
  });
  it("does not clear a newer link when an earlier submission finishes late", async () => {
    let finishEarlier!: (value: { success: string; identifier: string }) => void;
    choosePassword.mockImplementationOnce(() => new Promise((resolve) => { finishEarlier = resolve; }));
    await act(async () => { render(<ActivationForm />); navigateFragment(fragment); });
    await act(async () => { fireEvent.submit(screen.getByRole("form", { name: "Choisir mon mot de passe" })); });
    await act(async () => { navigateFragment(fragment.replace(ticket, "b".repeat(64))); });
    await act(async () => { finishEarlier({ success: "Votre mot de passe est enregistré.", identifier }); });
    expect(screen.getByRole("form", { name: "Choisir mon mot de passe" })).toBeInTheDocument();
    expect(screen.queryByTestId("activated-employee-identifier")).not.toBeInTheDocument();
    expect(window.location.hash).toBe("");
  });

});
