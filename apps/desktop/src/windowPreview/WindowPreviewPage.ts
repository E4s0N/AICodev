import pageScript from "./windowPreviewPage.js?raw";

const WINDOW_PREVIEW_PAGE_CSP =
  "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'";

/** Self-contained approval and capture page loaded by the desktop window preview host. */
export function buildWindowPreviewPageHtml(): string {
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="${WINDOW_PREVIEW_PAGE_CSP}">
    <meta name="color-scheme" content="light dark">
    <title></title>
    <style>
      :root {
        color-scheme: light dark;
        --bg: #f5f5f7;
        --surface: #ffffff;
        --surface-muted: #efeff2;
        --fg: #16181d;
        --fg-muted: #5c6270;
        --border: rgba(16, 18, 23, 0.12);
        --border-strong: rgba(16, 18, 23, 0.24);
        --accent: #2563eb;
        --accent-fg: #ffffff;
        --accent-soft: rgba(37, 99, 235, 0.1);
        --danger: #b42318;
        --danger-soft: rgba(180, 35, 24, 0.08);
        --focus: #2563eb;
        --video-bg: #0b0c0f;
        --radius: 12px;
        --radius-sm: 8px;
        --shadow: 0 1px 2px rgba(16, 18, 23, 0.06), 0 8px 24px rgba(16, 18, 23, 0.05);
      }
      @media (prefers-color-scheme: dark) {
        :root {
          --bg: #0f1115;
          --surface: #171a20;
          --surface-muted: #1e222a;
          --fg: #f2f4f8;
          --fg-muted: #a3aab6;
          --border: rgba(255, 255, 255, 0.12);
          --border-strong: rgba(255, 255, 255, 0.26);
          --accent: #6f9bff;
          --accent-fg: #081226;
          --accent-soft: rgba(111, 155, 255, 0.16);
          --danger: #ff786d;
          --danger-soft: rgba(255, 120, 109, 0.12);
          --focus: #94b4ff;
          --shadow: 0 1px 2px rgba(0, 0, 0, 0.4), 0 12px 32px rgba(0, 0, 0, 0.35);
        }
      }
      *,
      *::before,
      *::after {
        box-sizing: border-box;
      }
      [hidden] {
        display: none !important;
      }
      html,
      body {
        height: 100%;
        margin: 0;
      }
      body {
        background: var(--bg);
        color: var(--fg);
        font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
        font-size: 14px;
        line-height: 1.45;
        overflow: auto;
        -webkit-font-smoothing: antialiased;
      }
      button {
        font: inherit;
        color: inherit;
      }
      .app {
        min-height: 100%;
      }
      .approval {
        display: flex;
        flex-direction: column;
        gap: 14px;
        width: 100%;
        max-width: 920px;
        height: 100vh;
        min-height: 480px;
        margin: 0 auto;
        padding: 24px 28px;
      }
      .brand-row {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
      }
      .brand {
        font-size: 13px;
        font-weight: 650;
        color: var(--fg-muted);
        overflow-wrap: anywhere;
      }
      .eyebrow {
        min-width: 0;
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: var(--fg-muted);
        overflow-wrap: anywhere;
      }
      .approval-header {
        flex: 0 0 auto;
        min-width: 0;
      }
      .heading {
        margin: 6px 0 0;
        font-size: 24px;
        line-height: 1.2;
        letter-spacing: -0.01em;
        overflow-wrap: anywhere;
      }
      .description {
        margin: 6px 0 0;
        font-size: 13px;
        color: var(--fg-muted);
        overflow-wrap: anywhere;
      }
      .request-card {
        flex: 0 0 auto;
        display: grid;
        gap: 8px;
        min-width: 0;
        margin: 0;
        padding: 12px 14px;
        background: var(--surface);
        border: 1px solid var(--border);
        border-radius: var(--radius);
        box-shadow: var(--shadow);
      }
      .request-row {
        display: grid;
        grid-template-columns: minmax(84px, 112px) minmax(0, 1fr);
        gap: 12px;
        align-items: baseline;
        min-width: 0;
      }
      .request-label {
        margin: 0;
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        color: var(--fg-muted);
        overflow-wrap: anywhere;
      }
      .request-value {
        margin: 0;
        min-width: 0;
        font-size: 14px;
        font-weight: 500;
        overflow-wrap: anywhere;
      }
      .windows-section {
        flex: 1 1 auto;
        display: flex;
        flex-direction: column;
        gap: 8px;
        min-height: 0;
      }
      .section-header {
        flex: 0 0 auto;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        min-width: 0;
      }
      .section-heading {
        margin: 0;
        min-width: 0;
        font-size: 13px;
        font-weight: 650;
        color: var(--fg-muted);
        overflow-wrap: anywhere;
      }
      .candidate-list {
        flex: 1 1 auto;
        display: flex;
        flex-direction: column;
        gap: 8px;
        min-height: 0;
        margin: -2px;
        padding: 2px;
        overflow-x: hidden;
        overflow-y: auto;
      }
      .candidate {
        display: grid;
        grid-template-columns: auto minmax(0, 1fr);
        align-items: center;
        gap: 10px;
        flex: 0 0 auto;
        min-width: 0;
        padding: 8px 12px;
        background: var(--surface);
        border: 1px solid var(--border);
        border-radius: var(--radius-sm);
        cursor: pointer;
      }
      .candidate:hover {
        border-color: var(--border-strong);
      }
      .candidate:focus-within {
        outline: 2px solid var(--focus);
        outline-offset: 2px;
      }
      .candidate:has(.candidate-input:checked) {
        border-color: var(--accent);
        background: var(--accent-soft);
      }
      .candidate-input {
        width: 16px;
        height: 16px;
        margin: 0;
        accent-color: var(--accent);
        cursor: pointer;
      }
      .candidate-input:focus-visible {
        outline: none;
      }
      .candidate-input:disabled {
        cursor: default;
      }
      .candidate-content {
        display: flex;
        align-items: center;
        gap: 10px;
        min-width: 0;
      }
      .candidate-media {
        flex: 0 0 auto;
        display: grid;
        place-items: center;
        width: 80px;
        height: 45px;
        background: var(--surface-muted);
        border: 1px solid var(--border);
        border-radius: 6px;
        overflow: hidden;
      }
      .candidate-thumb {
        display: block;
        width: 100%;
        height: 100%;
        object-fit: cover;
      }
      .candidate-icon {
        display: block;
        width: 24px;
        height: 24px;
        object-fit: contain;
      }
      .candidate-placeholder {
        display: block;
        width: 100%;
        height: 100%;
        background: var(--surface-muted);
      }
      .candidate-heading {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
      }
      .candidate-inline-icon {
        flex: 0 0 auto;
        width: 16px;
        height: 16px;
        object-fit: contain;
      }
      .candidate-title {
        min-width: 0;
        font-size: 13px;
        line-height: 1.35;
        overflow-wrap: anywhere;
      }
      .empty {
        flex: 1 1 auto;
        margin: 0;
        padding: 20px 14px;
        text-align: center;
        color: var(--fg-muted);
        background: var(--surface);
        border: 1px dashed var(--border-strong);
        border-radius: var(--radius-sm);
        overflow-wrap: anywhere;
      }
      .approval-footer {
        flex: 0 0 auto;
        display: flex;
        align-items: flex-end;
        justify-content: space-between;
        gap: 12px 16px;
        flex-wrap: wrap;
      }
      .feedback {
        flex: 1 1 240px;
        display: flex;
        flex-direction: column;
        gap: 4px;
        min-width: 0;
      }
      .status {
        margin: 0;
        min-height: 18px;
        font-size: 12px;
        color: var(--fg-muted);
        overflow-wrap: anywhere;
      }
      .alert {
        margin: 0;
        padding: 8px 10px;
        font-size: 12px;
        color: var(--danger);
        background: var(--danger-soft);
        border: 1px solid var(--danger);
        border-radius: var(--radius-sm);
        overflow-wrap: anywhere;
      }
      .actions {
        display: flex;
        flex: 0 0 auto;
        align-items: center;
        justify-content: flex-end;
        gap: 8px;
        flex-wrap: wrap;
      }
      .button {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        min-height: 34px;
        padding: 6px 14px;
        font-size: 13px;
        font-weight: 550;
        color: var(--fg);
        background: var(--surface);
        border: 1px solid var(--border-strong);
        border-radius: var(--radius-sm);
        cursor: pointer;
        overflow-wrap: anywhere;
      }
      .button:hover:not(:disabled) {
        background: var(--surface-muted);
      }
      .button:focus-visible {
        outline: 2px solid var(--focus);
        outline-offset: 2px;
      }
      .button:disabled {
        opacity: 0.55;
        cursor: default;
      }
      .button-small {
        min-height: 28px;
        padding: 4px 10px;
        font-size: 12px;
      }
      .button-primary {
        color: var(--accent-fg);
        background: var(--accent);
        border-color: var(--accent);
      }
      .button-primary:hover:not(:disabled) {
        background: var(--accent);
        filter: brightness(1.06);
      }
      .button-danger {
        color: var(--danger);
        background: var(--danger-soft);
        border-color: var(--danger);
      }
      .button-danger:hover:not(:disabled) {
        background: var(--danger-soft);
        filter: brightness(1.04);
      }
      .sharing {
        display: flex;
        flex-direction: column;
        gap: 8px;
        width: 100%;
        height: 100vh;
        min-height: 240px;
        padding: 12px 14px;
        overflow: auto;
      }
      .sharing-header {
        flex: 0 0 auto;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        min-width: 0;
      }
      .sharing-header .brand-row {
        flex: 1 1 auto;
      }
      .badge {
        flex: 0 0 auto;
        padding: 2px 8px;
        font-size: 11px;
        font-weight: 650;
        color: var(--accent);
        background: var(--accent-soft);
        border: 1px solid var(--border);
        border-radius: 999px;
        overflow-wrap: anywhere;
      }
      .sharing-heading {
        flex: 0 0 auto;
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        gap: 4px 8px;
        margin: 0;
        font-size: 16px;
        line-height: 1.25;
        overflow-wrap: anywhere;
      }
      .sharing-heading:focus-visible {
        outline: 2px solid var(--focus);
        outline-offset: 2px;
        border-radius: 4px;
      }
      .sharing-target {
        min-width: 0;
        font-size: 13px;
        font-weight: 500;
        color: var(--fg-muted);
        overflow-wrap: anywhere;
      }
      .sharing-description {
        flex: 0 0 auto;
        margin: 0;
        font-size: 12px;
        line-height: 1.35;
        color: var(--fg-muted);
        overflow-wrap: anywhere;
      }
      .preview-wrap {
        flex: 1 1 auto;
        display: grid;
        place-items: center;
        min-height: 64px;
        background: var(--video-bg);
        border: 1px solid var(--border);
        border-radius: var(--radius-sm);
        overflow: hidden;
      }
      .preview-video {
        display: block;
        width: 100%;
        height: 100%;
        object-fit: contain;
        background: var(--video-bg);
      }
      .sharing-status {
        flex: 0 0 auto;
        min-height: 16px;
      }
      .sharing-alert {
        flex: 0 0 auto;
      }
      .sharing-footer {
        flex: 0 0 auto;
        display: flex;
        justify-content: flex-end;
      }
      .size-probe {
        position: fixed;
        top: -10px;
        left: -10px;
        width: 1px;
        height: 1px;
        opacity: 0;
        pointer-events: none;
      }
    </style>
  </head>
  <body>
    <div id="app" class="app" data-view="loading">
      <section id="approval-view" class="approval" aria-labelledby="request-heading" hidden>
        <header class="approval-header">
          <div class="brand-row">
            <span id="brand-mark" class="brand"></span>
            <span id="request-eyebrow" class="eyebrow"></span>
          </div>
          <h1 id="request-heading" class="heading"></h1>
          <p id="request-description" class="description"></p>
        </header>
        <dl class="request-card">
          <div class="request-row">
            <dt id="project-label" class="request-label"></dt>
            <dd id="project-value" class="request-value"></dd>
          </div>
          <div id="thread-row" class="request-row" hidden>
            <dt id="thread-label" class="request-label"></dt>
            <dd id="thread-value" class="request-value"></dd>
          </div>
          <div class="request-row">
            <dt id="requester-label" class="request-label"></dt>
            <dd id="requester-value" class="request-value"></dd>
          </div>
        </dl>
        <section class="windows-section" aria-labelledby="windows-heading">
          <div class="section-header">
            <h2 id="windows-heading" class="section-heading"></h2>
            <button id="refresh-button" type="button" class="button button-small" disabled></button>
          </div>
          <div
            id="candidate-list"
            class="candidate-list"
            role="radiogroup"
            aria-labelledby="windows-heading"
          ></div>
          <p id="no-windows" class="empty" hidden></p>
        </section>
        <footer class="approval-footer">
          <div class="feedback">
            <p id="approval-status" class="status" role="status" aria-live="polite"></p>
            <p id="approval-alert" class="alert" role="alert" hidden></p>
          </div>
          <div class="actions">
            <button id="deny-button" type="button" class="button" disabled></button>
            <button
              id="allow-button"
              type="button"
              class="button button-primary"
              disabled
            ></button>
          </div>
        </footer>
      </section>
      <section id="sharing-view" class="sharing" aria-labelledby="sharing-heading" hidden>
        <header class="sharing-header">
          <div class="brand-row">
            <span id="sharing-brand" class="brand"></span>
            <span id="readonly-badge" class="badge"></span>
          </div>
          <button
            id="stop-button"
            type="button"
            class="button button-small button-danger"
            disabled
          ></button>
        </header>
        <h1 id="sharing-heading" class="sharing-heading" tabindex="-1">
          <span id="sharing-heading-text"></span>
          <span id="sharing-target" class="sharing-target" hidden></span>
        </h1>
        <p id="sharing-description" class="sharing-description"></p>
        <div class="preview-wrap">
          <video id="preview-video" class="preview-video" muted autoplay playsinline></video>
        </div>
        <p
          id="sharing-status"
          class="status sharing-status"
          role="status"
          aria-live="polite"
        ></p>
        <p id="sharing-alert" class="alert sharing-alert" role="alert" hidden></p>
        <footer class="sharing-footer">
          <button id="forget-button" type="button" class="button button-small" disabled></button>
        </footer>
      </section>
      <video
        id="size-probe"
        class="size-probe"
        muted
        playsinline
        aria-hidden="true"
        tabindex="-1"
      ></video>
    </div>
    <script>${pageScript}</script>
  </body>
</html>`;
}
