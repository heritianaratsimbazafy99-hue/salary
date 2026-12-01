import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AdminForm } from "@/lib/admin/AdminForm";

afterEach(cleanup);

it("retains an edited assignment across successive server action submissions", async () => {
  const completeSubmissions: Array<(result: { success: string }) => void> = [];
  const action = vi.fn<(data: FormData) => Promise<{ success: string }>>(
    () => new Promise((resolve) => { completeSubmissions.push(resolve); }),
  );
  render(<AdminForm action={action} label="Modifier">
    <select aria-label="Agence" name="agencyId" defaultValue="old"><option value="old">Ancienne</option><option value="new">Nouvelle</option></select>
    <input aria-label="Actif" name="isActive" type="checkbox" defaultChecked />
    <button type="submit">Enregistrer</button>
  </AdminForm>);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "new" } });
  fireEvent.submit(screen.getByRole("form"));
  expect(action).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("status")).toHaveTextContent("Enregistrement…");
  expect(screen.getByRole("button")).toBeDisabled();
  // Complete the server response inside async act so React flushes the action
  // transition before assertions, without racing waitFor's wall-clock timeout.
  await act(async () => { completeSubmissions[0]({ success: "Enregistré" }); });
  expect(screen.getByRole("status")).toHaveTextContent("Enregistré");
  expect(screen.getByRole("button")).toBeEnabled();
  expect(screen.getByRole("combobox")).toHaveValue("new");
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.submit(screen.getByRole("form"));
  expect(action).toHaveBeenCalledTimes(2);
  expect(action.mock.calls[1][0].get("agencyId")).toBe("new");
  expect(action.mock.calls[1][0].get("isActive")).toBeNull();
  await act(async () => { completeSubmissions[1]({ success: "Enregistré" }); });
  expect(screen.getByRole("status")).toHaveTextContent("Enregistré");
  expect(screen.getByRole("combobox")).toHaveValue("new");
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  expect(screen.getByRole("button")).toBeEnabled();
});
