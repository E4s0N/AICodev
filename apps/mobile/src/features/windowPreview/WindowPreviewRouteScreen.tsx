import { useIsFocused, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  windowPreviewEndedCopyKey,
  windowPreviewFailureCopyKey,
  windowPreviewGateCopyKey,
  windowPreviewGeometry,
  windowPreviewIsLive,
  windowPreviewReasonCopyKey,
  windowPreviewSourceLabel,
  type WindowPreviewMessageKey,
} from "@aicodev/client-runtime/windowPreview/viewer";
import type { NetworkSample } from "@aicodev/client-runtime/windowPreview/network";
import { EnvironmentId, ProjectId, ThreadId, type WindowPreviewPolicy } from "@aicodev/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useState, type ReactNode } from "react";
import { Pressable, ScrollView, TextInput, View } from "react-native";
import { KeyboardStickyView, useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ControlPill } from "../../components/ui/ControlPill";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { SheetCloseButton } from "../../components/ui/SheetHeader";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { useAppForeground } from "../../lib/appState";
import { useHardwareBack } from "../../lib/backHandler";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useEnvironments } from "../../state/environments";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { WindowPreviewStreamWebView } from "./WindowPreviewStreamWebView";
import {
  formatWindowPreviewGeometry,
  formatWindowPreviewTime,
  windowPreviewCopy,
  windowPreviewLabels,
  windowPreviewPermissionDescription,
  windowPreviewPermissionLabel,
  windowPreviewPermissionOption,
} from "./window-preview-copy";
import { sanitizeWindowPreviewControlText } from "./windowPreviewControlText";
import {
  NO_WINDOW_PREVIEW_INPUT_MODIFIERS,
  type WindowPreviewInputModifiers,
} from "./windowPreviewControlGestures";
import { useWindowPreviewViewer } from "./useWindowPreviewViewer";
import { WindowPreviewHandle } from "./WindowPreviewHandle";
import { WindowPreviewControlLayer } from "./WindowPreviewControlLayer";
import { WindowPreviewLocalViewLayer } from "./WindowPreviewLocalViewLayer";
import {
  actualWindowPreviewLocalView,
  clampWindowPreviewLocalView,
  reanchorWindowPreviewLocalView,
  WINDOW_PREVIEW_FIT_VIEW,
  type WindowPreviewLayoutSize,
  type WindowPreviewLocalView,
} from "./windowPreviewLocalView";

type WindowPreviewRouteParams = {
  readonly environmentId: string;
  readonly projectId: string;
  readonly threadId?: string;
  readonly projectTitle?: string;
  readonly threadTitle?: string;
};

type WindowPreviewRouteScreenProps = StaticScreenProps<WindowPreviewRouteParams>;

export function WindowPreviewRouteScreen({ route }: WindowPreviewRouteScreenProps) {
  const navigation = useNavigation();
  const isBlank =
    route.params.environmentId.trim().length === 0 || route.params.projectId.trim().length === 0;
  // oxlint-disable-next-line aicodev/no-unreasoned-state-sync -- pops a deep-linked route with a blank environment or project off the navigator
  useEffect(() => {
    if (isBlank) navigation.goBack();
  }, [isBlank, navigation]);
  if (isBlank) return null;
  const threadId = route.params.threadId?.trim();
  return (
    <WindowPreviewViewerScreen
      environmentId={EnvironmentId.make(route.params.environmentId)}
      projectId={ProjectId.make(route.params.projectId)}
      threadId={threadId === undefined || threadId.length === 0 ? null : ThreadId.make(threadId)}
      projectTitle={route.params.projectTitle}
      threadTitle={route.params.threadTitle}
      onExit={() => navigation.goBack()}
    />
  );
}

const LOCK_ICON: AppSymbolName = { ios: "lock", android: "lock" };

function WindowPreviewViewerScreen(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly threadId: ThreadId | null;
  readonly projectTitle?: string;
  readonly threadTitle?: string;
  readonly onExit: () => void;
}) {
  const { environmentId, projectId, threadId, projectTitle, threadTitle, onExit } = props;
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const safeArea = useSafeAreaInsets();
  const [screen, setScreen] = useState<WindowPreviewLayoutSize | null>(null);
  const [rotatedMedia, setRotatedMedia] = useState<string | null>(null);
  const [network, setNetwork] = useState<{ key: string; sample: NetworkSample } | null>(null);
  const [policy, setPolicy] = useState<WindowPreviewPolicy | undefined>(undefined);
  const [previousPolicy, setPreviousPolicy] = useState<WindowPreviewPolicy | undefined>(undefined);
  const [networkOpen, setNetworkOpen] = useState(false);
  const [mouseKey, setMouseKey] = useState<string | null>(null);
  const [menuKey, setMenuKey] = useState<string | null>(null);
  const [minimalKey, setMinimalKey] = useState<string | null>(null);
  const { themeVariables } = useAppearancePreferences();
  const environmentLabel =
    useEnvironments().presentationById.get(environmentId)?.entry.target.label ?? null;
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const {
    gate,
    state,
    media,
    canLaunch,
    canControl,
    controlRequesting,
    controlReleasing,
    recompilingRecovery,
    controlFailure,
    requestControl,
    releaseControl,
    sendInput,
    attachWebView,
    onOffer,
    onFirstFrame,
    onError,
    retry,
    switchPolicy,
    ready,
    recovery,
    switchingPolicy,
    reminder,
    renew,
    keep,
    onNetwork,
    exit,
    refreshGate,
  } = useWindowPreviewViewer({
    environmentId,
    projectId,
    threadId,
    focused,
    foreground,
    onExit,
  });
  const [dragState, setDragState] = useState<{ key: string; value: boolean }>({
    key: "",
    value: false,
  });
  const [keyboardState, setKeyboardState] = useState<{ key: string; open: boolean }>({
    key: "",
    open: false,
  });
  const [modifierState, setModifierState] = useState<{
    key: string;
    value: WindowPreviewInputModifiers;
  }>({ key: "", value: NO_WINDOW_PREVIEW_INPUT_MODIFIERS });
  const keyboardHeight = useKeyboardState((keyboard) => keyboard.height);
  const [inputPanelHeight, setInputPanelHeight] = useState(0);
  const [controlText, setControlText] = useState("");
  const [localViewSize, setLocalViewSize] = useState<WindowPreviewLayoutSize | null>(null);
  const [localViewState, setLocalViewState] = useState<{
    readonly mediaKey: string | null;
    readonly view: WindowPreviewLocalView;
  }>({ mediaKey: null, view: WINDOW_PREVIEW_FIT_VIEW });
  const session = state.session;
  const sourceLabel = windowPreviewSourceLabel(state);
  const approvedSourceLabel =
    sourceLabel ??
    (session !== null && session.epoch > 0 ? m(windowPreviewLabels.desktopWindow) : null);
  const geometry = windowPreviewGeometry(state);
  const localViewKey = session?.sessionId ?? null;
  const localViewport =
    geometry !== null &&
    localViewSize !== null &&
    localViewSize.width > 0 &&
    localViewSize.height > 0
      ? { layout: localViewSize, geometry }
      : null;
  const localView =
    localViewKey !== null && localViewState.mediaKey === localViewKey && localViewport !== null
      ? clampWindowPreviewLocalView(localViewport, localViewState.view)
      : WINDOW_PREVIEW_FIT_VIEW;
  const updateLocalViewSize = (layout: WindowPreviewLayoutSize) => {
    if (
      localViewSize !== null &&
      localViewport !== null &&
      localViewKey !== null &&
      localViewState.mediaKey === localViewKey &&
      (localViewSize.width !== layout.width || localViewSize.height !== layout.height)
    ) {
      setLocalViewState({
        mediaKey: localViewKey,
        view: reanchorWindowPreviewLocalView(
          localViewport,
          { layout, geometry: localViewport.geometry },
          localViewState.view,
        ),
      });
    }
    setLocalViewSize((previous) =>
      previous !== null && previous.width === layout.width && previous.height === layout.height
        ? previous
        : layout,
    );
  };
  const updateLocalView = (next: WindowPreviewLocalView) => {
    if (localViewKey === null || localViewport === null) return;
    setLocalViewState({
      mediaKey: localViewKey,
      view: clampWindowPreviewLocalView(localViewport, next),
    });
  };
  const resetLocalView = () => {
    if (localViewKey === null) return;
    setLocalViewState({ mediaKey: localViewKey, view: WINDOW_PREVIEW_FIT_VIEW });
  };
  const applyActualLocalView = () => {
    if (localViewKey === null || localViewport === null) return;
    setLocalViewState({
      mediaKey: localViewKey,
      view: actualWindowPreviewLocalView(localViewport),
    });
  };
  const controlLease = session?.control;
  const controlKey =
    controlLease === undefined || session === null
      ? null
      : `${session.sessionId}:${session.epoch}:${controlLease.controlLeaseId}`;
  const controlActive =
    ready &&
    controlLease !== undefined &&
    state.phase === "viewing" &&
    geometry !== null &&
    controlLease.geometryVersion === geometry.version &&
    !controlReleasing &&
    focused &&
    foreground;
  const controlAvailable = canControl && session !== null && session.controlAllowed;
  const canRequestControl =
    controlAvailable &&
    session.state === "viewing" &&
    controlLease === undefined &&
    (state.phase === "viewing" || state.phase === "connecting");
  const virtualMouse = controlActive && controlKey !== null && mouseKey === controlKey;
  const dragMode =
    controlActive && !virtualMouse && controlKey !== null && dragState.key === controlKey
      ? dragState.value
      : false;
  const keyboardOpen =
    controlActive && controlKey !== null && keyboardState.key === controlKey
      ? keyboardState.open
      : false;
  const modifiers =
    controlActive && controlKey !== null && modifierState.key === controlKey
      ? modifierState.value
      : NO_WINDOW_PREVIEW_INPUT_MODIFIERS;
  const toggleModifier = (field: "shiftKey" | "ctrlKey") => {
    setModifierState((previous) => {
      const base =
        controlActive && controlKey !== null && previous.key === controlKey
          ? previous.value
          : NO_WINDOW_PREVIEW_INPUT_MODIFIERS;
      return {
        key: controlKey ?? "",
        value: { ...base, [field]: !base[field] },
      };
    });
  };
  const setDragMode = (update: boolean | ((previous: boolean) => boolean)) => {
    setDragState((previous) => {
      const base =
        controlActive && controlKey !== null && previous.key === controlKey
          ? previous.value
          : false;
      return {
        key: controlKey ?? "",
        value: typeof update === "function" ? update(base) : update,
      };
    });
  };
  const toggleVirtualMouse = () => {
    setDragMode(false);
    setMouseKey(virtualMouse ? null : controlKey);
  };
  const setKeyboardOpen = (update: boolean | ((previous: boolean) => boolean)) => {
    setKeyboardState((previous) => {
      const base =
        controlActive && controlKey !== null && previous.key === controlKey ? previous.open : false;
      return {
        key: controlKey ?? "",
        open: typeof update === "function" ? update(base) : update,
      };
    });
  };
  const toggleKeyboard = () => {
    if (!keyboardOpen) {
      setDragMode(false);
      setModifierState({ key: "", value: NO_WINDOW_PREVIEW_INPUT_MODIFIERS });
    }
    setKeyboardOpen(!keyboardOpen);
    setControlText("");
  };
  const submitControlText = (value: string) => {
    const text = sanitizeWindowPreviewControlText(value);
    if (text.length > 0 && sendInput({ kind: "text", text })) setControlText("");
  };
  const geometryText = geometry === null ? null : formatWindowPreviewGeometry(geometry);
  const live = windowPreviewIsLive(state);
  const canRotate =
    media !== null && !keyboardOpen && screen !== null && screen.height > screen.width;
  const rotated = canRotate && localViewKey !== null && rotatedMedia === localViewKey;
  const rotatedHeight = rotated ? screen.width : undefined;
  const insets = rotated
    ? { top: safeArea.right, bottom: safeArea.left, left: safeArea.top, right: safeArea.bottom }
    : safeArea;
  const landscape = rotated || (screen !== null && screen.width > screen.height);
  const toolbarKey = `${localViewKey}:${landscape}`;
  const compact = landscape || minimalKey === toolbarKey;
  const menuOpen = live && menuKey === toolbarKey;
  const closeMenu = () => setMenuKey(null);
  const openMenu = () => setMenuKey(toolbarKey);
  const minimize = () => setMinimalKey(toolbarKey);
  const rotate = () => {
    closeMenu();
    setRotatedMedia(rotated ? null : localViewKey);
  };
  const showKeyboard = () => {
    closeMenu();
    toggleKeyboard();
  };
  useHardwareBack(true, () => {
    if (keyboardOpen) toggleKeyboard();
    else if (menuOpen) closeMenu();
    else if (rotated) rotate();
    else if (live && compact && !landscape) setMinimalKey(null);
    else exit();
    return true;
  });
  const firstFrameText =
    state.firstFrameAtMs === null ? null : formatWindowPreviewTime(state.firstFrameAtMs, locale);
  const lastFrameText =
    state.lastFrameAtMs === null ? null : formatWindowPreviewTime(state.lastFrameAtMs, locale);
  const frameLine =
    live && firstFrameText !== null
      ? gt`Live since ${{ time: firstFrameText }}`
      : lastFrameText !== null
        ? gt`Last frame ${{ time: lastFrameText }}`
        : state.phase === "connecting" || state.phase === "viewing"
          ? m(windowPreviewLabels.waitingForFrame)
          : null;
  const permissionBlocked =
    gate.kind === "permission_required" || state.failure?.kind === "permission";
  const keepRecoverySurface =
    state.session?.resumable === true &&
    state.session.epoch > 0 &&
    state.session.state !== "ended" &&
    state.phase !== "ended" &&
    gate.kind !== "permission_required";
  const permissionLabel = windowPreviewPermissionLabel(m);
  const permissionDescription = windowPreviewPermissionDescription(m);
  const hasPermissionOption = windowPreviewPermissionOption() !== undefined;
  const displayTitle = projectTitle?.trim() || m(windowPreviewLabels.fallbackTitle);
  const topMeta = [
    threadTitle?.trim() || null,
    approvedSourceLabel ?? environmentLabel,
    approvedSourceLabel === null ? null : geometryText,
  ]
    .filter((part): part is string => part !== null && part.length > 0)
    .join(" · ");
  const cardMeta = [approvedSourceLabel, geometryText, frameLine]
    .filter((part): part is string => part !== null && part.length > 0)
    .join(" · ");
  const liveMeta = [geometryText, frameLine]
    .filter((part): part is string => part !== null && part.length > 0)
    .join(" · ");
  const errorTint = themeVariables["--color-icon"];
  const readOnlyLabel = m(windowPreviewLabels.readOnly);
  const readOnlyHint = m(windowPreviewLabels.readOnlyHint);
  const controlFailureCopy =
    controlFailure === null
      ? null
      : windowPreviewCopy(windowPreviewFailureCopyKey(controlFailure), m);
  const backToChatLabel = m(windowPreviewLabels.backToChat);
  const tryAgainLabel = m(windowPreviewLabels.tryAgain);
  const applyAgainLabel = m(windowPreviewLabels.applyAgain);
  const startAgainLabel = m(windowPreviewLabels.startAgain);

  const retryLabel =
    state.ended !== null
      ? state.ended.reason === "viewer_stopped"
        ? startAgainLabel
        : state.ended.reason === "no_preview_surface"
          ? tryAgainLabel
          : applyAgainLabel
      : state.failure?.kind === "request" &&
          (state.failure.reason === "already_active" ||
            state.failure.reason === "session_not_found" ||
            state.failure.reason === "invalid_state")
        ? applyAgainLabel
        : tryAgainLabel;

  const recompilingCopy = windowPreviewCopy("recompiling", m);
  const recompilingCard = (
    <WindowPreviewStateCard
      icon={iconForMessageKey("recompiling")}
      title={recompilingCopy.title}
      detail={recompilingCopy.detail}
      actions={
        <>
          <Button tone="primary" label={retryLabel} onPress={retry} />
          <Button tone="secondary" label={backToChatLabel} onPress={exit} />
        </>
      }
    >
      {cardMeta.length > 0 ? <WindowPreviewMeta text={cardMeta} /> : null}
    </WindowPreviewStateCard>
  );
  let center: ReactNode = null;
  if (gate.kind === "checking" && !keepRecoverySurface) {
    center = (
      <WindowPreviewStateCard
        loading
        iconColor={errorTint}
        title={m(windowPreviewLabels.checkingTitle)}
      />
    );
  } else if (permissionBlocked) {
    const needsPairing = gate.kind === "permission_required";
    center = (
      <WindowPreviewStateCard
        icon={LOCK_ICON}
        title={m(windowPreviewLabels.permissionTitle)}
        detail={
          // The permission label is user-facing text from the shared scope table.
          gt`This connection doesn't include the ${{ permission: permissionLabel }} permission. Pair this device again with a new link that enables ${{ permission: permissionLabel }}, then try again.`
        }
        actions={
          <>
            <Button
              tone="primary"
              label={needsPairing ? m(windowPreviewLabels.permissionTryAgain) : tryAgainLabel}
              onPress={needsPairing ? refreshGate : retry}
            />
            <Button tone="secondary" label={backToChatLabel} onPress={exit} />
          </>
        }
      >
        {hasPermissionOption ? (
          <View className="w-full gap-1 rounded-2xl border border-border bg-subtle px-4 py-3">
            <AppText className="font-aicodev-medium text-sm text-foreground">
              {permissionLabel}
            </AppText>
            {permissionDescription !== null ? (
              <AppText className="text-xs leading-normal text-foreground-muted">
                {permissionDescription}
              </AppText>
            ) : null}
          </View>
        ) : null}
        <AppText className="text-center text-xs leading-normal text-foreground-muted">
          {m(windowPreviewLabels.permissionHint)}
        </AppText>
      </WindowPreviewStateCard>
    );
  } else if ((gate.kind === "unavailable" || gate.kind === "failed") && !keepRecoverySurface) {
    const copyKey = windowPreviewGateCopyKey(gate) ?? "internal_error";
    const copy = windowPreviewCopy(copyKey, m);
    center = (
      <WindowPreviewStateCard
        icon={iconForMessageKey(copyKey)}
        title={copy.title}
        detail={copy.detail}
        actions={
          <>
            <Button tone="primary" label={tryAgainLabel} onPress={refreshGate} />
            <Button tone="secondary" label={backToChatLabel} onPress={exit} />
          </>
        }
      />
    );
  } else {
    switch (state.phase) {
      case "idle":
      case "requesting": {
        if (
          (state.ended?.reason === "recompiling" && !state.ended.locallyRequested) ||
          recompilingRecovery
        ) {
          // An automatic retry keeps the previous ended snapshot in state while it is in flight.
          // Keep showing "App restarting" instead of flashing the generic starting card.
          center = recompilingCard;
          break;
        }
        center = (
          <WindowPreviewStateCard
            loading
            iconColor={errorTint}
            title={m(windowPreviewLabels.startingTitle)}
          />
        );
        break;
      }
      case "waiting_for_approval": {
        center = (
          <WindowPreviewStateCard
            loading
            iconColor={errorTint}
            title={m(windowPreviewLabels.waitingTitle)}
            detail={m(windowPreviewLabels.waitingDetail)}
            actions={
              <Button
                tone="secondary"
                label={m(windowPreviewLabels.cancelRequest)}
                onPress={exit}
              />
            }
          />
        );
        break;
      }
      case "connecting":
      case "viewing": {
        if (!live) {
          center = (
            <WindowPreviewStateCard
              loading
              iconColor={errorTint}
              title={m(windowPreviewLabels.connectingTitle)}
              detail={m(windowPreviewLabels.connectingDetail)}
              actions={
                <Button tone="secondary" label={m(windowPreviewLabels.endPreview)} onPress={exit} />
              }
            />
          );
        }
        break;
      }
      case "paused": {
        const copyKey = windowPreviewReasonCopyKey(state.session?.reason ?? "paused_by_host");
        const copy = windowPreviewCopy(copyKey, m);
        center = (
          <WindowPreviewStateCard
            icon="pause.fill"
            title={copy.title}
            detail={copy.detail}
            actions={
              <>
                <Button tone="primary" label={backToChatLabel} onPress={exit} />
                <Button tone="secondary" label={applyAgainLabel} onPress={retry} />
              </>
            }
          >
            {cardMeta.length > 0 ? <WindowPreviewMeta text={cardMeta} /> : null}
          </WindowPreviewStateCard>
        );
        break;
      }
      case "ended": {
        if (recompilingRecovery) {
          center = recompilingCard;
          break;
        }
        const copyKey = windowPreviewEndedCopyKey(state);
        const copy = {
          ...windowPreviewCopy(copyKey, m),
          ...(state.ended?.reason === "no_preview_surface" && !canLaunch
            ? {
                detail: gt`Start the project on your computer, then retry. To launch from here, pair with Start project previews enabled.`,
              }
            : {}),
        };
        center = (
          <WindowPreviewStateCard
            icon={iconForMessageKey(copyKey)}
            title={copy.title}
            detail={copy.detail}
            actions={
              <>
                <Button tone="primary" label={retryLabel} onPress={retry} />
                <Button tone="secondary" label={backToChatLabel} onPress={exit} />
              </>
            }
          >
            {cardMeta.length > 0 ? <WindowPreviewMeta text={cardMeta} /> : null}
          </WindowPreviewStateCard>
        );
        break;
      }
      case "failed": {
        if (recompilingRecovery) {
          center = recompilingCard;
          break;
        }
        const copyKey =
          state.failure === null ? "internal_error" : windowPreviewFailureCopyKey(state.failure);
        const copy = windowPreviewCopy(copyKey, m);
        center = (
          <WindowPreviewStateCard
            icon={iconForMessageKey(copyKey)}
            title={copy.title}
            detail={copy.detail}
            actions={
              <>
                <Button tone="primary" label={retryLabel} onPress={retry} />
                <Button tone="secondary" label={backToChatLabel} onPress={exit} />
              </>
            }
          >
            {cardMeta.length > 0 ? <WindowPreviewMeta text={cardMeta} /> : null}
          </WindowPreviewStateCard>
        );
        break;
      }
    }
  }

  const modeLabel = controlActive ? m(windowPreviewLabels.controlActive) : readOnlyLabel;
  const activeTools = [
    virtualMouse ? m(windowPreviewLabels.virtualMouse) : null,
    dragMode ? m(windowPreviewLabels.dragMode) : null,
    modifiers.shiftKey ? m(windowPreviewLabels.modifierShift) : null,
    modifiers.ctrlKey ? m(windowPreviewLabels.modifierControl) : null,
  ]
    .filter(Boolean)
    .join(" + ");
  const rotateButton = canRotate ? (
    <ControlPill
      icon={rotated ? "iphone" : "iphone.landscape"}
      accessibilityLabel={m(windowPreviewLabels.rotatePreview)}
      onPress={rotate}
    />
  ) : null;
  const controlButton = canRequestControl ? (
    <Button
      size="compact"
      tone="primary"
      label={m(
        controlRequesting
          ? windowPreviewLabels.requestingControl
          : windowPreviewLabels.requestControl,
      )}
      loading={controlRequesting}
      disabled={controlRequesting || controlReleasing}
      onPress={() => {
        closeMenu();
        requestControl();
      }}
    />
  ) : null;
  const dragButton = virtualMouse ? null : (
    <Button
      size="compact"
      tone={dragMode ? "primary" : "secondary"}
      label={m(dragMode ? windowPreviewLabels.dragModeActive : windowPreviewLabels.dragMode)}
      onPress={() => setDragMode((value) => !value)}
    />
  );
  const mouseButton = (
    <ControlPill
      icon="mouse"
      accessibilityLabel={m(
        virtualMouse ? windowPreviewLabels.virtualMouseOn : windowPreviewLabels.virtualMouse,
      )}
      variant={virtualMouse ? "primary" : "circle"}
      onPress={toggleVirtualMouse}
    />
  );
  const statusDot = (
    <View
      className={
        controlActive
          ? "size-2 rounded-full bg-adaptive-emerald-600-400"
          : "size-2 rounded-full bg-foreground-muted"
      }
    />
  );
  const metrics = network && media?.key === network.key ? network.sample : null;
  const choices = [
    { value: undefined, label: gt`Use desktop settings` },
    { value: "auto", label: gt`Prefer direct` },
    { value: "direct", label: gt`Direct only` },
    { value: "relay", label: gt`Relay only` },
  ] as const;
  const bottomSpacing = Math.max(insets.bottom, 12);
  const content = (
    <>
      <View
        pointerEvents="box-none"
        className="absolute top-0 left-0 right-0"
        style={{ bottom: keyboardOpen ? keyboardHeight + inputPanelHeight : 0 }}
      >
        {media !== null ? (
          <View
            className="absolute inset-0"
            style={{ backgroundColor: "#000", display: media.paused ? "none" : "flex" }}
          >
            <WindowPreviewStreamWebView
              key={media.key}
              ref={attachWebView}
              epoch={media.epoch}
              ice={session?.ice}
              localView={localView}
              onOffer={onOffer}
              onNetwork={(sample) => {
                onNetwork(sample);
                setNetwork({ key: media.key, sample });
              }}
              onFirstFrame={onFirstFrame}
              onError={onError}
            />
          </View>
        ) : null}

        {controlActive && geometry !== null ? (
          <WindowPreviewControlLayer
            key={`${geometry.widthPx}x${geometry.heightPx}:${rotated}:${virtualMouse}`}
            virtualMouse={virtualMouse}
            hideMouse={keyboardOpen}
            rotatedHeight={rotatedHeight}
            geometry={geometry}
            dragMode={dragMode}
            modifiers={modifiers}
            viewTransform={localView}
            accessibilityLabel={m(windowPreviewLabels.controlLayerLabel)}
            onLayoutSize={updateLocalViewSize}
            onViewChange={updateLocalView}
            send={sendInput}
          />
        ) : null}

        {live && geometry !== null && !controlActive ? (
          <WindowPreviewLocalViewLayer
            key={`${localViewKey}:${rotated}`}
            rotatedHeight={rotatedHeight}
            viewport={localViewport}
            view={localView}
            accessibilityLabel={m(windowPreviewLabels.localViewLayerLabel)}
            onLayoutSize={updateLocalViewSize}
            onViewChange={updateLocalView}
          />
        ) : null}
      </View>
      {center !== null ? (
        <ScrollView
          className="flex-1"
          contentContainerClassName="flex-grow items-center justify-center px-5"
          contentContainerStyle={{
            paddingTop: Math.max(insets.top, 12) + 78,
            paddingBottom: Math.max(insets.bottom, 12) + 48,
          }}
          showsVerticalScrollIndicator={false}
          bounces={false}
        >
          {center}
        </ScrollView>
      ) : null}

      {(gate.kind === "ready" || keepRecoverySurface) &&
      (live || recovery !== null || state.phase === "failed" || state.phase === "ended") &&
      !menuOpen &&
      !keyboardOpen ? (
        <View
          className="absolute left-3"
          style={{
            top: Math.max(insets.top, 12) + (live ? 0 : 70),
            marginLeft: insets.left,
            zIndex: 5,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Connection policy`}
            accessibilityState={{ expanded: networkOpen }}
            onPress={() => setNetworkOpen(!networkOpen)}
            className="self-start rounded-2xl bg-black/80 px-3 py-2"
          >
            <AppText className="font-aicodev-medium text-xs text-white">
              {live
                ? (metrics?.route ?? "…") + "  ·  " + (metrics?.rtt ?? "…") + " ms"
                : gt`Connection policy`}
              {networkOpen ? "  ▴" : "  ▾"}
            </AppText>
            {live && metrics ? (
              <AppText className="text-xs text-white/80">
                {(metrics.kbps ?? "…") +
                  " kbps  ·  " +
                  (metrics.fps ?? "…") +
                  " fps  ·  " +
                  gt`Loss` +
                  " " +
                  (metrics.loss ?? "…") +
                  "%"}
              </AppText>
            ) : null}
          </Pressable>
          {recovery !== null ? (
            <View className="mt-1 rounded-xl border border-amber-400 bg-black/95 p-3">
              <AppText className="font-aicodev-semibold text-sm text-white">
                {switchingPolicy
                  ? gt`Switching reconnects the preview`
                  : gt`Input paused` + " · " + (gt`Reconnecting` as string)}
              </AppText>
              <AppText className="mt-1 text-xs text-white/80">
                {choices.find((choice) => choice.value === policy)?.label} · {recovery}s
              </AppText>
              {switchingPolicy ? (
                <Pressable
                  className="py-2"
                  onPress={() => {
                    setPolicy(previousPolicy);
                    switchPolicy(previousPolicy);
                  }}
                >
                  <AppText className="text-white">{gt`Return to previous policy`}</AppText>
                </Pressable>
              ) : null}
              <View className="flex-row gap-4">
                <Pressable className="py-2" onPress={() => switchPolicy(policy)}>
                  <AppText className="text-white">{tryAgainLabel}</AppText>
                </Pressable>
                <Pressable className="py-2" onPress={exit}>
                  <AppText className="text-white">{m(windowPreviewLabels.endPreview)}</AppText>
                </Pressable>
              </View>
            </View>
          ) : null}
          {reminder && recovery === null ? (
            <Pressable className="mt-1 rounded-xl bg-black/90 p-3" onPress={renew}>
              <AppText className="text-white">
                {reminder === "control"
                  ? gt`Renew control · under 30s left`
                  : session?.renewal === "pending"
                    ? gt`Waiting for approval`
                    : session?.renewal === "denied"
                      ? gt`Renewal declined`
                      : gt`Renew viewing · under 60s left`}
              </AppText>
            </Pressable>
          ) : null}
          {networkOpen ? (
            <View className="mt-1 rounded-2xl bg-black/90 p-2">
              <AppText className="px-2 py-1 text-xs text-white/70">{gt`Switching reconnects the preview`}</AppText>
              {metrics ? (
                <AppText className="px-2 py-1 text-xs text-white/80">
                  {metrics.route} · {metrics.rtt ?? "…"} ms
                </AppText>
              ) : null}
              {session?.ice?.iceServers.find((server) => server.urls.startsWith("turn"))?.urls ? (
                <AppText numberOfLines={1} className="max-w-60 px-2 text-xs text-white/70">
                  {
                    session.ice.iceServers
                      .find((server) => server.urls.startsWith("turn"))
                      ?.urls.split("?")[0]
                  }
                </AppText>
              ) : null}
              {choices.map((choice) => (
                <Pressable
                  key={choice.value ?? "inherit"}
                  accessibilityRole="button"
                  accessibilityState={{ selected: choice.value === policy }}
                  className="px-2 py-3"
                  onPress={() => {
                    setNetworkOpen(false);
                    if (choice.value !== policy) {
                      setPreviousPolicy(policy);
                      setPolicy(choice.value);
                      switchPolicy(choice.value);
                    }
                  }}
                >
                  <AppText className="text-sm text-white">
                    {choice.value === policy ? "✓  " : "    "}
                    {choice.label}
                    {choice.value === undefined && session?.desktopPolicy
                      ? " · " + choices.find((c) => c.value === session.desktopPolicy)?.label
                      : ""}
                  </AppText>
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
      {!live ? (
        <View
          className="absolute left-3 right-3"
          style={{
            top: Math.max(insets.top, 12),
            marginLeft: insets.left,
            marginRight: insets.right,
          }}
        >
          <GlassSurface className="flex-row items-center gap-2 p-1">
            <SheetCloseButton
              accessibilityLabel={m(windowPreviewLabels.exitPreview)}
              onClose={exit}
            />
            <View className="min-w-0 flex-1 pr-3">
              <AppText numberOfLines={1} className="font-aicodev-medium text-base text-foreground">
                {displayTitle}
              </AppText>
              {topMeta.length > 0 ? (
                <AppText numberOfLines={1} className="text-xs text-foreground-muted">
                  {topMeta}
                </AppText>
              ) : null}
            </View>
          </GlassSurface>
        </View>
      ) : keyboardOpen ? (
        <KeyboardStickyView
          className="absolute left-0 right-0 bottom-0"
          offset={{ closed: 0, opened: 0 }}
        >
          <View
            className="px-2"
            style={{
              paddingBottom: keyboardHeight > 0 ? 4 : bottomSpacing,
              marginLeft: insets.left,
              marginRight: insets.right,
            }}
            onLayout={(event) => setInputPanelHeight(event.nativeEvent.layout.height)}
          >
            <GlassSurface className="gap-1 p-2">
              <View className="gap-2">
                <View className="flex-row items-center gap-2">
                  <View className="flex-1 justify-center rounded-xl border border-border bg-subtle px-3">
                    <TextInput
                      autoCapitalize="none"
                      autoCorrect={false}
                      autoFocus
                      submitBehavior="submit"
                      returnKeyType="send"
                      maxLength={64}
                      value={controlText}
                      onChangeText={(value) =>
                        setControlText(sanitizeWindowPreviewControlText(value))
                      }
                      onSubmitEditing={(event) => submitControlText(event.nativeEvent.text)}
                      placeholder={m(windowPreviewLabels.controlTextPlaceholder)}
                      placeholderTextColor={themeVariables["--color-foreground-muted"]}
                      accessibilityLabel={m(windowPreviewLabels.controlTextPlaceholder)}
                      className="min-h-10 text-sm text-foreground"
                    />
                  </View>
                  <Button
                    size="compact"
                    tone="primary"
                    label={m(windowPreviewLabels.sendText)}
                    disabled={controlText.length === 0}
                    onPress={() => submitControlText(controlText)}
                  />
                </View>
                <View className="flex-row flex-wrap items-center justify-between gap-1">
                  <Button
                    size="compact"
                    label={m(windowPreviewLabels.enterKey)}
                    onPress={() => sendInput({ kind: "key", key: "enter" })}
                  />
                  <Button
                    size="compact"
                    label={m(windowPreviewLabels.backspaceKey)}
                    onPress={() => sendInput({ kind: "key", key: "backspace" })}
                  />
                  <Button
                    size="compact"
                    label={m(windowPreviewLabels.tabKey)}
                    onPress={() => sendInput({ kind: "key", key: "tab" })}
                  />
                  <ControlPill
                    icon="chevron.down"
                    accessibilityLabel={m(windowPreviewLabels.closeKeyboard)}
                    onPress={toggleKeyboard}
                  />
                </View>
                <View className="gap-1">
                  <AppText className="px-1 text-xs text-foreground-muted">
                    {m(windowPreviewLabels.quickKeysLabel)}
                  </AppText>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerClassName="items-center gap-1.5"
                  >
                    {[
                      {
                        label: windowPreviewLabels.escapeKey,
                        event: { kind: "key", key: "escape" } as const,
                      },
                      {
                        label: windowPreviewLabels.deleteKey,
                        event: { kind: "key", key: "delete" } as const,
                      },
                      {
                        label: windowPreviewLabels.arrowLeftKey,
                        event: { kind: "key", key: "arrowleft" } as const,
                      },
                      {
                        label: windowPreviewLabels.arrowUpKey,
                        event: { kind: "key", key: "arrowup" } as const,
                      },
                      {
                        label: windowPreviewLabels.arrowDownKey,
                        event: { kind: "key", key: "arrowdown" } as const,
                      },
                      {
                        label: windowPreviewLabels.arrowRightKey,
                        event: { kind: "key", key: "arrowright" } as const,
                      },
                      {
                        label: windowPreviewLabels.homeKey,
                        event: { kind: "key", key: "home" } as const,
                      },
                      {
                        label: windowPreviewLabels.endKey,
                        event: { kind: "key", key: "end" } as const,
                      },
                      {
                        label: windowPreviewLabels.pageUpKey,
                        event: { kind: "key", key: "pageup" } as const,
                      },
                      {
                        label: windowPreviewLabels.pageDownKey,
                        event: { kind: "key", key: "pagedown" } as const,
                      },
                    ].map((shortcut) => (
                      <Button
                        key={m(shortcut.label)}
                        size="compact"
                        label={m(shortcut.label)}
                        onPress={() => sendInput(shortcut.event)}
                      />
                    ))}
                  </ScrollView>
                </View>
              </View>
              {controlFailureCopy ? (
                <AppText className="text-xs text-foreground-muted">
                  {controlFailureCopy.title}
                </AppText>
              ) : null}
            </GlassSurface>
          </View>
        </KeyboardStickyView>
      ) : menuOpen ? (
        <View
          className="absolute inset-0 justify-end"
          style={{
            paddingTop: Math.max(insets.top, 12),
            paddingBottom: bottomSpacing,
            paddingLeft: insets.left + 12,
            paddingRight: insets.right + 12,
          }}
        >
          <Pressable
            className="absolute inset-0 bg-black/25"
            onPress={closeMenu}
            accessibilityLabel={m(windowPreviewLabels.hideToolbar)}
            accessibilityRole="button"
          />
          <GlassSurface
            accessibilityViewIsModal
            className="w-full max-w-[460px] shrink self-center p-3"
          >
            <View className="flex-row items-center gap-2 pb-2">
              {statusDot}
              <View className="min-w-0 flex-1">
                <AppText numberOfLines={1} className="text-sm font-aicodev-medium text-foreground">
                  {approvedSourceLabel ?? displayTitle}
                </AppText>
                <AppText numberOfLines={1} className="text-xs text-foreground-muted">
                  {[modeLabel, liveMeta].filter(Boolean).join(" · ")}
                </AppText>
              </View>
              {compact && !landscape ? (
                <ControlPill
                  icon="arrow.down.right.and.arrow.up.left"
                  accessibilityLabel={m(windowPreviewLabels.showToolbar)}
                  onPress={() => {
                    setMinimalKey(null);
                    closeMenu();
                  }}
                />
              ) : null}
              {rotateButton}
              <ControlPill
                icon="chevron.down"
                accessibilityLabel={m(windowPreviewLabels.hideToolbar)}
                onPress={closeMenu}
              />
            </View>
            <ScrollView className="shrink" contentContainerClassName="gap-3 py-1" bounces={false}>
              {controlActive ? (
                <>
                  <View className="flex-row flex-wrap items-center gap-2">
                    <Button
                      size="compact"
                      tone="primary"
                      label={m(windowPreviewLabels.keyboardMode)}
                      icon="keyboard"
                      onPress={showKeyboard}
                    />
                    <Button
                      size="compact"
                      tone={virtualMouse ? "primary" : "secondary"}
                      label={m(windowPreviewLabels.virtualMouse)}
                      accessibilityLabel={m(
                        virtualMouse
                          ? windowPreviewLabels.virtualMouseOn
                          : windowPreviewLabels.virtualMouse,
                      )}
                      onPress={() => {
                        toggleVirtualMouse();
                        closeMenu();
                      }}
                    />
                    {dragButton}
                    <Button
                      size="compact"
                      tone={modifiers.shiftKey ? "primary" : "secondary"}
                      label={m(windowPreviewLabels.modifierShift)}
                      accessibilityLabel={m(
                        modifiers.shiftKey
                          ? windowPreviewLabels.modifierShiftOn
                          : windowPreviewLabels.modifierShift,
                      )}
                      onPress={() => toggleModifier("shiftKey")}
                    />
                    <Button
                      size="compact"
                      tone={modifiers.ctrlKey ? "primary" : "secondary"}
                      label={m(windowPreviewLabels.modifierControl)}
                      accessibilityLabel={m(
                        modifiers.ctrlKey
                          ? windowPreviewLabels.modifierControlOn
                          : windowPreviewLabels.modifierControl,
                      )}
                      onPress={() => toggleModifier("ctrlKey")}
                    />
                  </View>
                  <AppText className="px-1 text-xs text-foreground-muted">
                    {m(
                      virtualMouse
                        ? windowPreviewLabels.mouseHint
                        : windowPreviewLabels.controlHint,
                    )}
                  </AppText>
                </>
              ) : (
                (controlButton ?? (
                  <AppText className="text-xs text-foreground-muted">{readOnlyHint}</AppText>
                ))
              )}
              {controlFailureCopy ? (
                <AppText className="px-1 text-xs text-foreground-muted">
                  {controlFailureCopy.title}. {controlFailureCopy.detail}
                </AppText>
              ) : null}
              <View
                className="flex-row flex-wrap items-center gap-2 border-t border-border pt-3"
                accessibilityLabel={m(windowPreviewLabels.zoomControlsLabel)}
              >
                <Button
                  size="compact"
                  tone={localView.scale === 1 ? "primary" : "secondary"}
                  label={m(windowPreviewLabels.fitWindow)}
                  onPress={() => {
                    resetLocalView();
                    closeMenu();
                  }}
                />
                <Button
                  size="compact"
                  label={m(windowPreviewLabels.actualSize)}
                  onPress={() => {
                    applyActualLocalView();
                    closeMenu();
                  }}
                  disabled={localViewport === null}
                />
                <AppText className="text-sm text-foreground-muted">
                  {Math.round(localView.scale * 100)}%
                </AppText>
              </View>
              <View className="flex-row flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                {controlActive ? (
                  <Button
                    size="compact"
                    label={m(windowPreviewLabels.releaseControl)}
                    onPress={() => {
                      closeMenu();
                      releaseControl();
                    }}
                  />
                ) : null}
                {session?.launched ? (
                  <Button
                    size="compact"
                    tone="secondary"
                    label={gt`End sharing · keep debugging for 30 min`}
                    onPress={keep}
                  />
                ) : null}
                <Button
                  size="compact"
                  tone="danger"
                  icon="stop.fill"
                  label={
                    session?.launched
                      ? gt`Stop sharing and debugging`
                      : m(windowPreviewLabels.endPreview)
                  }
                  onPress={exit}
                />
              </View>
            </ScrollView>
          </GlassSurface>
        </View>
      ) : compact ? null : (
        <View
          pointerEvents="box-none"
          className="absolute left-3 right-3 items-center"
          style={{ bottom: bottomSpacing, marginLeft: insets.left, marginRight: insets.right }}
        >
          <GlassSurface className="w-full max-w-[420px] flex-row items-center gap-1 p-1">
            {controlButton ?? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={[modeLabel, activeTools].filter(Boolean).join(", ")}
                onPress={openMenu}
                className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2 pl-3"
              >
                {statusDot}
                <AppText
                  numberOfLines={1}
                  className="shrink text-sm font-aicodev-medium text-foreground"
                >
                  {activeTools || modeLabel}
                </AppText>
              </Pressable>
            )}
            {controlButton ? <View className="flex-1" /> : null}
            {controlActive ? (
              <>
                {mouseButton}
                <ControlPill
                  icon="keyboard"
                  accessibilityLabel={m(windowPreviewLabels.keyboardMode)}
                  variant="primary"
                  onPress={showKeyboard}
                />
              </>
            ) : null}
            {rotateButton}
            <ControlPill
              icon="arrow.up.left.and.arrow.down.right"
              accessibilityLabel={m(windowPreviewLabels.hideToolbar)}
              onPress={minimize}
            />
            <ControlPill
              icon="ellipsis"
              accessibilityLabel={m(windowPreviewLabels.showToolbar)}
              onPress={openMenu}
            />
          </GlassSurface>
        </View>
      )}
      {live && compact && !keyboardOpen && screen ? (
        <WindowPreviewHandle
          key={toolbarKey}
          hidden={menuOpen}
          label={m(windowPreviewLabels.showToolbar)}
          tools={activeTools}
          status={statusDot}
          onOpen={openMenu}
          rotatedHeight={rotatedHeight}
          width={rotated ? screen.height : screen.width}
          height={rotated ? screen.width : screen.height}
          insets={insets}
        />
      ) : null}
    </>
  );

  return (
    <View
      className="flex-1"
      style={{ backgroundColor: live ? "#000" : themeVariables["--color-sheet-solid"] }}
      onLayout={({ nativeEvent: { layout } }) =>
        setScreen({ width: layout.width, height: layout.height })
      }
    >
      <View
        style={
          rotated
            ? {
                position: "absolute",
                width: screen.height,
                height: screen.width,
                left: (screen.width - screen.height) / 2,
                top: (screen.height - screen.width) / 2,
                transform: [{ rotate: "90deg" }],
              }
            : { flex: 1 }
        }
      >
        {content}
      </View>
    </View>
  );
}

function WindowPreviewStateCard(props: {
  readonly loading?: boolean;
  readonly icon?: AppSymbolName;
  readonly iconColor?: string;
  readonly title: string;
  readonly detail?: string;
  readonly children?: ReactNode;
  readonly actions?: ReactNode;
}) {
  const { themeVariables } = useAppearancePreferences();
  return (
    <View className="w-full max-w-md items-center gap-3 rounded-3xl border border-border bg-card p-6">
      {props.loading ? (
        <AppActivityIndicator color={props.iconColor ?? themeVariables["--color-icon"]} />
      ) : props.icon !== undefined ? (
        <View className="h-12 w-12 items-center justify-center rounded-full bg-subtle">
          <SymbolView
            name={props.icon}
            size={22}
            tintColorClassName="accent-icon"
            type="monochrome"
          />
        </View>
      ) : null}
      <AppText textRole="title" className="text-center font-aicodev-bold text-foreground">
        {props.title}
      </AppText>
      {props.detail !== undefined ? (
        <AppText className="text-center text-sm leading-normal text-foreground-muted">
          {props.detail}
        </AppText>
      ) : null}
      {props.children}
      {props.actions !== undefined ? (
        <View className="w-full flex-row flex-wrap items-center justify-center gap-2 pt-1">
          {props.actions}
        </View>
      ) : null}
    </View>
  );
}

function WindowPreviewMeta(props: { readonly text: string }) {
  return (
    <AppText className="text-center text-xs leading-normal text-foreground-muted">
      {props.text}
    </AppText>
  );
}

function iconForMessageKey(key: WindowPreviewMessageKey): AppSymbolName {
  switch (key) {
    case "window_hidden":
    case "paused_by_host":
    case "target_changed":
    case "session_locked":
    case "recompiling":
      return "pause.fill";
    case "permission_required":
    case "host_denied":
      return LOCK_ICON;
    case "host_unavailable":
    case "connection_unavailable":
    case "connection_dropped":
    case "viewer_disconnected":
      return "wifi.slash";
    case "approval_timeout":
    case "view_timeout":
      return "clock";
    case "busy":
      return "person.fill.xmark";
    case "viewer_stopped":
    case "host_stopped":
    case "window_closed":
      return "stop.fill";
    case "media_unsupported":
      return "eye.slash";
    case "no_preview_surface":
      return "desktopcomputer";
    default:
      return "exclamationmark.triangle";
  }
}
