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
} from "@t3tools/client-runtime/windowPreview/viewer";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useState, type ReactNode } from "react";
import { ScrollView, TextInput, View } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pops a deep-linked route with a blank environment or project off the navigator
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
  const insets = useSafeAreaInsets();
  const { themeVariables } = useAppearancePreferences();
  const environmentLabel =
    useEnvironments().presentationById.get(environmentId)?.entry.target.label ?? null;
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const {
    gate,
    state,
    media,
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
  useHardwareBack(true, () => {
    exit();
    return true;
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
  const localViewKey = media?.key ?? null;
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
    controlLease !== undefined &&
    state.phase === "viewing" &&
    geometry !== null &&
    controlLease.geometryVersion === geometry.version &&
    !controlReleasing &&
    focused &&
    foreground;
  const canRequestControl =
    canControl &&
    session !== null &&
    session.controlAllowed &&
    session.state === "viewing" &&
    controlLease === undefined &&
    (state.phase === "viewing" || state.phase === "connecting");
  const dragMode =
    controlActive && controlKey !== null && dragState.key === controlKey ? dragState.value : false;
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
    setKeyboardOpen(!keyboardOpen);
    setControlText("");
  };
  const geometryText = geometry === null ? null : formatWindowPreviewGeometry(geometry);
  const live = windowPreviewIsLive(state);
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
  if (gate.kind === "checking") {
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
            <AppText className="font-t3-medium text-sm text-foreground">{permissionLabel}</AppText>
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
  } else if (gate.kind === "unavailable" || gate.kind === "failed") {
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

  return (
    <View className="flex-1" style={{ backgroundColor: themeVariables["--color-sheet-solid"] }}>
      {media !== null ? (
        <View
          className="absolute inset-0"
          style={{ backgroundColor: "#000", display: media.paused ? "none" : "flex" }}
        >
          <WindowPreviewStreamWebView
            key={media.key}
            ref={attachWebView}
            epoch={media.epoch}
            localView={localView}
            onOffer={onOffer}
            onFirstFrame={onFirstFrame}
            onError={onError}
          />
        </View>
      ) : null}

      {controlActive && geometry !== null ? (
        <WindowPreviewControlLayer
          key={`${geometry.widthPx}x${geometry.heightPx}`}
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
          key={localViewKey ?? "local-view"}
          viewport={localViewport}
          view={localView}
          accessibilityLabel={m(windowPreviewLabels.localViewLayerLabel)}
          onLayoutSize={updateLocalViewSize}
          onViewChange={updateLocalView}
        />
      ) : null}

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

      <View
        pointerEvents="box-none"
        className="absolute left-0 right-0 top-0 px-3"
        style={{ paddingTop: Math.max(insets.top, 12) }}
      >
        <GlassSurface className="flex-row items-center gap-1 p-1">
          <SheetCloseButton
            accessibilityLabel={m(windowPreviewLabels.exitPreview)}
            onClose={exit}
          />
          <View className="min-w-0 flex-1 gap-0.5 px-1">
            <AppText numberOfLines={1} className="font-t3-medium text-base text-foreground">
              {displayTitle}
            </AppText>
            {topMeta.length > 0 ? (
              <AppText numberOfLines={1} className="text-xs text-foreground-muted">
                {topMeta}
              </AppText>
            ) : null}
          </View>
          <Chip
            label={controlActive ? m(windowPreviewLabels.controlActive) : readOnlyLabel}
            icon={controlActive ? "keyboard" : "eye"}
            size="small"
          />
        </GlassSurface>
      </View>

      {live && geometry !== null ? (
        <View
          pointerEvents="box-none"
          className="absolute right-3"
          style={{ top: Math.max(insets.top, 12) + 64 }}
        >
          <GlassSurface
            accessibilityLabel={m(windowPreviewLabels.zoomControlsLabel)}
            className="flex-row items-center gap-1 p-1"
          >
            <Button
              size="compact"
              tone={localView.scale === 1 ? "primary" : "secondary"}
              label={m(windowPreviewLabels.fitWindow)}
              onPress={resetLocalView}
            />
            <Button
              size="compact"
              tone="secondary"
              label={m(windowPreviewLabels.actualSize)}
              onPress={applyActualLocalView}
              disabled={localViewport === null}
            />
            <AppText className="px-1 text-xs text-foreground-muted">
              {`${Math.round(localView.scale * 100)}%`}
            </AppText>
          </GlassSurface>
        </View>
      ) : null}

      {live ? (
        <KeyboardStickyView
          className="absolute left-0 right-0 bottom-0"
          offset={{ closed: 0, opened: 0 }}
        >
          <View
            pointerEvents="box-none"
            className="px-3"
            style={{ paddingBottom: Math.max(insets.bottom, 12) }}
          >
            {controlActive ? (
              <GlassSurface className="mb-2 gap-2 p-2">
                <AppText numberOfLines={2} className="px-1 text-xs text-foreground-muted">
                  {m(windowPreviewLabels.controlHint)}
                </AppText>
                <View className="flex-row flex-wrap items-center gap-2">
                  <Button
                    size="compact"
                    tone={dragMode ? "primary" : "secondary"}
                    label={m(
                      dragMode ? windowPreviewLabels.dragModeActive : windowPreviewLabels.dragMode,
                    )}
                    onPress={() => setDragMode((value) => !value)}
                    disabled={controlReleasing}
                  />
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
                    disabled={controlReleasing}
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
                    disabled={controlReleasing}
                  />
                  <Button
                    size="compact"
                    tone={keyboardOpen ? "primary" : "secondary"}
                    label={m(windowPreviewLabels.keyboardMode)}
                    icon="keyboard"
                    onPress={toggleKeyboard}
                    disabled={controlReleasing}
                  />
                  <Button
                    size="compact"
                    tone="danger"
                    label={m(windowPreviewLabels.releaseControl)}
                    onPress={releaseControl}
                    disabled={controlReleasing}
                    loading={controlReleasing}
                  />
                </View>
                {keyboardOpen && !controlReleasing ? (
                  <View className="gap-2">
                    <View className="flex-row items-center gap-2">
                      <View className="flex-1 justify-center rounded-xl border border-border bg-subtle px-3">
                        <TextInput
                          autoCapitalize="none"
                          autoCorrect={false}
                          autoFocus
                          maxLength={64}
                          value={controlText}
                          onChangeText={(value) =>
                            setControlText(sanitizeWindowPreviewControlText(value))
                          }
                          onSubmitEditing={() => {
                            if (
                              controlText.length > 0 &&
                              sendInput({ kind: "text", text: controlText })
                            ) {
                              setControlText("");
                            }
                          }}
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
                        onPress={() => {
                          if (
                            controlText.length > 0 &&
                            sendInput({ kind: "text", text: controlText })
                          ) {
                            setControlText("");
                          }
                        }}
                      />
                    </View>
                    <View className="flex-row flex-wrap items-center gap-2">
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
                      <Button
                        size="compact"
                        tone="text"
                        label={m(windowPreviewLabels.closeKeyboard)}
                        onPress={() => {
                          setKeyboardOpen(false);
                          setControlText("");
                        }}
                      />
                    </View>
                    <AppText className="px-1 text-xs text-foreground-muted">
                      {m(windowPreviewLabels.controlTextHint)}
                    </AppText>
                  </View>
                ) : null}
                {controlFailureCopy !== null ? (
                  <AppText className="px-1 text-xs text-foreground-muted">
                    {controlFailureCopy.title}. {controlFailureCopy.detail}
                  </AppText>
                ) : null}
              </GlassSurface>
            ) : canRequestControl ? (
              <GlassSurface className="mb-2 gap-2 p-2">
                <View className="flex-row items-center gap-2">
                  <Button
                    size="compact"
                    tone="primary"
                    label={m(
                      controlRequesting
                        ? windowPreviewLabels.requestingControl
                        : windowPreviewLabels.requestControl,
                    )}
                    loading={controlRequesting}
                    disabled={controlRequesting}
                    onPress={requestControl}
                  />
                </View>
                {controlFailureCopy !== null ? (
                  <AppText className="px-1 text-xs text-foreground-muted">
                    {controlFailureCopy.title}. {controlFailureCopy.detail}
                  </AppText>
                ) : null}
              </GlassSurface>
            ) : null}
            <GlassSurface className="flex-row items-center gap-2 p-2">
              <View className="min-w-0 flex-1 gap-0.5 px-1">
                <View className="flex-row items-center gap-2">
                  <View className="h-2 w-2 rounded-full bg-adaptive-emerald-600-400" />
                  <AppText className="text-sm font-t3-medium text-foreground">
                    {m(windowPreviewLabels.live)}
                  </AppText>
                  {approvedSourceLabel !== null ? (
                    <AppText
                      numberOfLines={1}
                      className="min-w-0 flex-1 text-sm text-foreground-muted"
                    >
                      {approvedSourceLabel}
                    </AppText>
                  ) : null}
                </View>
                {liveMeta.length > 0 ? (
                  <AppText numberOfLines={1} className="text-xs text-foreground-muted">
                    {liveMeta}
                  </AppText>
                ) : null}
                {controlActive ? null : (
                  <AppText numberOfLines={2} className="text-xs text-foreground-muted">
                    {readOnlyHint}
                  </AppText>
                )}
              </View>
              <ControlPill
                label={m(windowPreviewLabels.endPreview)}
                icon="stop.fill"
                variant="primary"
                onPress={exit}
              />
            </GlassSurface>
          </View>
        </KeyboardStickyView>
      ) : null}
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
      <AppText textRole="title" className="text-center font-t3-bold text-foreground">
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
