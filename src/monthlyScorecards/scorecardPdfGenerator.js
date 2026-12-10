import React from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import MonthlySchoolScorecard from "./MonthlySchoolScorecard";

export function sanitizeFilename(name) {
  return String(name || "School")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .replace(/_+/g, "_");
}

export function isExcludedSchool(school) {
  const name = String(school?.school_name || "").toLowerCase();
  return (
    name.includes("test") ||
    name.includes("demo") ||
    name.includes("sample") ||
    school?.is_test === true
  );
}

const SHEET_WIDTH = 1180;
const PAGE_WIDTH = 792;
const PAGE_HEIGHT = 612;
const MARGIN = 24;
const GUTTER = 12;
const SCALE = 2;
const BACKGROUND = "#f2f6f5";
const PRINT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const PRINT_HEIGHT = PAGE_HEIGHT - MARGIN * 2;
const PAGE_SCALE = PRINT_WIDTH / (SHEET_WIDTH + GUTTER * 2);

export function scorecardPageRanges(sections) {
  // Keep the header and meal chart together, then group the operating
  // metrics and management detail without cutting through any section.
  const groups = [sections.slice(0, 2), sections.slice(2, 5), sections.slice(5)];
  return groups.flatMap((group) => {
    const pages = [];
    for (const section of group) {
      const last = pages[pages.length - 1];
      if (last && (section.bottom - last.top + GUTTER * 2) * PAGE_SCALE <= PRINT_HEIGHT) {
        last.bottom = section.bottom;
      } else {
        pages.push({ ...section });
      }
    }
    return pages;
  });
}

async function appendSchoolScorecardPages(pdfDoc, card, capture) {
  const host = document.createElement("div");
  host.className = "scorecard-export-host";
  host.style.width = `${SHEET_WIDTH + GUTTER * 2}px`;
  host.setAttribute("aria-hidden", "true");
  document.body.appendChild(host);
  const root = createRoot(host);

  try {
    flushSync(() => root.render(
      <MonthlySchoolScorecard card={card} showToolbar={false} forExport />
    ));
    await document.fonts?.ready;

    let sections;
    const snapshot = await capture(host, {
      backgroundColor: BACKGROUND,
      scale: SCALE,
      logging: false,
      windowWidth: 1280,
      onclone: (_, clone) => {
        clone.style.left = "0";
        clone.style.top = "0";
        const origin = clone.getBoundingClientRect().top;
        sections = Array.from(clone.firstElementChild.children, (element) => {
          const { top, bottom } = element.getBoundingClientRect();
          return { top: Math.floor(top - origin), bottom: Math.ceil(bottom - origin) };
        });
      },
    });

    // Reuse one crop canvas per school. JPEG keeps combined downloads small.
    const crop = document.createElement("canvas");
    crop.width = snapshot.width;
    const context = crop.getContext("2d");
    try {
      for (const { top, bottom } of scorecardPageRanges(sections)) {
        const height = bottom - top + GUTTER * 2;
        crop.height = height * SCALE;
        context.fillStyle = BACKGROUND;
        context.fillRect(0, 0, crop.width, crop.height);
        context.drawImage(snapshot, 0, -(top - GUTTER) * SCALE);
        const bitmap = await pdfDoc.embedJpg(crop.toDataURL("image/jpeg", 0.94));
        const page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
        const ratio = Math.min(PRINT_WIDTH / bitmap.width, PRINT_HEIGHT / bitmap.height);
        const size = bitmap.scale(ratio);
        page.drawImage(bitmap, {
          x: (PAGE_WIDTH - size.width) / 2,
          y: PAGE_HEIGHT - MARGIN - size.height,
          ...size,
        });
      }
    } finally {
      snapshot.width = crop.width = 0;
      snapshot.height = crop.height = 0;
    }
  } finally {
    root.unmount();
    host.remove();
  }
}

async function createScorecardPdf() {
  const [{ PDFDocument }, { default: capture }] = await Promise.all([
    import("pdf-lib"),
    import("html2canvas"),
  ]);
  return { pdfDoc: await PDFDocument.create(), capture };
}

export function triggerPdfDownload(pdfBytes, filename) {
  const blob = new Blob([pdfBytes], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function exportSingleSchoolPdf(card, dateRange) {
  const { pdfDoc, capture } = await createScorecardPdf();
  await appendSchoolScorecardPages(pdfDoc, card, capture);
  const pdfBytes = await pdfDoc.save();

  const safeSchool = sanitizeFilename(card.school.school_name);
  const filename = `${safeSchool}_SPARK_Scorecard_${dateRange.startDate}_to_${dateRange.endDate}.pdf`;
  triggerPdfDownload(pdfBytes, filename);
}

export async function exportAllSchoolsPdf(cards, dateRange, onProgress) {
  const { pdfDoc, capture } = await createScorecardPdf();

  const eligibleCards = cards.filter(
    (card) =>
      !isExcludedSchool(card.school) &&
      (card.current?.hasMeals || card.current?.hasProduction || card.current?.hasCost)
  );

  if (eligibleCards.length === 0) {
    throw new Error(
      "No eligible schools with scorecard data found for this date range."
    );
  }

  for (let i = 0; i < eligibleCards.length; i++) {
    const card = eligibleCards[i];
    if (onProgress) {
      onProgress(i + 1, eligibleCards.length, card.school.school_name);
    }
    await appendSchoolScorecardPages(pdfDoc, card, capture);
  }

  const pdfBytes = await pdfDoc.save();
  const filename = `SPARK_Scorecards_${dateRange.startDate}_to_${dateRange.endDate}.pdf`;
  triggerPdfDownload(pdfBytes, filename);

  return {
    exportedCount: eligibleCards.length,
    skippedCount: cards.length - eligibleCards.length,
  };
}
