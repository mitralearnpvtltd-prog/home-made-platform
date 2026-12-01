/**
 * Build / share / download a mobile order invoice PDF from the invoice card DOM.
 * Action buttons are never included — pass only the invoice article element.
 */

import html2canvas from "html2canvas";
import { jsPDF } from "jspdf";

export async function buildInvoicePdfBlob(invoiceEl: HTMLElement): Promise<Blob> {
  const canvas = await html2canvas(invoiceEl, {
    scale: Math.min(2, window.devicePixelRatio || 2),
    useCORS: true,
    allowTaint: true,
    backgroundColor: "#ffffff",
    logging: false,
  });

  const imgData = canvas.toDataURL("image/jpeg", 0.95);
  const pdf = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 10;
  const usableWidth = pageWidth - margin * 2;
  const usableHeight = pageHeight - margin * 2;
  const imgWidth = usableWidth;
  const imgHeight = (canvas.height * imgWidth) / canvas.width;

  let heightLeft = imgHeight;
  let position = margin;

  pdf.addImage(imgData, "JPEG", margin, position, imgWidth, imgHeight);
  heightLeft -= usableHeight;

  while (heightLeft > 2) {
    position = margin - (imgHeight - heightLeft);
    pdf.addPage();
    pdf.addImage(imgData, "JPEG", margin, position, imgWidth, imgHeight);
    heightLeft -= usableHeight;
  }

  return pdf.output("blob");
}

export function invoicePdfFilename(orderNumber: string): string {
  const safe = (orderNumber || "invoice").replace(/[^\w.-]+/g, "-");
  return `aahaa-invoice-${safe}.pdf`;
}

export async function downloadInvoicePdf(
  invoiceEl: HTMLElement,
  orderNumber: string,
): Promise<void> {
  const blob = await buildInvoicePdfBlob(invoiceEl);
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = invoicePdfFilename(orderNumber);
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function shareInvoicePdf(
  invoiceEl: HTMLElement,
  orderNumber: string,
): Promise<"shared" | "downloaded" | "unsupported"> {
  const blob = await buildInvoicePdfBlob(invoiceEl);
  const filename = invoicePdfFilename(orderNumber);
  const file = new File([blob], filename, { type: "application/pdf" });

  if (navigator.share && navigator.canShare?.({ files: [file] })) {
    await navigator.share({
      files: [file],
      title: "Aahaa Order Invoice",
      text: `Your Aahaa order invoice (#${orderNumber}).`,
    });
    return "shared";
  }

  // Fallback: download the PDF when file sharing isn't available.
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  return typeof navigator.share === "function" ? "downloaded" : "unsupported";
}
