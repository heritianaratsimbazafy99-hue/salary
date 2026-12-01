import { cleanup, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const helpMocks = vi.hoisted(() => ({ getCurrentActor: vi.fn() }));

vi.mock("next/navigation", () => ({
  redirect: vi.fn((href: string) => {
    throw new Error(`NEXT_REDIRECT:${href}`);
  }),
  usePathname: () => "/help",
}));
vi.mock("@/lib/admin/auth", () => ({ getCurrentActor: helpMocks.getCurrentActor }));
vi.mock("@/app/auth/logout/actions", () => ({ logout: vi.fn() }));

describe("HelpPage", () => {
  beforeEach(() => {
    cleanup();
    vi.resetModules();
    helpMocks.getCurrentActor.mockReset();
  });

  it("is readable without signing in and links back to the sign-in page", async () => {
    helpMocks.getCurrentActor.mockRejectedValue(new Error("Authentification requise."));
    const { default: HelpPage } = await import("@/app/help/page");

    render(await HelpPage());

    expect(screen.getByRole("heading", { level: 1, name: "Guide d’utilisation" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Retour à la connexion/ }).getAttribute("href")).toBe("/auth/login");
    expect(screen.getByRole("heading", { name: "Obtenir de l’aide" })).toBeTruthy();
    // Role-specific sections stay reserved to signed-in users.
    expect(screen.queryByRole("heading", { name: "Préparer et publier une paie" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Se déconnecter/ })).toBeNull();
  });

  it("falls back to the public guide when the profile cannot be resolved", async () => {
    helpMocks.getCurrentActor.mockRejectedValue(new Error("Accès refusé."));
    const { default: HelpPage } = await import("@/app/help/page");

    render(await HelpPage());

    expect(screen.getByRole("heading", { level: 1, name: "Guide d’utilisation" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Préparer et publier une paie" })).toBeNull();
  });

  it("keeps the role-specific sections for signed-in managers", async () => {
    helpMocks.getCurrentActor.mockResolvedValue({ id: "manager-1", role: "agency_manager" });
    const { default: HelpPage } = await import("@/app/help/page");

    render(await HelpPage());

    expect(screen.getByRole("heading", { name: "Préparer et publier une paie" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Retour à la connexion/ })).toBeNull();
  });
});
