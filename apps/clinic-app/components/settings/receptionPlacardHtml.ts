// token-guard:ignore-file
import { getActiveThemeState, theme } from '../../constants/theme';
import { DEFAULT_CLINIC_BRAND_COLOR, HEX_COLOR, deriveBrandPalette } from '../../constants/color';
import { palette } from '../../constants/tokens';
import type { PrintLetterhead } from '../../utils/receiptHtml';
import { generateQrMatrix, buildQrSvgString } from './qrGenerator';

export interface ReceptionPlacardData {
  facilityName: string;
  qrUrl: string;
  joinCode?: string | null;
  requiresPasscode?: boolean;
  expiresAtFormatted?: string;
  letterhead?: PrintLetterhead;
  /** Optional explicit `#RRGGBB` brand accent override for printed placard accents. */
  brandColorHex?: string | null;
}

export interface ReceptionPlacardPrintPalette {
  surface: string;
  surfaceSubtle: string;
  border: string;
  borderDark: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  primary: string;
  primaryDark: string;
  primaryLight: string;
  primaryBorder: string;
  qrForeground: string;
  qrBackground: string;
}

/**
 * Extracts a clean 6-digit `#RRGGBB` hex string from raw hex or CSS `var(--..., #FALLBACK)` values.
 */
function extractHexCandidate(value?: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const cssVarMatch = trimmed.match(/^var\(\s*--[^,]+,\s*([^)]+)\)$/i);
  const candidate = (cssVarMatch ? cssVarMatch[1] : trimmed).trim();
  if (HEX_COLOR.test(candidate)) {
    return candidate.toUpperCase();
  }
  const shortHex = candidate.match(/^#([0-9a-fA-F]{3})$/);
  if (shortHex) {
    const [r, g, b] = shortHex[1].split('');
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  const anyHex = candidate.match(/#([0-9a-fA-F]{6})\b/);
  if (anyHex) {
    return `#${anyHex[1]}`.toUpperCase();
  }
  return null;
}

/**
 * Resolves a dedicated Light Print Palette with explicit resolved `#RRGGBB` hex values
 * regardless of whether the workstation is currently in Web CSS-var mode or Native Dark Mode.
 * Guarantees crisp dark-ink-on-white posters and high-contrast dark-on-white scannable QR codes.
 */
export function resolveReceptionPlacardPrintPalette(
  brandColorHex?: string | null
): ReceptionPlacardPrintPalette {
  const activeBrand = getActiveThemeState().brandColorHex;
  const resolvedBrandHex =
    extractHexCandidate(brandColorHex) ??
    extractHexCandidate(activeBrand) ??
    DEFAULT_CLINIC_BRAND_COLOR;
  const brand = deriveBrandPalette(resolvedBrandHex, 'light');

  return {
    surface: palette.slate[0],
    surfaceSubtle: palette.slate[100],
    border: palette.slate[200],
    borderDark: palette.slate[300],
    text: palette.slate[900],
    textSecondary: palette.slate[600],
    textMuted: palette.slate[500],
    primary: brand.primary,
    primaryDark: brand.primaryDark,
    primaryLight: brand.primaryLight,
    primaryBorder: brand.primaryBorder,
    qrForeground: palette.slate[900],
    qrBackground: palette.slate[0],
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildReceptionPlacardHtml(data: ReceptionPlacardData): string {
  const printColors = resolveReceptionPlacardPrintPalette(data.brandColorHex);
  const qrMatrix = generateQrMatrix(data.qrUrl);
  const qrSvg = buildQrSvgString(qrMatrix, printColors.qrForeground, printColors.qrBackground);
  const facilityName = data.letterhead?.header || data.facilityName || 'Clinic EZ Healthcare';
  const subHeader = data.letterhead?.subHeader || 'Patient Self-Registration & Enlistment Station';
  const address = data.letterhead?.address;
  const contact = data.letterhead?.contact;
  const expiresAtFormatted = data.expiresAtFormatted?.trim();

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Reception Placard — ${escapeHtml(facilityName)}</title>
  <style>
    @page {
      size: portrait;
      margin: 12mm;
    }
    :root {
      color-scheme: light;
    }
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      color: ${printColors.text};
      background: ${printColors.surface};
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      padding: 24px;
    }
    .placard-container {
      width: 100%;
      max-width: 650px;
      background: ${printColors.surface};
      border: 3px solid ${printColors.primary};
      border-radius: ${theme.radii.xl}px;
      padding: 36px 32px;
      text-align: center;
      box-shadow: 0 4px 16px ${printColors.borderDark};
    }
    .facility-header {
      border-bottom: 2px solid ${printColors.primaryLight};
      padding-bottom: 18px;
      margin-bottom: 24px;
    }
    .facility-name {
      font-size: 28px;
      font-weight: 800;
      color: ${printColors.primaryDark};
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
    .facility-sub {
      font-size: 14px;
      color: ${printColors.textSecondary};
      margin-top: 4px;
    }
    .headline {
      font-size: 22px;
      font-weight: 700;
      color: ${printColors.text};
      margin-bottom: 8px;
    }
    .subhead {
      font-size: 14px;
      color: ${printColors.textSecondary};
      margin-bottom: 24px;
    }
    .qr-card {
      display: inline-block;
      width: 260px;
      height: 260px;
      padding: 14px;
      background: ${printColors.qrBackground};
      border: 2px solid ${printColors.border};
      border-radius: ${theme.radii.lg}px;
      margin-bottom: 20px;
    }
    .passcode-pill {
      background: ${printColors.primaryLight};
      border: 1px solid ${printColors.primaryBorder};
      border-radius: ${theme.radii.md}px;
      padding: 10px 20px;
      display: inline-block;
      margin-bottom: 12px;
    }
    .passcode-label {
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 1px;
      color: ${printColors.primaryDark};
      font-weight: 600;
    }
    .passcode-val {
      font-size: 24px;
      font-weight: 800;
      letter-spacing: 3px;
      color: ${printColors.primaryDark};
      font-family: 'Courier New', Courier, monospace;
    }
    .passcode-validity {
      font-size: 12px;
      color: ${printColors.textSecondary};
      margin-bottom: 20px;
    }
    .steps-container {
      background: ${printColors.surfaceSubtle};
      border-radius: ${theme.radii.md}px;
      padding: 16px 20px;
      text-align: left;
      margin-top: 8px;
      margin-bottom: 24px;
    }
    .steps-title {
      font-size: 13px;
      font-weight: 700;
      text-transform: uppercase;
      color: ${printColors.textSecondary};
      margin-bottom: 10px;
    }
    .step-item {
      font-size: 13px;
      line-height: 1.5;
      margin-bottom: 6px;
      color: ${printColors.text};
    }
    .step-num {
      font-weight: 700;
      color: ${printColors.primary};
      margin-right: 4px;
    }
    .url-text {
      font-size: 11px;
      color: ${printColors.textMuted};
      font-family: monospace;
      word-break: break-all;
      margin-bottom: 16px;
    }
    .footer-note {
      font-size: 12px;
      color: ${printColors.textSecondary};
      border-top: 1px dashed ${printColors.borderDark};
      padding-top: 14px;
    }
  </style>
</head>
<body>
  <div class="placard-container">
    <div class="facility-header">
      <div class="facility-name">${escapeHtml(facilityName)}</div>
      <div class="facility-sub">${escapeHtml(subHeader)}</div>
      ${address ? `<div class="facility-sub">${escapeHtml(address)}</div>` : ''}
    </div>

    <div class="headline">WALK-IN PATIENT SELF-ENLISTMENT</div>
    <div class="subhead">Point your smartphone camera at the QR code below to register your visit</div>

    <div class="qr-card">
      ${qrSvg}
    </div>

    ${data.joinCode ? `
      <div>
        <div class="passcode-pill">
          <div class="passcode-label">Access Passcode</div>
          <div class="passcode-val">${escapeHtml(data.joinCode)}</div>
        </div>
        ${expiresAtFormatted ? `<div class="passcode-validity">Passcode validity: ${escapeHtml(expiresAtFormatted)}</div>` : ''}
      </div>
    ` : data.requiresPasscode ? `
      <div>
        <div class="passcode-pill">
          <div class="passcode-label">Passcode Required</div>
          <div class="passcode-val" style="font-size: 16px; letter-spacing: 0;">Ask clinic reception for today's Join Code</div>
        </div>
      </div>
    ` : ''}

    <div class="steps-container">
      <div class="steps-title">Instructions for Patients</div>
      <div class="step-item"><span class="step-num">1.</span> Scan QR code with your mobile camera or barcode scanner.</div>
      <div class="step-item"><span class="step-num">2.</span> ${data.requiresPasscode ? "Enter today's clinic Join Code if prompted, then fill in your patient details." : 'Fill in your patient demographics, PhilHealth PIN, and visit reason.'}</div>
      <div class="step-item"><span class="step-num">3.</span> Receive your Queue Ticket pass and proceed to the triage nurse.</div>
    </div>

    <div class="url-text">${escapeHtml(data.qrUrl)}</div>

    <div class="footer-note">
      Need assistance? Please approach the clinic reception desk.
      ${contact ? ` &bull; Contact: ${escapeHtml(contact)}` : ''}
    </div>
  </div>
</body>
</html>`;
}
