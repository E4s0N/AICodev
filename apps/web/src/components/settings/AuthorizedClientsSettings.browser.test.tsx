import { RegistryContext } from "@effect/atom-react";
import {
  AuthAdministrativeClientScopes,
  AuthDesktopPreviewControlScope,
  AuthDesktopPreviewLaunchScope,
  AuthDesktopPreviewViewScope,
  AuthStandardClientScopes,
  AuthTerminalOperateScope,
  EnvironmentId,
  managedCapabilityDenial,
  type ManagedPolicySummary,
} from "@aicodev/contracts";
import {
  applyDesktopPreviewCapabilityDependencies,
  summarizeDesktopPreviewCapabilities,
} from "@aicodev/shared/authScopeOptions";
import type { Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { render } from "../../../test/render";
import { AuthorizedClientsHeaderAction, PairingClientsList } from "./AuthorizedClientsSettings";

const localId = EnvironmentId.make("local");
const serviceId = EnvironmentId.make("service");

const state = vi.hoisted(() => ({
  primaryEnvironmentId: null as string | null,
  policiesAtom: null as unknown,
  createPairingCredential: vi.fn(),
}));

vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  usePrimaryEnvironmentId: (() => state.primaryEnvironmentId) as never,
}));
vi.mock(import("../../state/server"), async (original) => {
  const [actual, { Atom }] = await Promise.all([original(), import("effect/reactivity")]);
  const policiesAtom = Atom.make<ReadonlyMap<string, ManagedPolicySummary>>(new Map());
  state.policiesAtom = policiesAtom;
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      configValueAtom: Atom.family((environmentId: EnvironmentId) =>
        Atom.make((get) => {
          const managedPolicy = get(policiesAtom).get(environmentId);
          return managedPolicy === undefined ? undefined : { managedPolicy };
        }),
      ) as never,
    },
  };
});
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => state.createPairingCredential) as never,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: (() => true) as never,
}));

const remoteClientsOff: ManagedPolicySummary = {
  organization: "Example Corp",
  lockedSettings: [],
  limits: { clients: ["desktop"] },
};

function setup(policies: ReadonlyArray<readonly [EnvironmentId, ManagedPolicySummary]>) {
  state.primaryEnvironmentId = localId;
  appAtomRegistry.set(
    state.policiesAtom as Atom.Writable<ReadonlyMap<string, ManagedPolicySummary>>,
    new Map(policies),
  );
}

const renderHeader = (environmentId: EnvironmentId) =>
  render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <AuthorizedClientsHeaderAction
        environmentId={environmentId}
        onPairingLinkCreated={() => {}}
        clientSessions={null}
        isRevokingOtherClients={false}
        onRevokeOtherClients={() => {}}
        delegatableScopes={[]}
      />
    </RegistryContext.Provider>,
  );

describe("AuthorizedClientsHeaderAction", () => {
  const denial = managedCapabilityDenial(remoteClientsOff, "remoteClients")!;

  it("follows the selected service's policy, not the primary's", async () => {
    setup([[serviceId, remoteClientsOff]]);
    await using screen = await renderHeader(serviceId);

    await expect.element(screen.getByRole("group", { name: denial })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Create link" })).toBeDisabled();
  });

  it("creates the link when Enter is pressed in the client label field", async () => {
    setup([]);
    state.createPairingCredential.mockReset();
    state.createPairingCredential.mockReturnValue(new Promise(() => {}));
    await using screen = await render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <AuthorizedClientsHeaderAction
          environmentId={localId}
          onPairingLinkCreated={() => {}}
          clientSessions={null}
          isRevokingOtherClients={false}
          onRevokeOtherClients={() => {}}
          delegatableScopes={[...AuthStandardClientScopes]}
        />
      </RegistryContext.Provider>,
    );
    await screen.getByRole("button", { name: "Create link" }).click();
    const label = screen.getByPlaceholder("e.g. Living room iPad");
    await expect.element(label).toHaveFocus();
    await userEvent.keyboard("iPad{Enter}");

    await vi.waitFor(() => expect(state.createPairingCredential).toHaveBeenCalledTimes(1));
    expect(state.createPairingCredential).toHaveBeenCalledWith(
      expect.objectContaining({ input: expect.objectContaining({ label: "iPad" }) }),
    );
  });

  it("summarizes preview capabilities with risks, dependencies, and selection state", async () => {
    setup([]);
    await using screen = await render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <AuthorizedClientsHeaderAction
          environmentId={localId}
          onPairingLinkCreated={() => {}}
          clientSessions={null}
          isRevokingOtherClients={false}
          onRevokeOtherClients={() => {}}
          delegatableScopes={[...AuthAdministrativeClientScopes]}
        />
      </RegistryContext.Provider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Create link" }));
    const capability = async (scope: string) =>
      page.elementLocator(
        await vi.waitFor(() => {
          const element = document.querySelector(`[data-preview-capability="${scope}"]`);
          expect(element).not.toBeNull();
          return element!;
        }),
      );
    const legacyLaunchNote = () =>
      page.getByText(
        "terminal:operate is selected, so this device can start dev tasks. The desktop asks once before each run.",
      );

    await expect.element(page.getByText("Window preview capabilities")).toBeVisible();
    await expect
      .element(
        page.getByText(
          "Lets this device see a desktop window after someone on this computer approves it.",
        ),
      )
      .toBeVisible();
    await expect.element(page.getByText("Requires View window.")).toBeVisible();
    await expect
      .element(
        page.getByText(
          "Applies to every project in this environment; per-project launch grants are not implemented yet.",
        ),
      )
      .toBeVisible();
    await expect
      .element(await capability("desktop-preview:view"))
      .toHaveAttribute("data-preview-capability-state", "not-included");
    await expect
      .element(await capability("desktop-preview:control"))
      .toHaveAttribute("data-preview-capability-state", "not-included");
    await expect
      .element(await capability("desktop-preview:launch"))
      .toHaveAttribute("data-preview-capability-state", "legacy");
    await expect.element(legacyLaunchNote()).toBeVisible();

    const view = page.getByRole("checkbox", { name: /View desktop windows/ });
    const control = page.getByRole("checkbox", { name: /Control desktop windows/ });
    const launch = page.getByRole("checkbox", { name: /Start project previews/ });
    await userEvent.click(control);
    await expect.element(control).toBeChecked();
    await expect.element(view).toBeChecked();
    await expect
      .element(await capability("desktop-preview:view"))
      .toHaveAttribute("data-preview-capability-state", "included");
    await expect
      .element(await capability("desktop-preview:control"))
      .toHaveAttribute("data-preview-capability-state", "included");

    await userEvent.click(view);
    await expect.element(view).not.toBeChecked();
    await expect.element(control).not.toBeChecked();
    await expect
      .element(await capability("desktop-preview:view"))
      .toHaveAttribute("data-preview-capability-state", "not-included");
    await expect
      .element(await capability("desktop-preview:control"))
      .toHaveAttribute("data-preview-capability-state", "not-included");

    await userEvent.click(view);
    await userEvent.click(launch);
    await expect.element(launch).toBeChecked();
    await expect
      .element(await capability("desktop-preview:launch"))
      .toHaveAttribute("data-preview-capability-state", "included");
    await expect.element(legacyLaunchNote()).not.toBeInTheDocument();
  });

  it("marks preview capabilities unavailable when this connection cannot grant them", async () => {
    setup([]);
    await using screen = await render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <AuthorizedClientsHeaderAction
          environmentId={localId}
          onPairingLinkCreated={() => {}}
          clientSessions={null}
          isRevokingOtherClients={false}
          onRevokeOtherClients={() => {}}
          delegatableScopes={[...AuthStandardClientScopes]}
        />
      </RegistryContext.Provider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Create link" }));
    await expect.element(page.getByText("Window preview capabilities")).toBeVisible();
    const capability = (scope: string) =>
      page.elementLocator(document.querySelector(`[data-preview-capability="${scope}"]`)!);

    await expect
      .element(capability("desktop-preview:view"))
      .toHaveAttribute("data-preview-capability-state", "unavailable");
    await expect
      .element(capability("desktop-preview:control"))
      .toHaveAttribute("data-preview-capability-state", "unavailable");
    await expect
      .element(
        page.getByText(
          "Your current connection doesn't have this permission, so this link can't grant it.",
        ),
      )
      .toBeVisible();
    await expect
      .element(page.getByText("View window is unavailable, so Control window cannot be granted."))
      .toBeVisible();
    await expect
      .element(page.getByRole("checkbox", { name: /View desktop windows/ }))
      .not.toBeInTheDocument();
  });
});

describe("desktop preview capability summary", () => {
  it("derives dependencies and legacy terminal launch from selected scopes", () => {
    const summary = summarizeDesktopPreviewCapabilities({
      scopes: [AuthDesktopPreviewViewScope, AuthTerminalOperateScope],
    });
    const byScope = Object.fromEntries(summary.map((capability) => [capability.scope, capability]));
    expect(byScope[AuthDesktopPreviewViewScope]).toMatchObject({
      included: true,
      available: true,
      legacyTerminalOperate: true,
    });
    expect(byScope[AuthDesktopPreviewControlScope]).toMatchObject({
      included: false,
      available: true,
      missingDependencies: [],
      legacyTerminalOperate: true,
    });
    expect(byScope[AuthDesktopPreviewLaunchScope]).toMatchObject({
      included: false,
      available: true,
      legacyTerminalOperate: true,
    });

    const controlOnly = summarizeDesktopPreviewCapabilities({
      scopes: [AuthDesktopPreviewControlScope],
    });
    expect(
      controlOnly.find((capability) => capability.scope === AuthDesktopPreviewControlScope),
    ).toMatchObject({
      included: true,
      available: true,
      missingDependencies: [AuthDesktopPreviewViewScope],
    });

    const unavailable = summarizeDesktopPreviewCapabilities({
      scopes: [AuthDesktopPreviewControlScope],
      availableScopes: [AuthDesktopPreviewControlScope],
    });
    expect(
      unavailable.find((capability) => capability.scope === AuthDesktopPreviewControlScope),
    ).toMatchObject({ available: false });
  });

  it("keeps Control window paired with View window in pairing choices", () => {
    const availableScopes = [AuthDesktopPreviewViewScope, AuthDesktopPreviewControlScope];
    const selected = applyDesktopPreviewCapabilityDependencies(
      [],
      { scope: AuthDesktopPreviewControlScope, checked: true },
      availableScopes,
    );
    expect(selected).toEqual([AuthDesktopPreviewControlScope, AuthDesktopPreviewViewScope]);
    expect(
      applyDesktopPreviewCapabilityDependencies(
        selected,
        { scope: AuthDesktopPreviewViewScope, checked: false },
        availableScopes,
      ),
    ).toEqual([]);
  });
});

describe("PairingClientsList", () => {
  const pairingLink = {
    id: "link-1",
    scopes: [...AuthStandardClientScopes],
    subject: "subject",
    createdAt: "2026-01-01T00:00:00.000Z",
    // Far enough out that the row never expires mid-test.
    expiresAt: "2999-01-01T00:00:00.000Z",
  };

  const list = (options: { endpointUrl: string | null; shareOpen: boolean }) => (
    <PairingClientsList
      servedByEnvironment={false}
      endpointUrl={options.endpointUrl}
      endpoints={[]}
      defaultEndpointKey={null}
      isLoading={false}
      pairingLinks={[pairingLink]}
      createdPairingCredentials={new Map([[pairingLink.id, "PAIRCODE"]])}
      sharedPairingLinkId={options.shareOpen ? pairingLink.id : null}
      clientSessions={[]}
      revokingPairingLinkId={null}
      revokingClientSessionId={null}
      onRevokePairingLink={() => {}}
      onRevokeClientSession={() => {}}
      canRevoke
    />
  );
  const renderList = (options: { endpointUrl: string | null; shareOpen: boolean }) =>
    render(list(options));

  it("confirms a copied pairing code on the button", async () => {
    using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    await using screen = await renderList({ endpointUrl: null, shareOpen: false });

    await screen.getByRole("button", { name: "Copy code" }).click();

    await expect.element(screen.getByRole("button", { name: "Copied" })).toBeVisible();
    expect(write).toHaveBeenCalledWith("PAIRCODE");
  });

  it("confirms only the button whose value was copied", async () => {
    using _write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    await using screen = await renderList({
      endpointUrl: "http://192.168.1.5:3773",
      shareOpen: true,
    });

    await screen.getByRole("button", { name: "Copy link" }).click();

    await expect.element(screen.getByRole("button", { name: "Copied" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Copy code only" })).toBeVisible();
  });

  it("opens the share panel once a mounted row becomes the new link and copies without the Clipboard API", async () => {
    using _write = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockRejectedValue(new DOMException("Denied", "NotAllowedError"));
    using execCommand = vi.spyOn(document, "execCommand").mockReturnValue(true);
    const options = { endpointUrl: "http://192.168.1.5:3773", shareOpen: false };
    await using screen = await renderList(options);
    await expect.element(screen.getByRole("button", { name: "Copy link" })).not.toBeInTheDocument();

    await screen.rerender(list({ ...options, shareOpen: true }));
    await screen.getByRole("button", { name: "Copy link" }).click();

    await expect.element(screen.getByRole("button", { name: "Copied" })).toBeVisible();
    expect(execCommand).toHaveBeenCalledWith("copy");
  });
});
