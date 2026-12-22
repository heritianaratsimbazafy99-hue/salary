import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";

import InvitationPage from "@/app/auth/invitation/page";

const { presentation } = vi.hoisted(() => ({ presentation: vi.fn() }));
vi.mock("@/lib/employees/activation", () => ({
  isInvitationToken: (value: string) => value === "valid-token",
  getInvitationPresentation: presentation,
}));
vi.mock("@/app/auth/invitation/actions", () => ({ activateEmployee: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("invitation issuer", () => {
  it.each([
    ["smilebox", "Smilebox", "madajob"],
    ["madajob", "Madajob", "smilebox"],
  ])("uses the %s invitation, ignoring the URL's brand", async (entity, name, other) => {
    presentation.mockResolvedValueOnce({ state: "pending", entity });
    render(await InvitationPage({ searchParams: Promise.resolve({ token: "valid-token", brand: other }) }));
    expect(presentation).toHaveBeenCalledExactlyOnceWith("valid-token");
    expect(screen.getByRole("main")).toHaveAttribute("data-brand", entity);
    expect(screen.getByRole("main")).toHaveTextContent(`${name} vous a envoyé cette invitation`);
    expect(screen.getByRole("main").textContent?.toLowerCase()).not.toContain(other);
    expect(screen.getByRole("textbox", { name: "Email professionnel" })).toBeEnabled();
  });

  it("ignores an invalid token without looking up any invitation", async () => {
    render(await InvitationPage({ searchParams: Promise.resolve({ token: "bad", brand: "smilebox" }) }));
    expect(presentation).not.toHaveBeenCalled();
    expect(screen.getByRole("main")).toHaveAttribute("data-brand", "trio");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("shows the group and hides the form if invitation verification fails", async () => {
    presentation.mockRejectedValueOnce(new Error("offline"));
    render(await InvitationPage({ searchParams: Promise.resolve({ token: "valid-token" }) }));
    expect(screen.getByRole("main")).toHaveAttribute("data-brand", "trio");
    expect(screen.getByRole("alert")).toHaveTextContent("Impossible de vérifier");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });
});
