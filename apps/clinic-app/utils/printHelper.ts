import { notify } from './feedback';
import { openDocument } from '../services/documentOpener';
import {
  buildReceiptHtml,
  buildThermalReceiptHtml,
  buildThermalQueueTicketHtml,
  buildProfessionalReceiptHtml,
  buildInvoicePdfHtml,
} from './receiptHtml';
import {
  buildVitalsFlowsheetPdfHtml,
  type VitalsFlowsheetPdfData,
  type VitalsFlowsheetPdfMode,
} from './vitalsFlowsheetHtml';
import type {
  PrintLetterhead,
  ReceiptData,
  InvoicePdfData,
  ReceiptItem,
  ThermalQueueTicketData,
} from './receiptHtml';

export type {
  PrintLetterhead,
  ReceiptData,
  InvoicePdfData,
  ReceiptItem,
  ThermalQueueTicketData,
} from './receiptHtml';
export type {
  VitalsFlowsheetPdfData,
  VitalsFlowsheetPdfMode,
} from './vitalsFlowsheetHtml';

export async function openPrintableUrl(url: string): Promise<boolean> {
  // Clinic API documents need the session token, so they are downloaded with it and handed to the share sheet.
  return openDocument(url);
}

function handlePrintError(error: unknown) {
  const message = error instanceof Error ? error.message : '';
  if (/cancel|dismiss/i.test(message)) return;
  notify.error('Could not print', {
    description: message || 'The print service is not available on this device.',
  });
}

async function printHtmlAsync(html: string): Promise<void> {
  try {
    const Print = await import('expo-print');
    await Print.printAsync({ html });
  } catch (error) {
    handlePrintError(error);
  }
}

/** Opens the system print sheet (AirPrint / Android print service) with legacy receipt text. */
export function printReceiptDialog(title: string, details: string, letterhead?: PrintLetterhead) {
  printHtmlAsync(buildReceiptHtml(title, details, letterhead));
}

/** Prints a POS 58mm/80mm thermal paper receipt via AirPrint / Bluetooth / print service. */
export function printThermalReceipt(data: ReceiptData, letterhead?: PrintLetterhead) {
  printHtmlAsync(buildThermalReceiptHtml(data, letterhead));
}

/** Prints a POS 58mm/80mm thermal paper queue ticket via AirPrint / Bluetooth / print service. */
export function printThermalQueueTicket(data: ThermalQueueTicketData, letterhead?: PrintLetterhead) {
  printHtmlAsync(buildThermalQueueTicketHtml(data, letterhead));
}

/** Prints a formal A4/Letter official receipt PDF with BIR VAT breakdown and signature line. */
export function printProfessionalReceipt(data: ReceiptData, letterhead?: PrintLetterhead) {
  printHtmlAsync(buildProfessionalReceiptHtml(data, letterhead));
}

/** Prints or exports a Statement of Account / Approved Billing Invoice as a print-ready PDF. */
export function printInvoicePdf(invoice: InvoicePdfData, letterhead?: PrintLetterhead) {
  printHtmlAsync(buildInvoicePdfHtml(invoice, letterhead));
}

/** Prints or exports a patient's Clinical Vitals Flowsheet or Comprehensive Vitals & PE Summary PDF. */
export async function printVitalsFlowsheetPdf(
  data: VitalsFlowsheetPdfData,
  letterhead?: PrintLetterhead
): Promise<void> {
  await printHtmlAsync(buildVitalsFlowsheetPdfHtml(data, letterhead));
}
