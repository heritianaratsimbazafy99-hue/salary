import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  createServerClient: vi.fn(),
  redirect: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createServerClient }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect, usePathname: () => "/hr/agencies" }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));

const AGENCY_A = "00000000-0000-4000-8000-000000000101";
const AGENCY_B = "00000000-0000-4000-8000-000000000102";
const AGENCY_C = "00000000-0000-4000-8000-000000000103";

type AgencyRow = { id: string; name: string; code: string; is_active: boolean; managing_entity: unknown };

/** One server client for both lookups: the actor's profile and the agencies list. */
function serverClient(role: string, rows: AgencyRow[] = [], listError: unknown = null) {
  const order = vi.fn(async () => ({ data: rows, error: listError }));
  const select = vi.fn((columns: string) => {
    void columns;
    return {
      eq: vi.fn(() => ({ single: vi.fn(async () => ({ data: { id: "00000000-0000-4000-8000-000000000001", role }, error: null })) })),
      order,
    };
  });
  return {
    client: {
      auth: { getClaims: vi.fn(async () => ({ data: { claims: { sub: "00000000-0000-4000-8000-0000000000aa" } }, error: null })) },
      from: vi.fn(() => ({ select })),
    },
    order,
    select,
  };
}

function adminClient(error: unknown = null) {
  return { rpc: vi.fn(async () => ({ data: AGENCY_A, error })) };
}

beforeEach(() => {
  cleanup();
  vi.resetModules();
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.redirect.mockImplementation((href: string) => { throw new Error(`NEXT_REDIRECT:${href}`); });
});

describe("agencies module — managing entity", () => {
  it("passes the entity to the six-argument RPC on create and update", async () => {
    mocks.createServerClient.mockResolvedValue(serverClient("hr_central").client);
    const admin = adminClient();
    mocks.createAdminClient.mockReturnValue(admin);
    const { saveAgency, createAgency } = await import("@/lib/admin/agencies");

    await saveAgency({ name: " Airtel Antananarivo ", code: "air-tnr", managingEntity: "smilebox" });
    expect(admin.rpc).toHaveBeenLastCalledWith("admin_save_agency", {
      p_actor_id: "00000000-0000-4000-8000-000000000001", p_agency_id: null,
      p_name: "Airtel Antananarivo", p_code: "AIR-TNR", p_active: true, p_managing_entity: "smilebox",
    });

    await saveAgency({ id: AGENCY_A, name: "Huawei", code: "HUA", isActive: false, managingEntity: "madajob" });
    expect(admin.rpc).toHaveBeenLastCalledWith("admin_save_agency", {
      p_actor_id: "00000000-0000-4000-8000-000000000001", p_agency_id: AGENCY_A,
      p_name: "Huawei", p_code: "HUA", p_active: false, p_managing_entity: "madajob",
    });
    expect(createAgency).toBe(saveAgency);
  });

  it.each(["", "trio", "MADAJOB", " smilebox ", "madajob,smilebox"])("rejects the invalid entity %j before any database access", async (managingEntity) => {
    const { saveAgency } = await import("@/lib/admin/agencies");
    await expect(saveAgency({ name: "Agence", code: "AG", managingEntity })).rejects.toThrow("Champs invalides.");
    expect(mocks.createServerClient).not.toHaveBeenCalled();
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it("rejects a missing entity even when the caller bypasses the types", async () => {
    const { saveAgency } = await import("@/lib/admin/agencies");
    await expect(saveAgency({ name: "Agence", code: "AG" } as never)).rejects.toThrow("Champs invalides.");
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it("keeps the role check ahead of the service client and the existing error messages", async () => {
    mocks.createServerClient.mockResolvedValue(serverClient("agency_manager").client);
    const { saveAgency } = await import("@/lib/admin/agencies");
    await expect(saveAgency({ name: "Agence", code: "AG", managingEntity: "smilebox" })).rejects.toThrow("Action non autorisee.");
    expect(mocks.createAdminClient).not.toHaveBeenCalled();

    mocks.createServerClient.mockResolvedValue(serverClient("super_admin").client);
    mocks.createAdminClient.mockReturnValue(adminClient({ code: "23505", message: "duplicate" }));
    await expect(saveAgency({ name: "Agence", code: "AG", managingEntity: "madajob" })).rejects.toThrow("Ce code agence est déjà utilisé.");
    mocks.createAdminClient.mockReturnValue(adminClient({ code: "P0001", message: "invalid_input" }));
    await expect(saveAgency({ name: "Agence", code: "AG", managingEntity: "madajob" })).rejects.toThrow("Impossible d'enregistrer l'agence.");
  });

  it("selects the column and falls back to the default entity for unknown values", async () => {
    const server = serverClient("hr_central", [
      { id: AGENCY_A, name: "Airtel", code: "AIR", is_active: true, managing_entity: "smilebox" },
      { id: AGENCY_B, name: "Huawei", code: "HUA", is_active: false, managing_entity: "madajob" },
      { id: AGENCY_C, name: "Héritée", code: "OLD", is_active: true, managing_entity: null },
      { id: "00000000-0000-4000-8000-000000000104", name: "Inconnue", code: "UNK", is_active: true, managing_entity: "trio" },
    ]);
    mocks.createServerClient.mockResolvedValue(server.client);
    const { listAgencies } = await import("@/lib/admin/agencies");

    await expect(listAgencies()).resolves.toEqual([
      { id: AGENCY_A, name: "Airtel", code: "AIR", is_active: true, managing_entity: "smilebox" },
      { id: AGENCY_B, name: "Huawei", code: "HUA", is_active: false, managing_entity: "madajob" },
      { id: AGENCY_C, name: "Héritée", code: "OLD", is_active: true, managing_entity: "madajob" },
      { id: "00000000-0000-4000-8000-000000000104", name: "Inconnue", code: "UNK", is_active: true, managing_entity: "madajob" },
    ]);
    expect(server.select).toHaveBeenCalledWith("id,name,code,is_active,managing_entity");
    expect(server.order).toHaveBeenCalledWith("name");
  });

  it("keeps the loading error message", async () => {
    mocks.createServerClient.mockResolvedValue(serverClient("hr_central", [], { message: "boom" }).client);
    const { listAgencies } = await import("@/lib/admin/agencies");
    await expect(listAgencies()).rejects.toThrow("Impossible de charger les agences.");
  });
});

describe("/hr/agencies — managing entity", () => {
  const rows: AgencyRow[] = [
    { id: AGENCY_A, name: "Airtel Antananarivo", code: "AIR-TNR", is_active: true, managing_entity: "smilebox" },
    { id: AGENCY_B, name: "Huawei", code: "HUA", is_active: true, managing_entity: "madajob" },
    { id: AGENCY_C, name: "Airtel Toamasina", code: "AIR-TMM", is_active: false, managing_entity: "smilebox" },
  ];

  async function renderPage(role = "hr_central") {
    mocks.createServerClient.mockResolvedValue(serverClient(role, rows).client);
    const { default: AgenciesPage } = await import("@/app/hr/agencies/page");
    return render(await AgenciesPage());
  }

  it("requires an explicit entity when creating an agency", async () => {
    await renderPage();
    const form = screen.getByRole("form", { name: "Nouvelle agence" });
    const select = within(form).getByRole("combobox", { name: "Entité gestionnaire" }) as HTMLSelectElement;

    expect(select.required).toBe(true);
    expect(select.name).toBe("managingEntity");
    expect(select.value).toBe("");
    expect(within(select).getAllByRole("option").map((option) => [(option as HTMLOptionElement).value, (option as HTMLOptionElement).disabled])).toEqual([
      ["", true], ["madajob", false], ["smilebox", false],
    ]);
    expect(within(select).getByRole("option", { name: /^Madajob/ })).toBeTruthy();
    expect(within(select).getByRole("option", { name: /^Smilebox/ })).toBeTruthy();
  });

  it("brands each agency card and preselects its entity with a uniquely labelled field", async () => {
    const { container } = await renderPage();
    const cards = Array.from(container.querySelectorAll("article"));

    expect(cards.map((card) => card.getAttribute("data-brand"))).toEqual(["smilebox", "madajob", "smilebox"]);
    rows.forEach((row, index) => {
      const select = within(cards[index]).getByRole("combobox", { name: "Entité gestionnaire" }) as HTMLSelectElement;
      expect(select.id).toBe(`entity-${row.id}`);
      expect(select.value).toBe(row.managing_entity);
      expect(select.required).toBe(true);
      expect(within(cards[index]).getByRole("heading", { level: 3 }).parentElement?.textContent).toContain(
        `Entité gestionnaire : ${row.managing_entity === "smilebox" ? "Smilebox" : "Madajob"}`,
      );
    });
    const ids = Array.from(container.querySelectorAll("[id]")).map((element) => element.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("summarises how many agencies each entity runs and explains what the entity changes", async () => {
    await renderPage();
    const summary = screen.getByRole("list", { name: "Répartition des agences par entité gestionnaire" });
    const items = within(summary).getAllByRole("listitem");

    expect(items.map((item) => [item.getAttribute("data-brand"), item.textContent])).toEqual([
      ["madajob", "Madajob· 1 agence"],
      ["smilebox", "Smilebox· 2 agences"],
    ]);
    expect(screen.getByText(/L’entité gestionnaire détermine l’habillage et les formulations/).textContent).toContain("jamais leurs droits d’accès");
  });

  it("submits the chosen entity through the save action", async () => {
    const admin = adminClient();
    mocks.createAdminClient.mockReturnValue(admin);
    const { container } = await renderPage();
    const card = container.querySelectorAll("article")[1];

    fireEvent.change(within(card).getByRole("combobox", { name: "Entité gestionnaire" }), { target: { value: "smilebox" } });
    fireEvent.submit(within(card).getByRole("form", { name: "Modifier l’agence Huawei" }));

    await waitFor(() => expect(admin.rpc).toHaveBeenCalledTimes(1));
    expect(admin.rpc).toHaveBeenCalledWith("admin_save_agency", expect.objectContaining({ p_agency_id: AGENCY_B, p_code: "HUA", p_active: true, p_managing_entity: "smilebox" }));
    expect(await within(card).findByText("Agence enregistrée.")).toBeTruthy();
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/hr/agencies");
  });

  it("reports an invalid entity instead of saving", async () => {
    const admin = adminClient();
    mocks.createAdminClient.mockReturnValue(admin);
    await renderPage();
    const form = screen.getByRole("form", { name: "Nouvelle agence" });

    fireEvent.change(within(form).getByLabelText("Nom de l'agence"), { target: { value: "Nouvelle" } });
    fireEvent.change(within(form).getByLabelText("Code"), { target: { value: "NEW" } });
    fireEvent.submit(form);

    expect(await within(form).findByRole("alert")).toHaveProperty("textContent", "Champs invalides.");
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it("still denies the page to roles that cannot manage agencies", async () => {
    await renderPage("agency_manager");
    expect(screen.getByRole("heading", { name: "Accès refusé" })).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Entité gestionnaire" })).toBeNull();
  });
});
