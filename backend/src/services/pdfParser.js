const {
    parsePoDate,
    parseMoneyToPaise,
    paiseToRupees,
    validatePo,
} = require('./validator');

const PO_ANCHOR_KEYWORDS = [
    'purchase order',
    'po',
    'date',
    'vendor',
    'supplier',
    'total',
    'qty',
    'quantity',
    'price',
    'rate',
    'amount',
    'sku',
    'description',
];

let pdfjsLibPromise = null;

async function getPdfJs() {
    if (!pdfjsLibPromise) {
        pdfjsLibPromise = import('pdfjs-dist/legacy/build/pdf.mjs');
    }
    return pdfjsLibPromise;
}

/**
 * Extracts text items from a digital PDF buffer and groups them into lines
 * by y-coordinate (|y1 - y2| <= 3), preserving stream order.
 */
async function extractTextLines(pdfBuffer) {
    if (!Buffer.isBuffer(pdfBuffer) || pdfBuffer.length === 0) {
        return { pageCount: 0, lines: [], fullText: '' };
    }

    const pdfjs = await getPdfJs();
    const loadingTask = pdfjs.getDocument({
        data: new Uint8Array(pdfBuffer),
        verbosity: 0,
        useSystemFonts: false,
        disableFontFace: true,
    });

    const pdfDoc = await loadingTask.promise;
    try {
        const allLines = [];

        for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum += 1) {
            const page = await pdfDoc.getPage(pageNum);
            const textContent = await page.getTextContent();
            const pageLines = [];

            for (const item of textContent.items) {
                if (!item || typeof item.str !== 'string') continue;
                const str = item.str.replace(/\s+/g, ' ').trim();
                if (!str) continue;

                const x = Array.isArray(item.transform) ? item.transform[4] : 0;
                const y = Array.isArray(item.transform) ? item.transform[5] : 0;

                const lastLine = pageLines[pageLines.length - 1];
                if (lastLine && Math.abs(lastLine.y - y) <= 3) {
                    lastLine.items.push({ str, x, y });
                } else {
                    pageLines.push({ page: pageNum, y, items: [{ str, x, y }] });
                }
            }

            for (const line of pageLines) {
                line.items.sort((a, b) => a.x - b.x);
                line.text = line.items.map((it) => it.str).join(' ');
                allLines.push(line);
            }
        }

        const fullText = allLines.map((l) => l.text).join('\n');
        return { pageCount: pdfDoc.numPages, lines: allLines, fullText };
    } finally {
        await pdfDoc.destroy();
    }
}

/**
 * Checks whether extracted text is readable PO content vs. scanned/empty/garbled text.
 */
function checkReadability(fullText = '') {
    const nonWs = fullText.replace(/\s+/g, '');
    const length = nonWs.length;

    if (length < 40) {
        return {
            readable: false,
            reason: 'insufficient_text',
            metrics: { length, printableRatio: 0, wordCount: 0, anchorHits: 0 },
        };
    }

    let printableCount = 0;
    for (const ch of nonWs) {
        const code = ch.codePointAt(0);
        // Printable ASCII (0x21..0x7E) or Indian Rupee symbol ₹ (0x20B9)
        if ((code >= 0x21 && code <= 0x7e) || code === 0x20b9) {
            printableCount += 1;
        }
    }
    const printableRatio = printableCount / length;

    const words = fullText.match(/[A-Za-z0-9]{2,}/g) || [];
    const wordCount = words.length;

    const lower = fullText.toLowerCase();
    const anchorHits = PO_ANCHOR_KEYWORDS.filter((kw) => lower.includes(kw)).length;

    const readable =
        length >= 40 &&
        printableRatio >= 0.9 &&
        wordCount >= 15 &&
        anchorHits >= 3;

    return {
        readable,
        reason: readable ? null : 'garbled_or_non_po_text',
        metrics: {
            length,
            printableRatio: Number(printableRatio.toFixed(3)),
            wordCount,
            anchorHits,
        },
    };
}

/**
 * Level 1: Extracts PO header fields (po_number, po_date, vendor_name, document_total)
 * from grouped text lines.
 */
function parsePoHeader(lines = []) {
    let poNumber = null;
    let poDate = null;
    let vendorName = null;
    let documentTotal = null;

    for (let i = 0; i < lines.length; i += 1) {
        const lineText = lines[i].text;

        // 1. PO Number: "PO Number : PO-2026-001", "P.O. # : PO-2026-003", "Order No. : ..."
        if (!poNumber) {
            const poMatch = lineText.match(
                /(?:purchase\s*order\s*no\.?|p\.?\s*o\.?\s*(?:number|no\.?|#)|order\s*no\.?)\s*[:\-]?\s*([A-Za-z0-9][A-Za-z0-9\-/]*)/i
            );
            if (poMatch) {
                poNumber = poMatch[1].trim();
            }
        }

        // 2. PO Date: "PO Date : 15-11-2026", "Order Date : 22/11/2026", "Date : 15 Nov 2026"
        if (!poDate) {
            const dateMatch = lineText.match(
                /(?:p\.?\s*o\.?\s*date|order\s*date|date)\s*[:\-]?\s*(\d{1,2}[-/.]\d{1,2}[-/.]\d{4}|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\s+[A-Za-z]{3,9},?\s+\d{4})/i
            );
            if (dateMatch) {
                poDate = parsePoDate(dateMatch[1]);
            }
        }

        // 3. Vendor Name: "Vendor : ABC Industries", "Supplier : ..."
        if (!vendorName) {
            const vendorMatch = lineText.match(
                /(?:vendor(?:\s*name)?|supplier(?:\s*name)?)\s*[:\-]\s*(.+?)(?:\s+(?:delivery|payment|date|po\s*date)\s*[:\-]|$)/i
            );
            if (vendorMatch && vendorMatch[1].trim()) {
                vendorName = vendorMatch[1].trim();
            } else if (/^(?:vendor(?:\s*name)?|supplier(?:\s*name)?)\s*[:\-]?$/i.test(lineText.trim()) && lines[i + 1]) {
                vendorName = lines[i + 1].text.trim() || null;
            }
        }

        // 4. Document Total: "PO TOTAL : ₹2,54,200.00", "Grand Total : Rs. 1,91,400.00", "PO TOTAL : INR 1,42,500.00"
        const totalMatch = lineText.match(
            /(?:po\s*total|grand\s*total|total\s*amount)\s*[:\-]?\s*((?:₹|rs\.?|inr)?\s*[\d,]+(?:\.\d{1,2})?)/i
        );
        if (totalMatch) {
            const paise = parseMoneyToPaise(totalMatch[1]);
            if (paise !== null) {
                documentTotal = paiseToRupees(paise);
            }
        }
    }

    return {
        po_number: poNumber,
        po_date: poDate,
        vendor_name: vendorName,
        document_total: documentTotal,
    };
}

function findTableHeader(lines) {
    for (let i = 0; i < lines.length; i += 1) {
        const lower = lines[i].text.toLowerCase();
        const hasQty = /\b(qty|quantity)\b/.test(lower);
        const hasDescOrSku = /\b(description|item\s*description|sku|item\s*code)\b/.test(lower);
        const hasAmountOrPrice = /\b(amount|total|price|rate)\b/.test(lower);
        if (hasQty && hasDescOrSku && hasAmountOrPrice) {
            return { index: i, items: lines[i].items };
        }
    }
    return null;
}

function getColumnAnchors(headerItems) {
    const anchors = {};
    for (const item of headerItems) {
        const t = item.str.toLowerCase();
        if (anchors.sku === undefined && /\b(sku|item\s*code)\b/.test(t)) {
            anchors.sku = item.x;
        } else if (anchors.description === undefined && /\b(description|item\s*description)\b/.test(t)) {
            anchors.description = item.x;
        } else if (anchors.qty === undefined && /\b(qty|quantity)\b/.test(t)) {
            anchors.qty = item.x;
        } else if (anchors.unit_price === undefined && /\b(unit\s*price|rate|price)\b/.test(t)) {
            anchors.unit_price = item.x;
        } else if (anchors.line_total === undefined && /\b(amount|line\s*total|total)\b/.test(t)) {
            anchors.line_total = item.x;
        }
    }
    return anchors;
}

function parseNumericOrRaw(rawStr) {
    if (!rawStr) return null;
    const cleaned = rawStr.replace(/,/g, '').trim();
    if (/^-?\d+(?:\.\d+)?$/.test(cleaned)) {
        return Number(cleaned);
    }
    return rawStr.trim();
}

function parseMoneyOrRaw(rawStr) {
    if (!rawStr) return null;
    const paise = parseMoneyToPaise(rawStr);
    return paise !== null ? paiseToRupees(paise) : rawStr.trim();
}

/**
 * Level 2: Extracts line items using table header x-coordinates,
 * supporting rows with or without SKUs, merging wrapped description lines,
 * and preserving rows with invalid numbers so validatePo flags them.
 */
function parseLineItems(lines = []) {
    const header = findTableHeader(lines);
    if (!header) return [];

    const anchors = getColumnAnchors(header.items);
    if (anchors.qty === undefined || anchors.line_total === undefined) {
        return [];
    }

    const descBoundary =
        anchors.sku !== undefined && anchors.description !== undefined
            ? (anchors.sku + anchors.description) / 2
            : anchors.description ?? 0;

    const qtyBoundary =
        anchors.description !== undefined
            ? (anchors.description + anchors.qty) / 2 + 40
            : anchors.qty - 20;

    const unitPriceBoundary =
        anchors.unit_price !== undefined
            ? (anchors.qty + anchors.unit_price) / 2
            : anchors.qty + 40;

    const amountBoundary = (anchors.unit_price ?? anchors.qty + 60) + (anchors.line_total - (anchors.unit_price ?? anchors.qty + 60)) / 2;

    const items = [];

    for (let i = header.index + 1; i < lines.length; i += 1) {
        const line = lines[i];
        const text = line.text.trim();
        if (!text) continue;

        if (/^(?:po\s*total|grand\s*total|sub\s*total|total\s*amount|terms\s*:|notes\s*:|authori[sz]ed\s*signatory)/i.test(text)) {
            break;
        }

        const skuParts = [];
        const descParts = [];
        const qtyParts = [];
        const unitPriceParts = [];
        const lineTotalParts = [];

        for (const token of line.items) {
            if (token.x >= amountBoundary) {
                lineTotalParts.push(token.str);
            } else if (token.x >= unitPriceBoundary) {
                unitPriceParts.push(token.str);
            } else if (token.x >= qtyBoundary) {
                qtyParts.push(token.str);
            } else if (anchors.sku !== undefined && token.x < descBoundary) {
                skuParts.push(token.str);
            } else {
                descParts.push(token.str);
            }
        }

        const hasNumericCols =
            qtyParts.length > 0 || unitPriceParts.length > 0 || lineTotalParts.length > 0;

        if (!hasNumericCols) {
            // Wrapped continuation line (e.g. MC-027 second line in sample_1)
            const continuation = [...skuParts, ...descParts].join(' ').trim();
            if (continuation && items.length > 0) {
                const prev = items[items.length - 1];
                prev.description = prev.description
                    ? `${prev.description} ${continuation}`
                    : continuation;
            }
            continue;
        }

        const sku = skuParts.join(' ').trim() || null;
        const description = descParts.join(' ').trim() || null;

        items.push({
            sku,
            description,
            quantity: parseNumericOrRaw(qtyParts.join(' ')),
            unit_price: parseMoneyOrRaw(unitPriceParts.join(' ')),
            line_total: parseMoneyOrRaw(lineTotalParts.join(' ')),
        });
    }

    return items;
}

/**
 * Runs text extraction + readability gate + Level 1 header + Level 2 line items + validatePo.
 * Unreadable/garbled PDFs return extraction_method: 'manual_unreadable' with null data.
 */
async function parsePdfBuffer(pdfBuffer) {
    const { pageCount, lines, fullText } = await extractTextLines(pdfBuffer);
    const readability = checkReadability(fullText);

    if (!readability.readable) {
        return {
            readable: false,
            extraction_method: 'manual_unreadable',
            message: "This PDF can't be read automatically. Please enter the PO details manually.",
            data: null,
            pageCount,
            lines: [],
            metrics: readability.metrics,
        };
    }


    const header = parsePoHeader(lines);
    const lineItems = parseLineItems(lines);
    const validation = validatePo({
        ...header,
        line_items: lineItems,
    });

    return {
        readable: true,
        extraction_method: 'text_layer',
        message: null,
        data: {
            ...header,
            line_items: lineItems,
            calculated_total: validation.normalized.calculated_total,
            totals_match: validation.normalized.totals_match,
            extraction_method: 'text_layer',
        },
        validation: {
            valid: validation.valid,
            errors: validation.errors,
            warnings: validation.warnings,
        },
        pageCount,
        lines,
        fullText,
        metrics: readability.metrics,
    };
}

module.exports = {
    extractTextLines,
    checkReadability,
    parsePoHeader,
    parseLineItems,
    parsePdfBuffer,
};
