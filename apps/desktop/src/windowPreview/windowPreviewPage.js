(() => {
  "use strict";

  const DISPLAY_MEDIA_CONSTRAINTS = {
    video: { frameRate: { ideal: 15, max: 15 }, width: { max: 1280 } },
    audio: false,
  };
  const SENDER_MAX_BITRATE = 1_500_000;
  const ICE_GATHERING_TIMEOUT_MS = 10_000;
  const CAPTURE_SIZE_TIMEOUT_MS = 5_000;
  const RECOVERY_TIMEOUT_MS = 10_000;
  const MAX_PENDING_OFFERS = 16;
  const MAX_PENDING_ICE = 256;
  const STRING_KEYS = [
    "brand",
    "requestEyebrow",
    "requestHeading",
    "requestDescription",
    "projectLabel",
    "threadLabel",
    "requesterLabel",
    "windowsHeading",
    "refresh",
    "loadingWindows",
    "noWindows",
    "allow",
    "deny",
    "startingCapture",
    "captureFailed",
    "controlBadge",
    "readOnlyBadge",
    "sharingHeading",
    "sharingDescription",
    "waitingViewer",
    "connected",
    "paused",
    "connectionFailed",
    "windowEnded",
    "stopSharing",
    "forgetWindow",
    "thumbnailImageAlt",
    "viewerFallback",
    "unknownProject",
  ];
  const IMAGE_DATA_URL_PATTERN = /^data:image\/[a-z0-9.+-]+(?:;[a-z0-9=._-]+)*,/iu;
  const INVALID_OFFER = Symbol("invalid_offer");

  const dom = {
    app: document.getElementById("app"),
    approvalView: document.getElementById("approval-view"),
    brandMark: document.getElementById("brand-mark"),
    requestEyebrow: document.getElementById("request-eyebrow"),
    requestHeading: document.getElementById("request-heading"),
    requestDescription: document.getElementById("request-description"),
    projectLabel: document.getElementById("project-label"),
    projectValue: document.getElementById("project-value"),
    threadRow: document.getElementById("thread-row"),
    threadLabel: document.getElementById("thread-label"),
    threadValue: document.getElementById("thread-value"),
    requesterLabel: document.getElementById("requester-label"),
    requesterValue: document.getElementById("requester-value"),
    windowsHeading: document.getElementById("windows-heading"),
    refreshButton: document.getElementById("refresh-button"),
    candidateList: document.getElementById("candidate-list"),
    noWindows: document.getElementById("no-windows"),
    approvalStatus: document.getElementById("approval-status"),
    approvalAlert: document.getElementById("approval-alert"),
    denyButton: document.getElementById("deny-button"),
    allowButton: document.getElementById("allow-button"),
    sharingView: document.getElementById("sharing-view"),
    sharingBrand: document.getElementById("sharing-brand"),
    readOnlyBadge: document.getElementById("readonly-badge"),
    stopButton: document.getElementById("stop-button"),
    forgetButton: document.getElementById("forget-button"),
    sharingHeading: document.getElementById("sharing-heading"),
    sharingHeadingText: document.getElementById("sharing-heading-text"),
    sharingTarget: document.getElementById("sharing-target"),
    sharingDescription: document.getElementById("sharing-description"),
    previewVideo: document.getElementById("preview-video"),
    sharingStatus: document.getElementById("sharing-status"),
    sharingAlert: document.getElementById("sharing-alert"),
    sizeProbe: document.getElementById("size-probe"),
  };

  const host = window.windowPreviewHost;

  let offOffer = null;
  let offResetMedia = null;
  let resumable = false;
  let offIce = null;
  let offControlActive = null;
  let offCapturePaused = null;
  let offStopRequested = null;
  let offForgetRequested = null;
  let capturePaused = false;
  let initialized = false;
  let disposed = false;
  let terminal = false;
  let denySent = false;
  let capturing = false;
  let refreshing = false;
  let sharingActive = false;
  let negotiationStarted = false;
  let remoteDescriptionReady = false;
  let captureEpoch;
  let selectedToken = null;
  let candidates = [];
  let strings = {};
  let capturedStream = null;
  let capturedTrack = null;
  let rtcConfig = { iceServers: [] };
  let peer = null;
  let geometry = null;
  let phase = "waiting";
  let trackMuted = false;
  let recoveringTransport = false;
  let lastStateKey = "";
  let pendingOffers = [];
  let pendingIce = [];
  let pendingReset = null;
  let recoveryTimer;
  let iceGatherTimer;
  let iceGatherSettle = null;
  let probeTimer;
  let probeSettle = null;

  const isRecord = (value) => typeof value === "object" && value !== null;
  const isNonNegativeInteger = (value) =>
    typeof value === "number" && Number.isInteger(value) && value >= 0;
  const isNonEmptyString = (value) => typeof value === "string" && value.trim().length > 0;

  const toPositivePixels = (value) => {
    const numeric = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(numeric) || numeric <= 0) return 0;
    return Math.round(numeric);
  };

  const sizeFrom = (width, height) => {
    const widthPx = toPositivePixels(width);
    const heightPx = toPositivePixels(height);
    return widthPx > 0 && heightPx > 0 ? { widthPx, heightPx } : null;
  };

  const normalizeStrings = (value) => {
    const source = isRecord(value) ? value : {};
    const normalized = {};
    for (const key of STRING_KEYS) {
      normalized[key] = typeof source[key] === "string" ? source[key] : "";
    }
    return normalized;
  };

  const safeImageDataUrl = (value) =>
    typeof value === "string" && IMAGE_DATA_URL_PATTERN.test(value) ? value : undefined;

  const normalizeRequest = (value) => {
    const source = isRecord(value) ? value : {};
    return {
      projectTitle: typeof source.projectTitle === "string" ? source.projectTitle.trim() : "",
      threadTitle: typeof source.threadTitle === "string" ? source.threadTitle.trim() : "",
      viewerLabel: typeof source.viewerLabel === "string" ? source.viewerLabel.trim() : "",
    };
  };

  const normalizeCandidates = (value) => {
    if (!Array.isArray(value)) return [];
    const seen = new Set();
    const normalized = [];
    for (const raw of value) {
      if (!isRecord(raw) || typeof raw.token !== "string" || !isNonEmptyString(raw.token)) continue;
      if (seen.has(raw.token)) continue;
      seen.add(raw.token);
      normalized.push({
        token: raw.token,
        title: typeof raw.title === "string" ? raw.title : "",
        thumbnailDataUrl: safeImageDataUrl(raw.thumbnailDataUrl),
        iconDataUrl: safeImageDataUrl(raw.iconDataUrl),
      });
    }
    return normalized;
  };

  const normalizeOffer = (value) => {
    if (!isRecord(value)) return null;
    if (!isNonNegativeInteger(value.epoch) || !isNonNegativeInteger(value.seq)) return null;
    if (!isNonEmptyString(value.sdp)) return null;
    return { epoch: value.epoch, seq: value.seq, sdp: value.sdp };
  };

  const normalizeIce = (value) => {
    if (!isRecord(value)) return null;
    if (!isNonNegativeInteger(value.epoch) || !isNonNegativeInteger(value.seq)) return null;
    if (!isNonEmptyString(value.candidate)) return null;
    return { epoch: value.epoch, seq: value.seq, candidate: value.candidate };
  };

  const focusElement = (element) => {
    if (!element || typeof element.focus !== "function") return;
    try {
      element.focus({ preventScroll: true });
    } catch {
      try {
        element.focus();
      } catch {}
    }
  };

  const playVideo = (video) => {
    if (!video || typeof video.play !== "function") return;
    try {
      const result = video.play();
      if (result && typeof result.catch === "function") result.catch(() => {});
    } catch {}
  };

  const stopStreamTracks = (stream) => {
    if (!stream || typeof stream.getTracks !== "function") return;
    let tracks;
    try {
      tracks = stream.getTracks();
    } catch {
      return;
    }
    if (!Array.isArray(tracks)) return;
    for (const track of tracks) {
      if (track && typeof track.stop === "function") {
        try {
          track.stop();
        } catch {}
      }
    }
  };

  const setApprovalStatus = (text) => {
    dom.approvalStatus.textContent = text;
  };

  const setApprovalAlert = (text) => {
    dom.approvalAlert.textContent = text;
    dom.approvalAlert.hidden = text.length === 0;
  };

  const clearApprovalAlert = () => {
    setApprovalAlert("");
  };

  const setSharingStatus = (text) => {
    dom.sharingStatus.textContent = text;
  };

  const setSharingAlert = (text) => {
    dom.sharingAlert.textContent = text;
    dom.sharingAlert.hidden = text.length === 0;
  };

  const clearSharingAlert = () => {
    setSharingAlert("");
  };

  const clearRecoveryTimer = () => {
    if (recoveryTimer === undefined) return;
    window.clearTimeout(recoveryTimer);
    recoveryTimer = undefined;
  };

  const teardownMedia = () => {
    clearRecoveryTimer();
    if (iceGatherSettle !== null) {
      const settle = iceGatherSettle;
      iceGatherSettle = null;
      settle();
    }
    if (iceGatherTimer !== undefined) {
      window.clearTimeout(iceGatherTimer);
      iceGatherTimer = undefined;
    }
    if (probeTimer !== undefined) {
      window.clearTimeout(probeTimer);
      probeTimer = undefined;
    }
    if (probeSettle !== null) {
      const settle = probeSettle;
      probeSettle = null;
      settle();
    }
    const track = capturedTrack;
    capturedTrack = null;
    if (track) {
      track.onended = null;
      track.onmute = null;
      track.onunmute = null;
    }
    if (dom.previewVideo) {
      dom.previewVideo.onresize = null;
      dom.previewVideo.srcObject = null;
    }
    if (dom.sizeProbe) {
      dom.sizeProbe.onloadedmetadata = null;
      dom.sizeProbe.onresize = null;
      dom.sizeProbe.onloadeddata = null;
      dom.sizeProbe.srcObject = null;
    }
    const stream = capturedStream;
    capturedStream = null;
    stopStreamTracks(stream);
    const connection = peer;
    peer = null;
    remoteDescriptionReady = false;
    pendingIce = [];
    pendingOffers = [];
    if (connection) {
      connection.onconnectionstatechange = null;
      connection.onicegatheringstatechange = null;
      try {
        connection.close();
      } catch {}
    }
    sharingActive = false;
    recoveringTransport = false;
    pendingReset = null;
  };

  const renderStaticCopy = () => {
    dom.brandMark.textContent = strings.brand;
    dom.requestEyebrow.textContent = strings.requestEyebrow;
    dom.requestHeading.textContent = strings.requestHeading;
    dom.requestDescription.textContent = strings.requestDescription;
    dom.windowsHeading.textContent = strings.windowsHeading;
    dom.refreshButton.textContent = strings.refresh;
    dom.allowButton.textContent = strings.allow;
    dom.denyButton.textContent = strings.deny;
    dom.readOnlyBadge.textContent = strings.readOnlyBadge;
    dom.sharingHeadingText.textContent = strings.sharingHeading;
    dom.sharingDescription.textContent = strings.sharingDescription;
    dom.stopButton.textContent = strings.stopSharing;
    dom.forgetButton.textContent = strings.forgetWindow;
    document.title = strings.brand;
  };

  const renderRequest = (request) => {
    dom.projectLabel.textContent = strings.projectLabel;
    dom.projectValue.textContent = request.projectTitle || strings.unknownProject;
    dom.threadLabel.textContent = strings.threadLabel;
    dom.threadValue.textContent = request.threadTitle;
    dom.threadRow.hidden = request.threadTitle.length === 0;
    dom.requesterLabel.textContent = strings.requesterLabel;
    dom.requesterValue.textContent = request.viewerLabel || strings.viewerFallback;
    dom.sharingBrand.textContent = dom.requesterValue.textContent;
    dom.sharingBrand.title = dom.requesterValue.textContent;
  };

  const updateApprovalControls = () => {
    if (!initialized) return;
    const locked = capturing || refreshing || terminal || disposed;
    dom.allowButton.disabled = selectedToken === null || locked;
    dom.refreshButton.disabled = locked;
    dom.denyButton.disabled = terminal || denySent;
    for (const input of dom.candidateList.querySelectorAll('input[type="radio"]')) {
      input.disabled = locked;
    }
  };

  const updateSharingControls = () => {
    dom.stopButton.disabled = terminal || disposed;
    dom.forgetButton.disabled = terminal || disposed;
  };

  const createImage = (className, source, alt, decorative) => {
    const image = document.createElement("img");
    image.className = className;
    image.src = source;
    image.alt = alt;
    image.draggable = false;
    if (decorative) image.setAttribute("aria-hidden", "true");
    return image;
  };

  const createCandidateRow = (candidate) => {
    const label = document.createElement("label");
    label.className = "candidate";

    const input = document.createElement("input");
    input.type = "radio";
    input.name = "window-candidate";
    input.value = candidate.token;
    input.className = "candidate-input";
    input.checked = candidate.token === selectedToken;
    input.disabled = capturing || refreshing || terminal;
    input.addEventListener("change", () => {
      if (!input.checked || terminal || disposed || capturing) return;
      selectedToken = candidate.token;
      clearApprovalAlert();
      updateApprovalControls();
      host.select(candidate.token);
    });

    const content = document.createElement("div");
    content.className = "candidate-content";

    const media = document.createElement("div");
    media.className = "candidate-media";
    if (candidate.thumbnailDataUrl) {
      media.append(
        createImage(
          "candidate-thumb",
          candidate.thumbnailDataUrl,
          strings.thumbnailImageAlt,
          false,
        ),
      );
    } else if (candidate.iconDataUrl) {
      media.append(createImage("candidate-icon", candidate.iconDataUrl, "", true));
    } else {
      const placeholder = document.createElement("span");
      placeholder.className = "candidate-placeholder";
      placeholder.setAttribute("aria-hidden", "true");
      media.append(placeholder);
    }

    const heading = document.createElement("div");
    heading.className = "candidate-heading";
    if (candidate.thumbnailDataUrl && candidate.iconDataUrl) {
      heading.append(createImage("candidate-inline-icon", candidate.iconDataUrl, "", true));
    }
    const title = document.createElement("span");
    title.className = "candidate-title";
    title.textContent = candidate.title;
    heading.append(title);

    content.append(media, heading);
    label.append(input, content);
    return label;
  };

  const renderCandidates = (focusFirst) => {
    dom.candidateList.replaceChildren();
    dom.candidateList.hidden = candidates.length === 0;
    dom.noWindows.hidden = candidates.length !== 0;
    dom.noWindows.textContent = candidates.length === 0 ? strings.noWindows : "";
    for (const candidate of candidates) {
      dom.candidateList.append(createCandidateRow(candidate));
    }
    updateApprovalControls();
    if (!focusFirst || terminal || disposed) return;
    const preferredRadio =
      dom.candidateList.querySelector('input[type="radio"]:checked') ??
      dom.candidateList.querySelector('input[type="radio"]');
    if (preferredRadio) {
      focusElement(preferredRadio);
    } else if (!dom.refreshButton.disabled) {
      focusElement(dom.refreshButton);
    } else if (!dom.denyButton.disabled) {
      focusElement(dom.denyButton);
    }
  };

  const addIceCandidate = (connection, candidate) => {
    try {
      const result = connection.addIceCandidate({ candidate });
      if (result && typeof result.catch === "function") result.catch(() => {});
    } catch {}
  };

  const flushPendingIce = (connection) => {
    if (connection !== peer || !remoteDescriptionReady || terminal || disposed) return;
    if (pendingIce.length === 0) return;
    const queued = pendingIce;
    pendingIce = [];
    for (const item of queued) {
      if (item.epoch !== captureEpoch) continue;
      addIceCandidate(connection, item.candidate);
    }
  };

  const handleIce = (value) => {
    if (disposed || terminal) return;
    const ice = normalizeIce(value);
    if (!ice) return;
    if (captureEpoch !== undefined && ice.epoch !== captureEpoch) return;
    if (peer && remoteDescriptionReady) {
      addIceCandidate(peer, ice.candidate);
      return;
    }
    if (pendingIce.length < MAX_PENDING_ICE) pendingIce.push(ice);
  };

  const reportState = (state, reason) => {
    if (
      capturePaused ||
      !sharingActive ||
      terminal ||
      disposed ||
      captureEpoch === undefined ||
      !geometry
    )
      return;
    const key = `${state}|${reason ?? ""}|${geometry.widthPx}x${geometry.heightPx}`;
    if (key === lastStateKey) return;
    lastStateKey = key;
    const input = {
      epoch: captureEpoch,
      state,
      geometry: { widthPx: geometry.widthPx, heightPx: geometry.heightPx },
    };
    if (reason) input.reason = reason;
    host.state(input);
  };

  const reportConnectionState = () => {
    if (phase === "connected") {
      if (trackMuted) reportState("paused", "window_hidden");
      else reportState("viewing");
    } else if (phase === "paused" && !recoveringTransport) {
      reportState("paused", trackMuted ? "window_hidden" : "paused_by_host");
    }
  };

  const applySharingStatus = () => {
    if (!sharingActive || terminal || disposed) return;
    if (capturePaused || trackMuted || phase === "paused") {
      setSharingStatus(strings.paused);
    } else if (phase === "connected") {
      setSharingStatus(strings.connected);
    } else {
      setSharingStatus(strings.waitingViewer);
    }
  };

  const handleCapturePaused = (paused) => {
    if (disposed || terminal || paused === capturePaused) return;
    capturePaused = paused;
    if (capturedTrack) capturedTrack.enabled = !paused;
    applySharingStatus();
    if (!paused && sharingActive) {
      lastStateKey = "";
      reportConnectionState();
    }
  };

  const startRecoveryTimer = (epoch) => {
    if (recoveryTimer !== undefined || terminal || disposed) return;
    recoveryTimer = window.setTimeout(() => {
      recoveryTimer = undefined;
      if (disposed || terminal || phase === "connected" || epoch !== captureEpoch) return;
      failConnection();
    }, RECOVERY_TIMEOUT_MS);
  };

  const applyResetMedia = (epoch, ice) => {
    clearRecoveryTimer();
    recoveringTransport = false;
    const old = peer;
    peer = null;
    if (iceGatherSettle) iceGatherSettle();
    if (old) {
      old.onconnectionstatechange = null;
      old.onicegatheringstatechange = null;
      old.close();
    }
    pendingIce = pendingIce.filter((item) => item.epoch === epoch);
    pendingOffers = pendingOffers.filter((offer) => offer.epoch === epoch);
    remoteDescriptionReady = false;
    negotiationStarted = false;
    captureEpoch = epoch;
    lastStateKey = "";
    phase = "waiting";
    rtcConfig = ice ?? { iceServers: [] };
    applySharingStatus();
  };

  const failConnection = () => {
    if (disposed || terminal) return;
    terminal = true;
    setSharingStatus("");
    setSharingAlert(strings.connectionFailed);
    teardownMedia();
    updateSharingControls();
    host.stop();
  };

  const handleConnectionStateChange = (connection) => {
    if (connection !== peer || terminal || disposed) return;
    const next = connection.connectionState;
    if (next === "connected") {
      clearRecoveryTimer();
      recoveringTransport = false;
      phase = "connected";
      applySharingStatus();
      reportConnectionState();
    } else if (resumable && (next === "disconnected" || next === "failed")) {
      // The server owns the recovery budget and sends resetMedia or stop for a resumable
      // session, so keep the last frame/track alive and do not schedule a page-side timeout.
      recoveringTransport = true;
      lastStateKey = "";
      phase = "paused";
      applySharingStatus();
    } else if (next === "disconnected") {
      phase = "paused";
      recoveringTransport = false;
      applySharingStatus();
      reportConnectionState();
      startRecoveryTimer(captureEpoch);
    } else if (next === "failed" || next === "closed") {
      failConnection();
    } else if (phase !== "paused" && phase !== "connected") {
      phase = "waiting";
      applySharingStatus();
    }
  };

  const handleTrackMute = () => {
    if (disposed || terminal || !sharingActive || trackMuted) return;
    trackMuted = true;
    applySharingStatus();
    reportState("paused", "window_hidden");
  };

  const handleTrackUnmute = () => {
    if (disposed || terminal || !sharingActive || !trackMuted) return;
    trackMuted = false;
    applySharingStatus();
    if (phase === "connected") reportState("viewing");
  };

  const handleTrackEnded = () => {
    if (disposed || terminal) return;
    terminal = true;
    setSharingStatus("");
    setSharingAlert(strings.windowEnded);
    teardownMedia();
    updateSharingControls();
    host.captureEnded();
  };

  const handlePreviewResize = () => {
    if (disposed || terminal || !sharingActive) return;
    const next = sizeFrom(dom.previewVideo.videoWidth, dom.previewVideo.videoHeight);
    if (!next) return;
    if (geometry && geometry.widthPx === next.widthPx && geometry.heightPx === next.heightPx)
      return;
    geometry = next;
    reportConnectionState();
  };

  const hasSingleVideoOffer = (sdp) => {
    if (typeof sdp !== "string") return false;
    const trimmed = sdp.trim();
    if (!trimmed.startsWith("v=0")) return false;
    let mediaLines = 0;
    let videoLines = 0;
    for (const line of trimmed.split(/\r?\n/u)) {
      if (!line.startsWith("m=")) continue;
      mediaLines += 1;
      if (line.startsWith("m=video ")) videoLines += 1;
    }
    return mediaLines === 1 && videoLines === 1;
  };

  const configureSenderBitrate = async (sender) => {
    if (typeof sender.getParameters !== "function") return;
    if (typeof sender.setParameters !== "function") return;
    const parameters = sender.getParameters();
    const encodings = parameters && Array.isArray(parameters.encodings) ? parameters.encodings : [];
    if (encodings.length === 0) return;
    for (const encoding of encodings) encoding.maxBitrate = SENDER_MAX_BITRATE;
    await sender.setParameters(parameters);
  };

  const waitForIceGathering = (connection) =>
    new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (iceGatherTimer !== undefined) {
          window.clearTimeout(iceGatherTimer);
          iceGatherTimer = undefined;
        }
        connection.onicegatheringstatechange = null;
        if (iceGatherSettle === finish) iceGatherSettle = null;
        resolve();
      };
      iceGatherSettle = finish;
      if (connection.iceGatheringState === "complete") {
        finish();
        return;
      }
      connection.onicegatheringstatechange = () => {
        if (connection.iceGatheringState === "complete") finish();
      };
      iceGatherTimer = window.setTimeout(finish, ICE_GATHERING_TIMEOUT_MS);
    });

  const rejectAndStop = (epoch, reason) => {
    if (disposed || terminal) return;
    terminal = true;
    setSharingStatus("");
    setSharingAlert(strings.connectionFailed);
    teardownMedia();
    updateSharingControls();
    host.reject({ epoch, reason });
    host.stop();
  };

  const negotiate = async (offer) => {
    const epoch = offer.epoch;
    if (!hasSingleVideoOffer(offer.sdp)) {
      rejectAndStop(epoch, "invalid_offer");
      return;
    }
    let connection;
    try {
      connection = peer ?? new RTCPeerConnection(rtcConfig);
    } catch {
      rejectAndStop(epoch, "internal_error");
      return;
    }
    peer = connection;
    remoteDescriptionReady = false;
    lastStateKey = "";
    connection.onconnectionstatechange = () => {
      handleConnectionStateChange(connection);
    };
    try {
      try {
        await connection.setRemoteDescription({ type: "offer", sdp: offer.sdp });
      } catch {
        throw INVALID_OFFER;
      }
      if (peer !== connection || terminal || disposed) return;
      const transceivers =
        typeof connection.getTransceivers === "function" ? connection.getTransceivers() : [];
      if (!Array.isArray(transceivers) || transceivers.length !== 1) throw INVALID_OFFER;
      const transceiver = transceivers[0];
      if (!transceiver || transceiver.receiver?.track?.kind !== "video") throw INVALID_OFFER;
      const sender = transceiver.sender;
      if (!sender || typeof sender.replaceTrack !== "function") throw INVALID_OFFER;
      transceiver.direction = "sendonly";
      if (!capturedTrack || capturedTrack.readyState === "ended") throw new Error("no track");
      await sender.replaceTrack(capturedTrack);
      if (peer !== connection || terminal || disposed) return;
      remoteDescriptionReady = true;
      flushPendingIce(connection);
      const answer = await connection.createAnswer();
      if (peer !== connection || terminal || disposed) return;
      await connection.setLocalDescription(answer);
      if (peer !== connection || terminal || disposed) return;
      await configureSenderBitrate(sender);
      if (peer !== connection || terminal || disposed) return;
      await waitForIceGathering(connection);
      if (peer !== connection || terminal || disposed) return;
      const localDescription = connection.localDescription;
      if (!localDescription || !isNonEmptyString(localDescription.sdp)) {
        throw new Error("missing answer");
      }
      host.answer({ epoch, sdp: localDescription.sdp });
    } catch (error) {
      if (peer !== connection || terminal || disposed) return;
      rejectAndStop(epoch, error === INVALID_OFFER ? "invalid_offer" : "internal_error");
    }
  };

  const handleOffer = (value) => {
    if (disposed || terminal) return;
    const offer = normalizeOffer(value);
    if (!offer) return;
    if (!sharingActive || captureEpoch === undefined) {
      if (pendingOffers.length < MAX_PENDING_OFFERS) pendingOffers.push(offer);
      return;
    }
    if (
      offer.epoch !== captureEpoch ||
      (negotiationStarted &&
        (!resumable || !peer || peer.signalingState !== "stable" || !remoteDescriptionReady))
    )
      return;
    negotiationStarted = true;
    void negotiate(offer);
  };

  const drainPendingOffers = () => {
    if (!sharingActive || terminal || disposed || negotiationStarted) return;
    const index = pendingOffers.findIndex((offer) => offer.epoch === captureEpoch);
    if (index === -1) return;
    const [offer] = pendingOffers.splice(index, 1);
    negotiationStarted = true;
    void negotiate(offer);
  };

  const enterSharing = (stream, track, ready, size) => {
    capturedStream = stream;
    capturedTrack = track;
    track.enabled = !capturePaused;
    captureEpoch = ready.epoch;
    geometry = { widthPx: size.widthPx, heightPx: size.heightPx };
    phase = "waiting";
    trackMuted = false;
    recoveringTransport = false;
    lastStateKey = "";
    negotiationStarted = false;
    remoteDescriptionReady = false;
    sharingActive = true;

    const label = typeof ready.label === "string" ? ready.label.trim() : "";
    const fallbackCandidate = candidates.find((candidate) => candidate.token === selectedToken);
    const target = label || (fallbackCandidate ? fallbackCandidate.title : "");
    dom.sharingTarget.textContent = target;
    dom.sharingTarget.hidden = target.length === 0;

    track.onended = handleTrackEnded;
    track.onmute = handleTrackMute;
    track.onunmute = handleTrackUnmute;
    dom.previewVideo.muted = true;
    dom.previewVideo.autoplay = true;
    dom.previewVideo.playsInline = true;
    dom.previewVideo.srcObject = stream;
    dom.previewVideo.onresize = handlePreviewResize;
    playVideo(dom.previewVideo);

    dom.approvalView.hidden = true;
    dom.sharingView.hidden = false;
    dom.app.dataset.view = "sharing";
    setApprovalStatus("");
    clearApprovalAlert();
    clearSharingAlert();
    applySharingStatus();
    updateSharingControls();
    focusElement(dom.sharingHeading);

    if (track.readyState === "ended") {
      handleTrackEnded();
      return;
    }
    if (pendingReset !== null) {
      const reset = pendingReset;
      pendingReset = null;
      if (reset.epoch === captureEpoch + 1) applyResetMedia(reset.epoch, reset.ice);
    }
    if (track.muted === true) handleTrackMute();
    drainPendingOffers();
  };

  const beginCapture = () => {
    if (!initialized || capturing || refreshing || terminal || disposed || selectedToken === null) {
      return;
    }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== "function") {
      handleCaptureFailure();
      return;
    }
    capturing = true;
    clearApprovalAlert();
    setApprovalStatus(strings.startingCapture);
    updateApprovalControls();
    let streamPromise;
    try {
      // getDisplayMedia must be called synchronously in the click gesture so Electron sees the user activation.
      streamPromise = navigator.mediaDevices.getDisplayMedia(DISPLAY_MEDIA_CONSTRAINTS);
    } catch {
      handleCaptureFailure();
      return;
    }
    void (async () => {
      try {
        const stream = await streamPromise;
        if (terminal || disposed) {
          stopStreamTracks(stream);
          return;
        }
        if (!stream) throw new Error("no stream");
        capturedStream = stream;
        const track =
          typeof stream.getVideoTracks === "function" ? stream.getVideoTracks()[0] : undefined;
        if (!track || track.kind !== "video" || track.readyState === "ended") {
          throw new Error("no video track");
        }
        capturedTrack = track;
        const size = await resolveCaptureSize(stream, track);
        if (terminal || disposed) return;
        const ready = await host.captureReady({ widthPx: size.widthPx, heightPx: size.heightPx });
        if (terminal || disposed) return;
        if (!isRecord(ready) || !isNonNegativeInteger(ready.epoch)) {
          throw new Error("invalid capture epoch");
        }
        capturing = false;
        enterSharing(stream, track, ready, size);
      } catch {
        if (terminal || disposed) return;
        handleCaptureFailure();
      }
    })();
  };

  const readTrackDimensions = (track) => {
    let settings;
    try {
      settings = typeof track.getSettings === "function" ? track.getSettings() : null;
    } catch {
      return null;
    }
    if (!settings) return null;
    return sizeFrom(settings.width, settings.height);
  };

  const waitForProbeDimensions = (stream) =>
    new Promise((resolve) => {
      let settled = false;
      const finish = (size) => {
        if (settled) return;
        settled = true;
        if (probeTimer !== undefined) {
          window.clearTimeout(probeTimer);
          probeTimer = undefined;
        }
        if (probeSettle !== null) probeSettle = null;
        dom.sizeProbe.onloadedmetadata = null;
        dom.sizeProbe.onresize = null;
        dom.sizeProbe.onloadeddata = null;
        resolve(size);
      };
      const check = () => {
        const size = sizeFrom(dom.sizeProbe.videoWidth, dom.sizeProbe.videoHeight);
        if (size) finish(size);
      };
      probeSettle = () => finish(null);
      dom.sizeProbe.onloadedmetadata = check;
      dom.sizeProbe.onresize = check;
      dom.sizeProbe.onloadeddata = check;
      dom.sizeProbe.muted = true;
      dom.sizeProbe.playsInline = true;
      dom.sizeProbe.srcObject = stream;
      playVideo(dom.sizeProbe);
      if (dom.sizeProbe.videoWidth > 0 && dom.sizeProbe.videoHeight > 0) {
        check();
        return;
      }
      probeTimer = window.setTimeout(() => finish(null), CAPTURE_SIZE_TIMEOUT_MS);
    });

  const resolveCaptureSize = async (stream, track) => {
    const reported = readTrackDimensions(track);
    if (reported) return reported;
    const probed = await waitForProbeDimensions(stream);
    if (probed) return probed;
    throw new Error("capture size unavailable");
  };

  const handleCaptureFailure = () => {
    if (disposed || terminal) return;
    capturing = false;
    setApprovalStatus("");
    setApprovalAlert(strings.captureFailed);
    teardownMedia();
    selectedToken = null;
    renderCandidates(false);
    void refreshCandidates({ userInitiated: false, focus: true });
  };

  const refreshCandidates = async ({ userInitiated, focus }) => {
    if (!initialized || refreshing || capturing || terminal || disposed) return;
    refreshing = true;
    if (userInitiated) clearApprovalAlert();
    setApprovalStatus(strings.loadingWindows);
    updateApprovalControls();
    let listed = null;
    try {
      const result = await host.listWindows();
      listed = normalizeCandidates(result);
    } catch {
      listed = null;
    }
    if (disposed || terminal) {
      refreshing = false;
      return;
    }
    refreshing = false;
    if (listed !== null) candidates = listed;
    selectedToken = null;
    renderCandidates(focus);
    setApprovalStatus("");
    updateApprovalControls();
  };

  const requestStop = () => {
    if (disposed || terminal) return;
    if (!sharingActive) {
      requestDeny();
      return;
    }
    terminal = true;
    teardownMedia();
    updateSharingControls();
    host.stop();
  };

  const requestForget = () => {
    if (disposed || terminal || !sharingActive) return;
    terminal = true;
    teardownMedia();
    updateSharingControls();
    host.forget();
  };

  const requestDeny = () => {
    if (!initialized || disposed || terminal || denySent) return;
    denySent = true;
    terminal = true;
    capturing = false;
    teardownMedia();
    updateApprovalControls();
    host.deny();
  };

  const onKeyDown = (event) => {
    if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
    if (disposed || terminal || !initialized) return;
    event.preventDefault();
    if (sharingActive) requestStop();
    else requestDeny();
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    terminal = true;
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("pagehide", onPageHide);
    window.removeEventListener("unload", onUnload);
    offResetMedia?.();
    offResetMedia = null;
    if (offOffer) {
      offOffer();
      offOffer = null;
    }
    offControlActive?.();
    offControlActive = null;
    offStopRequested?.();
    offStopRequested = null;
    offForgetRequested?.();
    offForgetRequested = null;
    if (offCapturePaused) {
      offCapturePaused();
      offCapturePaused = null;
    }
    if (offIce) {
      offIce();
      offIce = null;
    }
    teardownMedia();
  };

  const onPageHide = () => {
    dispose();
  };

  const onUnload = () => {
    dispose();
  };

  const initialize = async () => {
    const init = await host.ready();
    if (disposed) return;
    const source = isRecord(init) ? init : {};
    resumable = source.resumable === true;
    rtcConfig = source.ice ?? { iceServers: [] };
    strings = normalizeStrings(source.strings);
    const request = normalizeRequest(source.request);
    candidates = normalizeCandidates(source.candidates);
    renderStaticCopy();
    renderRequest(request);
    dom.app.dataset.view = "approval";
    dom.approvalView.hidden = false;
    dom.sharingView.hidden = true;
    setApprovalStatus("");
    clearApprovalAlert();
    clearSharingAlert();
    setSharingStatus("");
    initialized = true;
    selectedToken =
      typeof source.selectedToken === "string" &&
      candidates.some((candidate) => candidate.token === source.selectedToken)
        ? source.selectedToken
        : null;
    renderCandidates(true);
    dom.forgetButton.hidden = source.projectControl === true;
    host.approvalReady();
    if (source.autoApprove === true && selectedToken !== null) {
      beginCapture();
    }
  };

  if (
    !host ||
    typeof host.ready !== "function" ||
    Object.values(dom).some((element) => element === null)
  ) {
    window.close();
    return;
  }

  dom.allowButton.addEventListener("click", beginCapture);
  dom.denyButton.addEventListener("click", requestDeny);
  dom.refreshButton.addEventListener("click", () => {
    void refreshCandidates({ userInitiated: true, focus: true });
  });
  dom.stopButton.addEventListener("click", requestStop);
  dom.forgetButton.addEventListener("click", requestForget);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("unload", onUnload);
  offControlActive = host.onControlActive((active) => {
    if (disposed || !strings) return;
    dom.readOnlyBadge.textContent = active ? strings.controlBadge : strings.readOnlyBadge;
    dom.readOnlyBadge.dataset.active = String(active);
  });
  offCapturePaused = host.onCapturePaused(handleCapturePaused);
  if (typeof host.onStopRequested === "function") {
    offStopRequested = host.onStopRequested(requestStop);
  }
  if (typeof host.onForgetRequested === "function") {
    offForgetRequested = host.onForgetRequested(requestForget);
  }
  if (typeof host.onResetMedia === "function")
    offResetMedia = host.onResetMedia(({ epoch, ice }) => {
      if (terminal || disposed || !isNonNegativeInteger(epoch)) return;
      if (!sharingActive || captureEpoch === undefined) {
        pendingReset = { epoch, ice };
        return;
      }
      if (epoch !== captureEpoch + 1) return;
      applyResetMedia(epoch, ice);
    });
  if (typeof host.onOffer === "function") offOffer = host.onOffer(handleOffer);
  if (typeof host.onIce === "function") offIce = host.onIce(handleIce);
  void initialize().catch(() => {
    if (!disposed) window.close();
  });
})();
