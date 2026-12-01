import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConfirmSubmitButton } from "@/components/ui/ConfirmSubmitButton";

function renderInForm(onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault())) {
  render(
    <form aria-label="Accès" onSubmit={onSubmit}>
      <ConfirmSubmitButton confirmLabel="Confirmer la désactivation" message="Ses fiches deviennent inaccessibles immédiatement.">
        Désactiver l’accès
      </ConfirmSubmitButton>
    </form>,
  );
  return onSubmit;
}

describe("ConfirmSubmitButton", () => {
  afterEach(cleanup);

  it("does not submit on the first click and explains the consequence", () => {
    const onSubmit = renderInForm();

    fireEvent.click(screen.getByRole("button", { name: "Désactiver l’accès" }));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText("Ses fiches deviennent inaccessibles immédiatement.")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Confirmer la désactivation" }));
  });

  it("submits the form only after the explicit confirmation", () => {
    const onSubmit = renderInForm();

    fireEvent.click(screen.getByRole("button", { name: "Désactiver l’accès" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirmer la désactivation" }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("can be cancelled with the button or Escape, returning focus to the trigger", () => {
    const onSubmit = renderInForm();

    fireEvent.click(screen.getByRole("button", { name: "Désactiver l’accès" }));
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(screen.queryByRole("button", { name: "Confirmer la désactivation" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Désactiver l’accès" }));

    fireEvent.click(screen.getByRole("button", { name: "Désactiver l’accès" }));
    fireEvent.keyDown(screen.getByRole("button", { name: "Confirmer la désactivation" }), { key: "Escape" });
    expect(screen.queryByRole("button", { name: "Confirmer la désactivation" })).toBeNull();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
