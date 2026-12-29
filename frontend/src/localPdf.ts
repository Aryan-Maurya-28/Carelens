/**
 * Pure client-side PDF text extractor, sample PDF generator,
 * and full CareLens AI medical report parser (no backend required).
 * Ported faithfully from backend/app/pdf_parser.py & sample_pdfs.py.
 */

import bundle from './data/standaloneBundle.json';
import type {
  ClinicalFinding,
  DiseaseId,
  ExtractedBiomarker,
  ExtractedPatientDetails,
  FeatureDefinition,
  PdfCategoryInfo,
  PdfDiagnosisSummary,
  PdfPredictionResult,
} from './types';

export const MAX_PDF_BYTES = 10 * 1024 * 1024; // 10 MB

export const REPORT_CATEGORIES = bundle.REPORT_CATEGORIES as PdfCategoryInfo[];
export const CATEGORY_MAP: Record<string, PdfCategoryInfo> = Object.fromEntries(
  REPORT_CATEGORIES.map((c) => [c.id, c])
);

const SAMPLE_REPORTS = bundle.SAMPLE_REPORTS as Record<
  string,
  {
    title: string;
    subtitle: string;
    patient: string[][];
    table_headers: string[];
    rows: string[][];
    narrative: string[];
  }
>;

export const SAMPLE_CATEGORIES = Object.keys(SAMPLE_REPORTS);

const CATEGORY_KEYWORDS: Record<string, string[]> = {
  xray_report: [
    'x-ray', 'xray', 'chest radiograph', 'radiology', 'impression', 'lung fields',
    'cardiomegaly', 'pleural effusion', 'costophrenic', 'mediastinum', 'pneumothorax',
    'consolidation', 'ct thorax', 'radiologist',
  ],
  cardiac_ecg: [
    'ecg', 'ekg', 'electrocardiogram', 'stress test', 'treadmill', 'tmt', 'angina',
    'oldpeak', 'st depression', 'st slope', 'thalassemia', 'fluoroscopy', 'major vessels',
    'echocardiogram', 'lipid profile', 'coronary', 'cardiology',
  ],
  renal_urinalysis: [
    'urinalysis', 'urine routine', 'urine examination', 'renal function', 'kft', 'rft',
    'specific gravity', 'urine albumin', 'proteinuria', 'egfr', 'nephrology', 'dipstick',
    'serum creatinine', 'blood urea',
  ],
  diabetes_panel: [
    'hba1c', 'glycated hemoglobin', 'diabetes', 'glycemic', 'ogtt', 'insulin',
    'fasting plasma glucose', 'metabolic panel', 'endocrinology', 'prediabetes',
  ],
  blood_test: [
    'complete blood count', 'cbc', 'hemoglobin', 'haemoglobin', 'wbc', 'rbc', 'platelets',
    'biochemistry', 'serum', 'electrolytes', 'sodium', 'potassium', 'hematology', 'blood test',
  ],
  general_checkup: [
    'comprehensive health', 'executive checkup', 'discharge summary', 'annual physical',
    'master health check', 'preventive health', 'multi-panel',
  ],
};

export const REFERENCE_BOUNDS: Record<string, [number | null, number | null, string, string]> = {
  age: [null, null, 'yrs', 'Adult reference'],
  resting_bp: [90, 129, 'mmHg', '90–129 mmHg'],
  blood_pressure: [90, 129, 'mmHg', '90–129 mmHg'],
  cholesterol: [100, 199, 'mg/dL', '< 200 mg/dL'],
  max_hr: [120, 195, 'bpm', '120–195 bpm'],
  oldpeak: [0.0, 0.9, 'mm', '0.0–0.9 mm'],
  bmi: [18.5, 24.9, 'kg/m²', '18.5–24.9 kg/m²'],
  physical_activity: [2.5, null, 'hrs/wk', '≥ 2.5 hrs/wk'],
  glucose: [70, 99, 'mg/dL', '70–99 mg/dL'],
  blood_glucose_random: [70, 140, 'mg/dL', '70–140 mg/dL'],
  hba1c: [4.0, 5.6, '%', '< 5.7 %'],
  insulin: [16, 166, 'µU/mL', '16–166 µU/mL'],
  blood_urea: [15, 45, 'mg/dL', '15–45 mg/dL'],
  serum_creatinine: [0.6, 1.2, 'mg/dL', '0.6–1.2 mg/dL'],
  sodium: [135, 145, 'mEq/L', '135–145 mEq/L'],
  potassium: [3.5, 5.0, 'mEq/L', '3.5–5.0 mEq/L'],
  hemoglobin: [12.0, 16.5, 'g/dL', '12.0–16.5 g/dL'],
  specific_gravity: [1.015, 1.025, '', '1.015–1.025'],
};

interface FindingPattern {
  id: string;
  label: string;
  category: string;
  severity: 'Critical' | 'High' | 'Moderate';
  patterns: RegExp[];
  advice: string;
}

const IMAGING_AND_CLINICAL_PATTERNS: FindingPattern[] = [
  {
    id: 'cardiomegaly',
    label: 'Cardiomegaly (Enlarged Cardiac Silhouette)',
    category: 'Cardiac Imaging',
    severity: 'High',
    patterns: [/\bcardiomegaly\b/i, /\benlarged heart\b/i, /\bincreased cardiothoracic ratio\b/i],
    advice: 'Recommend echocardiogram and cardiology evaluation to assess chamber size and ejection fraction.',
  },
  {
    id: 'pleural_effusion',
    label: 'Pleural Effusion',
    category: 'Pulmonary Imaging',
    severity: 'High',
    patterns: [/\bpleural effusion\b/i, /\bblunting of (?:the )?(?:left |right |bilateral )?costophrenic angle\b/i],
    advice: 'Evaluate etiology (heart failure, infection, renal overload) with clinical correlation and targeted imaging.',
  },
  {
    id: 'pulmonary_edema',
    label: 'Pulmonary Edema / Congestion',
    category: 'Cardiopulmonary Imaging',
    severity: 'Critical',
    patterns: [/\bpulmonary edema\b/i, /\bpulmonary oedema\b/i, /\bvascular congestion\b/i, /\bkerley b\b/i],
    advice: 'Urgent physician evaluation for possible fluid overload or acute cardiac decompensation.',
  },
  {
    id: 'consolidation',
    label: 'Lung Consolidation / Pneumonia Pattern',
    category: 'Pulmonary Imaging',
    severity: 'High',
    patterns: [/\bconsolidation\b/i, /\bpneumonia\b/i, /\bairspace opacit(?:y|ies)\b/i],
    advice: 'Correlate with fever, cough, SpO2, and WBC count; consider physician-guided infectious workup.',
  },
  {
    id: 'infiltrates',
    label: 'Pulmonary Infiltrates / Opacity',
    category: 'Pulmonary Imaging',
    severity: 'Moderate',
    patterns: [/\binfiltrates?\b/i, /\bhaz(?:y|iness)\b/i, /\bpatchy opacit(?:y|ies)\b/i],
    advice: 'Review respiratory symptoms and repeat imaging or CT chest if clinically indicated.',
  },
  {
    id: 'pneumothorax',
    label: 'Pneumothorax',
    category: 'Pulmonary Imaging',
    severity: 'Critical',
    patterns: [/\bpneumothorax\b/i, /\bcollapsed lung\b/i],
    advice: 'Seek immediate emergency medical care for urgent cardiopulmonary assessment.',
  },
  {
    id: 'atherosclerosis',
    label: 'Aortic / Coronary Calcification',
    category: 'Vascular Imaging',
    severity: 'Moderate',
    patterns: [/\batherosclero(?:sis|tic)\b/i, /\baortic calcification\b/i, /\bcalcified aorta\b/i, /\bcoronary calcification\b/i],
    advice: 'Review lipid profile, blood pressure targets, and long-term cardiovascular prevention.',
  },
  {
    id: 'nodule',
    label: 'Pulmonary Nodule / Mass',
    category: 'Pulmonary Imaging',
    severity: 'High',
    patterns: [/\bpulmonary nodule\b/i, /\blung nodule\b/i, /\blung mass\b/i, /\bsolitary nodule\b/i],
    advice: 'Follow-up diagnostic CT chest and specialist review per nodule size/risk guidelines.',
  },
  {
    id: 'ischemia_ecg',
    label: 'ST-T / Ischemic ECG Changes',
    category: 'Cardiac Diagnostics',
    severity: 'High',
    patterns: [/\bst[\s-]?t(?: wave)? abnormalit(?:y|ies)\b/i, /\bst[\s-]?segment depression\b/i, /\bt[\s-]?wave inversion\b/i, /\bischemi(?:a|c)\b/i],
    advice: 'Arrange prompt cardiology review and correlate with cardiac enzymes and exertional symptoms.',
  },
  {
    id: 'lvh',
    label: 'Left Ventricular Hypertrophy (LVH)',
    category: 'Cardiac Diagnostics',
    severity: 'Moderate',
    patterns: [/\bleft ventricular hypertrophy\b/i, /\blvh\b/i],
    advice: 'Optimize blood pressure control and consider echocardiography to evaluate wall thickness.',
  },
  {
    id: 'proteinuria',
    label: 'Proteinuria / Albuminuria',
    category: 'Renal Finding',
    severity: 'Moderate',
    patterns: [/\bproteinuria\b/i, /\balbuminuria\b/i, /\bmicroalbuminuria\b/i],
    advice: 'Confirm with urine albumin-to-creatinine ratio (uACR) and evaluate renal function (eGFR).',
  },
  {
    id: 'anemia',
    label: 'Anemia Indicator',
    category: 'Hematology Finding',
    severity: 'Moderate',
    patterns: [/\banemi(?:a|c)\b/i, /\blow hemoglobin\b/i, /\blow haemoglobin\b/i],
    advice: 'Investigate underlying cause (iron studies, B12/folate, or chronic kidney disease).',
  },
  {
    id: 'hypertension_narrative',
    label: 'Documented Hypertension',
    category: 'Clinical History',
    severity: 'Moderate',
    patterns: [/\bchronic hypertension\b/i, /\bknown hypertension\b/i, /\bhypertensive\b/i, /\belevated blood pressure\b/i],
    advice: 'Monitor home BP regularly and review antihypertensive plan with primary care.',
  },
  {
    id: 'diabetes_narrative',
    label: 'Documented Hyperglycemia / Diabetes',
    category: 'Metabolic Finding',
    severity: 'Moderate',
    patterns: [/\btype 2 diabetes\b/i, /\bhyperglycemia\b/i, /\bprediabetes\b/i, /\buncontrolled diabetes\b/i],
    advice: 'Correlate with repeat HbA1c, fasting glucose, and comprehensive retinal/renal screening.',
  },
];

const NEGATION_RE =
  /\b(?:no|not|without|absent|negative for|free of|clear of|denies|no evidence of|no acute|no significant|rules out|ruled out|unlikely|unremarkable)\b[^.;]{0,32}$/i;

export function clip(val: number, lo?: number | null, hi?: number | null): number {
  let out = val;
  if (lo !== null && lo !== undefined) out = Math.max(lo, out);
  if (hi !== null && hi !== undefined) out = Math.min(hi, out);
  return out;
}

export function flagBiomarker(name: string, val: number): 'Normal' | 'High' | 'Low' | 'Recorded' {
  const b = REFERENCE_BOUNDS[name];
  if (!b) return 'Recorded';
  const [lo, hi] = b;
  if (lo !== null && val < lo) return 'Low';
  if (hi !== null && val > hi) return 'High';
  return 'Normal';
}

/* -------------------------------------------------------------------------- */
/* Pure Browser PDF Text Extractor (supports FlateDecode + raw text streams)  */
/* -------------------------------------------------------------------------- */

function latin1BytesToString(bytes: Uint8Array): string {
  let out = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return out;
}

async function decompressFlate(bytes: Uint8Array): Promise<string | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  for (const format of ['deflate', 'deflate-raw'] as const) {
    try {
      const ds = new DecompressionStream(format);
      const writer = ds.writable.getWriter();
      writer.write(new Uint8Array(bytes));
      writer.close();
      const res = new Response(ds.readable);
      const buf = new Uint8Array(await res.arrayBuffer());
      return latin1BytesToString(buf);
    } catch {
      // try next format
    }
  }
  return null;
}

function decodePdfLiteralString(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    i++;
    if (i >= raw.length) break;
    const next = raw[i];
    if (next === 'n') out += '\n';
    else if (next === 'r') out += '\r';
    else if (next === 't') out += '\t';
    else if (next === 'b') out += '\b';
    else if (next === 'f') out += '\f';
    else if (next === '\n') continue;
    else if (next === '\r') {
      if (raw[i + 1] === '\n') i++;
      continue;
    } else if (next >= '0' && next <= '7') {
      let oct = next;
      if (raw[i + 1] >= '0' && raw[i + 1] <= '7') oct += raw[++i];
      if (raw[i + 1] >= '0' && raw[i + 1] <= '7') oct += raw[++i];
      out += String.fromCharCode(parseInt(oct, 8));
    } else {
      out += next;
    }
  }
  // Decode UTF-16BE BOM if present
  if (out.length >= 2 && out.charCodeAt(0) === 0xfe && out.charCodeAt(1) === 0xff) {
    let u = '';
    for (let i = 2; i + 1 < out.length; i += 2) {
      u += String.fromCharCode((out.charCodeAt(i) << 8) | out.charCodeAt(i + 1));
    }
    return u;
  }
  return out;
}

function decodePdfHexString(hex: string, cmap: Map<number, string>): string {
  const clean = hex.replace(/\s+/g, '');
  const padded = clean.length % 2 === 1 ? clean + '0' : clean;
  const bytes: number[] = [];
  for (let i = 0; i < padded.length; i += 2) {
    bytes.push(parseInt(padded.slice(i, i + 2), 16));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let u = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      u += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return u;
  }
  if (cmap.size > 0) {
    if (bytes.length % 2 === 0) {
      let u = '';
      let hits = 0;
      for (let i = 0; i < bytes.length; i += 2) {
        const code = (bytes[i] << 8) | bytes[i + 1];
        const mapped = cmap.get(code);
        if (mapped !== undefined) {
          u += mapped;
          hits++;
        } else {
          u += String.fromCharCode(bytes[i], bytes[i + 1]);
        }
      }
      if (hits > 0) return u;
    }
    let u = '';
    let hits = 0;
    for (const b of bytes) {
      const mapped = cmap.get(b);
      if (mapped !== undefined) {
        u += mapped;
        hits++;
      } else {
        u += String.fromCharCode(b);
      }
    }
    if (hits > 0) return u;
  }
  return bytes.map((b) => String.fromCharCode(b)).join('');
}

function parseToUnicodeCMap(streamText: string, cmap: Map<number, string>): void {
  const bfchar = /beginbfchar([\s\S]*?)endbfchar/g;
  let m: RegExpExecArray | null;
  while ((m = bfchar.exec(streamText))) {
    const pairRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
    let p: RegExpExecArray | null;
    while ((p = pairRe.exec(m[1]))) {
      const src = parseInt(p[1], 16);
      const dstHex = p[2];
      let dst = '';
      for (let i = 0; i + 3 < dstHex.length; i += 4) {
        dst += String.fromCharCode(parseInt(dstHex.slice(i, i + 4), 16));
      }
      if (!dst && dstHex.length === 2) dst = String.fromCharCode(parseInt(dstHex, 16));
      if (dst) cmap.set(src, dst);
    }
  }
  const bfrange = /beginbfrange([\s\S]*?)endbfrange/g;
  while ((m = bfrange.exec(streamText))) {
    const rangeRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
    let r: RegExpExecArray | null;
    while ((r = rangeRe.exec(m[1]))) {
      const start = parseInt(r[1], 16);
      const end = parseInt(r[2], 16);
      let dst = parseInt(r[3], 16);
      for (let code = start; code <= end && code - start < 512; code++) {
        cmap.set(code, String.fromCharCode(dst++));
      }
    }
  }
}

function extractTextFromContentStream(stream: string, cmap: Map<number, string>): string[] {
  const lines: string[] = [];
  let current = '';

  const flush = (addNewline = false) => {
    const trimmed = current.replace(/[ \t]+/g, ' ').trim();
    if (trimmed) {
      if (addNewline || lines.length === 0) lines.push(trimmed);
      else lines[lines.length - 1] += ' ' + trimmed;
    }
    current = '';
  };

  // Iterate through BT ... ET blocks (or whole stream if operators appear directly)
  const btBlocks = stream.match(/\bBT\b[\s\S]*?\bET\b/g);
  const blocks = btBlocks && btBlocks.length > 0 ? btBlocks : [];

  for (const block of blocks) {
    let i = 0;
    const len = block.length;
    while (i < len) {
      const ch = block[i];
      if (ch === '%') {
        while (i < len && block[i] !== '\n' && block[i] !== '\r') i++;
        continue;
      }
      // Literal string (...)
      if (ch === '(') {
        i++;
        let depth = 1;
        let raw = '';
        while (i < len && depth > 0) {
          const c = block[i];
          if (c === '\\' && i + 1 < len) {
            raw += c + block[i + 1];
            i += 2;
            continue;
          }
          if (c === '(') depth++;
          else if (c === ')') {
            depth--;
            if (depth === 0) {
              i++;
              break;
            }
          }
          raw += c;
          i++;
        }
        current += decodePdfLiteralString(raw);
        continue;
      }
      // Hex string <...>
      if (ch === '<' && block[i + 1] !== '<') {
        const end = block.indexOf('>', i + 1);
        if (end !== -1) {
          current += decodePdfHexString(block.slice(i + 1, end), cmap);
          i = end + 1;
          continue;
        }
      }
      // TJ array [...]
      if (ch === '[') {
        i++;
        while (i < len && block[i] !== ']') {
          const c = block[i];
          if (c === '(') {
            i++;
            let depth = 1;
            let raw = '';
            while (i < len && depth > 0) {
              const cc = block[i];
              if (cc === '\\' && i + 1 < len) {
                raw += cc + block[i + 1];
                i += 2;
                continue;
              }
              if (cc === '(') depth++;
              else if (cc === ')') {
                depth--;
                if (depth === 0) {
                  i++;
                  break;
                }
              }
              raw += cc;
              i++;
            }
            current += decodePdfLiteralString(raw);
          } else if (c === '<' && block[i + 1] !== '<') {
            const end = block.indexOf('>', i + 1);
            if (end !== -1) {
              current += decodePdfHexString(block.slice(i + 1, end), cmap);
              i = end + 1;
            } else {
              break;
            }
          } else if (c === '-' || (c >= '0' && c <= '9')) {
            let numStr = '';
            while (i < len && /[-0-9.]/.test(block[i])) numStr += block[i++];
            const num = parseFloat(numStr);
            if (!Number.isNaN(num) && num < -120) current += ' ';
          } else {
            i++;
          }
        }
        i++;
        continue;
      }
      // Positioning / newline operators
      if (ch === 'T' || ch === 't') {
        const two = block.slice(i, i + 2);
        if (two === 'Td' || two === 'TD' || two === 'Tm' || two === 'T*') {
          const prev = block[i - 1] ?? ' ';
          const next = block[i + 2] ?? ' ';
          if (!/[A-Za-z]/.test(prev) && !/[A-Za-z]/.test(next)) {
            if (two === 'T*') {
              flush(true);
            } else {
              // Inspect preceding numeric operand(s) to distinguish same-line column moves vs new lines
              const before = block.slice(Math.max(0, i - 48), i).trim();
              const nums = before.match(/-?\d+(?:\.\d+)?/g);
              let sameLine = false;
              if (two === 'Td' || two === 'TD') {
                if (nums && nums.length >= 2) {
                  const dy = Math.abs(parseFloat(nums[nums.length - 1]));
                  sameLine = dy < 2;
                }
              }
              if (sameLine) {
                current += ' ';
              } else {
                current += ' ';
                flush(true);
              }
            }
            i += 2;
            continue;
          }
        }
      }
      if (ch === "'" || ch === '"') {
        flush(true);
        i++;
        continue;
      }
      i++;
    }
    flush(true);
  }
  return lines.filter((l) => l.length > 0 && /[\x20-\x7E\u00A0-\u024F]/.test(l));
}

export async function extractTextFromPdfBytes(
  fileBytes: Uint8Array
): Promise<{ text: string; pageCount: number }> {
  const head = latin1BytesToString(fileBytes.subarray(0, 8));
  if (!head.startsWith('%PDF-')) {
    throw new Error('Uploaded file is not a valid PDF document (missing %PDF- header).');
  }
  if (fileBytes.length > MAX_PDF_BYTES) {
    throw new Error('PDF file exceeds the maximum allowed size of 10 MB.');
  }

  const rawLatin = latin1BytesToString(fileBytes);
  if (/\/Encrypt\s+\d+\s+\d+\s+R/.test(rawLatin) || /\/Encrypt\s*<</.test(rawLatin)) {
    throw new Error(
      'Password-protected/encrypted PDFs cannot be parsed. Please upload an unlocked PDF.'
    );
  }

  // Count pages
  const pageMatches = rawLatin.match(/\/Type\s*\/Page(?![A-Za-z])/g);
  const pageCount = pageMatches ? Math.max(1, pageMatches.length) : 1;

  // Collect all streams
  const decodedStreams: string[] = [];
  const cmap = new Map<number, string>();

  let searchFrom = 0;
  while (searchFrom < rawLatin.length) {
    const sIdx = rawLatin.indexOf('stream', searchFrom);
    if (sIdx === -1) break;
    // Skip 'endstream'
    if (sIdx >= 3 && rawLatin.slice(sIdx - 3, sIdx) === 'end') {
      searchFrom = sIdx + 6;
      continue;
    }
    let dataStart = sIdx + 6;
    if (rawLatin[dataStart] === '\r' && rawLatin[dataStart + 1] === '\n') dataStart += 2;
    else if (rawLatin[dataStart] === '\n' || rawLatin[dataStart] === '\r') dataStart += 1;
    else {
      searchFrom = sIdx + 6;
      continue;
    }
    const eIdx = rawLatin.indexOf('endstream', dataStart);
    if (eIdx === -1) break;

    let dataEnd = eIdx;
    if (rawLatin[dataEnd - 2] === '\r' && rawLatin[dataEnd - 1] === '\n') dataEnd -= 2;
    else if (rawLatin[dataEnd - 1] === '\n' || rawLatin[dataEnd - 1] === '\r') dataEnd -= 1;

    const dictSlice = rawLatin.slice(Math.max(0, sIdx - 400), sIdx);
    const isFlate = /\/FlateDecode\b|\/Fl\b/.test(dictSlice);
    const isImage = /\/Subtype\s*\/Image\b/.test(dictSlice);

    if (!isImage && dataEnd > dataStart) {
      let decoded: string | null = null;
      if (isFlate) {
        decoded = await decompressFlate(fileBytes.subarray(dataStart, dataEnd));
      } else {
        decoded = rawLatin.slice(dataStart, dataEnd);
      }
      if (decoded) {
        if (decoded.includes('beginbfchar') || decoded.includes('beginbfrange')) {
          parseToUnicodeCMap(decoded, cmap);
        } else {
          decodedStreams.push(decoded);
        }
      }
    }
    searchFrom = eIdx + 9;
  }

  const allLines: string[] = [];
  for (const s of decodedStreams) {
    if (s.includes('BT') || s.includes('Tj') || s.includes('TJ')) {
      allLines.push(...extractTextFromContentStream(s, cmap));
    }
  }

  // Merge adjacent short tokens carefully and clean control chars
  const cleaned = allLines
    .join('\n')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { text: cleaned, pageCount };
}

/* -------------------------------------------------------------------------- */
/* Category Detection, Biomarker Extraction & Negation-Aware Finding Engine   */
/* -------------------------------------------------------------------------- */

export function detectReportCategory(
  text: string
): { detected: string; ranked: { category: string; score: number }[] } {
  const lower = text.toLowerCase();
  const scores: Record<string, number> = {};
  for (const [catId, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
    let score = 0;
    for (const kw of keywords) {
      if (lower.includes(kw)) score += kw.includes(' ') ? 2 : 1;
    }
    scores[catId] = score;
  }

  const activeDomains = ['xray_report', 'cardiac_ecg', 'renal_urinalysis', 'diabetes_panel'].filter(
    (k) => (scores[k] ?? 0) >= 3
  ).length;

  let detected: string;
  if (activeDomains >= 3 || (scores.general_checkup ?? 0) >= 2) {
    detected = 'general_checkup';
  } else {
    let bestCat = 'blood_test';
    let bestScore = 0;
    for (const [k, v] of Object.entries(scores)) {
      if (v > bestScore) {
        bestScore = v;
        bestCat = k;
      }
    }
    detected = bestScore > 0 ? bestCat : 'blood_test';
  }

  const ranked = Object.entries(scores)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([category, score]) => ({ category, score }));

  return { detected, ranked };
}

function parseDipstickGrade(rawVal: string): number | null {
  const token = rawVal.trim().toLowerCase();
  if (['neg', 'negative', 'nil', 'absent', 'none', 'normal', '0'].includes(token)) return 0;
  if (['trace', 'tr', '±', '+/-'].includes(token)) return 1;
  if (token.includes('+')) return Math.min(5, (token.match(/\+/g) ?? []).length);
  const m = token.match(/[0-5]/);
  return m ? parseInt(m[0], 10) : null;
}

function findNumeric(text: string, patterns: RegExp[]): { val: number; snippet: string } | null {
  for (const pat of patterns) {
    const m = text.match(pat);
    if (m && m[1] !== undefined) {
      const num = parseFloat(m[1]);
      if (!Number.isNaN(num)) {
        const snippet = m[0].replace(/\s+/g, ' ').trim().slice(0, 90);
        return { val: num, snippet };
      }
    }
  }
  return null;
}

export function extractPatientDetails(
  text: string,
  extracted: Record<string, number> = {}
): ExtractedPatientDetails {
  const details: ExtractedPatientDetails = {
    name: null,
    age: null,
    age_display: null,
    sex: null,
    patient_id: null,
    dob: null,
    report_date: null,
    referred_by: null,
    facility: null,
    study_type: null,
    blood_pressure: null,
    heart_rate: null,
    bmi: null,
    height: null,
    weight: null,
    spo2: null,
    extras: [],
  };

  // Patient Name (stop cleanly before sibling labels like Age:, Sex:, Date:, MRN:)
  const nameMatch = text.match(
    /\b(?:patient\s+name|full\s+name|pt\.?\s+name|patient|name)\s*[:-]\s*([^\r\n|]+)/i
  );
  if (nameMatch) {
    const raw = nameMatch[1].split(
      /\s{2,}|\b(?:age|sex|gender|dob|date|mrn|id|uhid|report|study|blood\s+pressure|bp|ref(?:erred)?)\s*[:\-/]/i
    )[0];
    const clean = raw.replace(/\s+/g, ' ').replace(/^[ .,:;\-|]+|[ .,:;\-|]+$/g, '');
    if (
      clean.length >= 2 &&
      clean.length <= 64 &&
      !/^(?:male|female|adult|report|test|lab)\b$/i.test(clean)
    ) {
      details.name = clean;
    }
  }

  // Composite Age/Sex (e.g., "Age/Sex: 58/M" or "58Y / Female")
  const comp = text.match(
    /\b(?:age\s*\/\s*(?:sex|gender))\s*[:-]?\s*(\d{2})\s*(?:y|yr|yrs|years?)?\s*[/\-,\s]\s*(male|female|m|f)\b/i
  );
  if (comp) {
    const a = parseInt(comp[1], 10);
    if (a >= 1 && a <= 120) {
      details.age = a;
      details.age_display = `${a} yrs`;
    }
    details.sex = comp[2].toLowerCase().startsWith('m') ? 'Male' : 'Female';
  }

  if (details.age === null) {
    if ('age' in extracted) {
      const a = Math.round(extracted.age);
      details.age = a;
      details.age_display = `${a} yrs`;
    } else {
      const am = findNumeric(text, [
        /\bage\s*[:\-/]?\s*(\d{2})\s*(?:y|yr|yrs|years)?\b/i,
        /\b(\d{2})\s*(?:year|yr)[\s-]?old\b/i,
      ]);
      if (am && am.val >= 1 && am.val <= 120) {
        const a = Math.round(am.val);
        details.age = a;
        details.age_display = `${a} yrs`;
      }
    }
  }

  if (!details.sex) {
    if ('sex' in extracted) {
      details.sex = Math.round(extracted.sex) === 1 ? 'Male' : 'Female';
    } else {
      const sm = text.match(/\b(?:sex|gender)\s*[:-]?\s*(male|female|m\b|f\b)/i);
      if (sm) details.sex = sm[1].toLowerCase().startsWith('m') ? 'Male' : 'Female';
    }
  }

  const pidM = text.match(
    /\b(?:patient\s*id|mrn|uhid|accession(?:\s*no)?|lab\s*(?:id|no)|id\s*no)\s*[:\-#]?\s*([A-Z0-9\-/]{3,28})/i
  );
  if (pidM) details.patient_id = pidM[1].trim();

  const dobM = text.match(
    /\b(?:dob|date\s+of\s+birth|birth\s+date)\s*[:-]?\s*(\d{1,4}[-/]\d{1,2}[-/]\d{1,4}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4})/i
  );
  if (dobM) details.dob = dobM[1].trim();

  const dateM = text.match(
    /\b(?:report\s+date|study\s+date|collected(?:\s+on)?|date\s+of\s+service|test\s+date|date)\s*[:-]?\s*(\d{1,4}[-/]\d{1,2}[-/]\d{1,4}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4})/i
  );
  if (dateM) details.report_date = dateM[1].trim();

  const docM = text.match(
    /\b(?:referred\s+by|ordering\s+physician|physician|doctor|consultant|attending)\s*[:-]\s*([^\r\n|]{3,50})/i
  );
  if (docM) details.referred_by = docM[1].replace(/\s+/g, ' ').replace(/[ .,:;]+$/, '').trim();

  const studyM = text.match(/\b(?:report\s+type|study|examination|panel)\s*[:-]\s*([^\r\n|]{3,60})/i);
  if (studyM) details.study_type = studyM[1].replace(/\s+/g, ' ').replace(/[ .,:;]+$/, '').trim();

  const facM = text.match(
    /^([^\r\n]{4,80}(?:laboratory|lab|hospital|clinic|diagnostics|imaging|radiology|institute|center|centre)[^\r\n]{0,30})$/im
  );
  if (facM) details.facility = facM[1].replace(/\s+/g, ' ').trim();

  const bpFull = text.match(
    /\b(?:resting\s+|systolic\s+)?(?:blood\s+pressure|bp)\s*[:\-=]?\s*(\d{2,3}\s*\/\s*\d{2,3})\s*(?:mm\s?hg)?/i
  );
  if (bpFull) {
    details.blood_pressure = `${bpFull[1].replace(/\s+/g, '')} mmHg`;
  } else if ('resting_bp' in extracted) {
    details.blood_pressure = `${extracted.resting_bp} mmHg`;
  }

  const hrM = findNumeric(text, [/\b(?:heart\s+rate|pulse(?:\s+rate)?|hr)\s*[:\-=]?\s*(\d{2,3})\s*(?:bpm|\/min)/i]);
  if (hrM && hrM.val >= 35 && hrM.val <= 230) details.heart_rate = `${hrM.val} bpm`;

  const spo2M = findNumeric(text, [/\b(?:spo2|oxygen\s+saturation|o2\s+sat)\s*[:\-=]?\s*(\d{2,3})\s*%/i]);
  if (spo2M && spo2M.val >= 50 && spo2M.val <= 100) details.spo2 = `${spo2M.val}%`;

  const htM = findNumeric(text, [/\bheight\s*[:\-=]?\s*(\d{2,3}(?:\.\d+)?)\s*cm\b/i]);
  const wtM = findNumeric(text, [/\bweight\s*[:\-=]?\s*(\d{2,3}(?:\.\d+)?)\s*kg\b/i]);
  if (htM) details.height = `${htM.val} cm`;
  if (wtM) details.weight = `${wtM.val} kg`;
  if ('bmi' in extracted) details.bmi = `${extracted.bmi} kg/m²`;

  const extras: { label: string; value: string }[] = [];
  const extraSpecs: [string, RegExp, string][] = [
    ['eGFR', /\begfr\s*[:\-=]?\s*(\d{1,3}(?:\.\d+)?)/i, 'mL/min/1.73m²'],
    ['LDL', /\bldl(?:\s+cholesterol)?\s*[:\-=]?\s*(\d{2,3}(?:\.\d+)?)/i, 'mg/dL'],
    ['HDL', /\bhdl(?:\s+cholesterol)?\s*[:\-=]?\s*(\d{2,3}(?:\.\d+)?)/i, 'mg/dL'],
    ['Triglycerides', /\btriglycerides?\s*[:\-=]?\s*(\d{2,4}(?:\.\d+)?)/i, 'mg/dL'],
    ['WBC', /\bwbc(?:\s+count)?\s*[:\-=]?\s*(\d{1,2}(?:\.\d+)?|\d{4,5})/i, ''],
    ['Platelets', /\bplatelets?(?:\s+count)?\s*[:\-=]?\s*(\d{2,3}(?:,\d{3})?|\d{5,6})/i, ''],
  ];
  for (const [label, re, unit] of extraSpecs) {
    const m = text.match(re);
    if (m) extras.push({ label, value: `${m[1]} ${unit}`.trim() });
  }
  details.extras = extras;

  return details;
}

export function extractBiomarkers(
  text: string
): { featureMap: Record<string, number>; records: ExtractedBiomarker[] } {
  const extracted: Record<string, number> = {};
  const records: ExtractedBiomarker[] = [];

  const record = (
    canonical: string,
    label: string,
    val: number,
    unit: string,
    snippet: string,
    displayOverride?: string
  ) => {
    if (canonical in extracted) return;
    extracted[canonical] = val;
    const refStr = REFERENCE_BOUNDS[canonical]?.[3] ?? 'Clinical / Categorical';
    const isZeroNormalSet = [
      'albumin',
      'sugar',
      'exercise_angina',
      'fasting_bs',
      'resting_ecg',
      'st_slope',
      'thalassemia',
      'major_vessels',
    ].includes(canonical);
    const status: ExtractedBiomarker['status'] =
      displayOverride === undefined
        ? flagBiomarker(canonical, val)
        : val === 0 && isZeroNormalSet
        ? 'Normal'
        : 'Flagged';
    const displayNum = Number.isInteger(val) ? String(val) : String(Number(val.toFixed(3)));
    records.push({
      feature: canonical,
      label,
      value: Number(val.toFixed(3)),
      display_value: displayOverride ?? `${displayNum} ${unit}`.trim(),
      unit,
      reference_range: refStr,
      status,
      snippet,
      source: 'regex',
    });
  };

  // Demographics (supports composite "Age/Sex: 58/M" too)
  const compAs = text.match(
    /\b(?:age\s*\/\s*(?:sex|gender))\s*[:-]?\s*(\d{2})\s*(?:y|yr|yrs|years?)?\s*[/\-,\s]\s*(male|female|m|f)\b/i
  );
  if (compAs) {
    const ageC = parseFloat(compAs[1]);
    if (ageC >= 18 && ageC <= 95) record('age', 'Age', ageC, 'yrs', compAs[0].trim());
    const sexC = compAs[2].toLowerCase().startsWith('m') ? 1 : 0;
    record('sex', 'Biological Sex', sexC, '', compAs[0].trim(), sexC === 1 ? 'Male' : 'Female');
  }

  const ageM = findNumeric(text, [
    /\bage\s*[:\-/]?\s*(\d{2})\s*(?:y|yr|yrs|years)?\b/i,
    /\b(\d{2})\s*(?:year|yr)[\s-]?old\b/i,
  ]);
  if (ageM && ageM.val >= 18 && ageM.val <= 95) {
    record('age', 'Age', ageM.val, 'yrs', ageM.snippet);
  }

  const sexM = text.match(/\b(?:sex|gender)\s*[:-]?\s*(male|female|m\b|f\b)/i);
  if (sexM) {
    const val = sexM[1].toLowerCase().startsWith('m') ? 1 : 0;
    record('sex', 'Biological Sex', val, '', sexM[0].replace(/\s+/g, ' ').trim(), val === 1 ? 'Male' : 'Female');
  }

  // Compute BMI from Height (cm) + Weight (kg) if BMI isn't stated explicitly
  if (!('bmi' in extracted)) {
    const htM = findNumeric(text, [/\bheight\s*[:\-=]?\s*(\d{2,3}(?:\.\d+)?)\s*cm\b/i]);
    const wtM = findNumeric(text, [/\bweight\s*[:\-=]?\s*(\d{2,3}(?:\.\d+)?)\s*kg\b/i]);
    if (htM && wtM && htM.val >= 110 && htM.val <= 230 && wtM.val >= 25 && wtM.val <= 250) {
      const bmiEst = clip(Math.round((wtM.val / (htM.val / 100) ** 2) * 10) / 10, 15.0, 55.0);
      record('bmi', 'Body Mass Index (from H/W)', bmiEst, 'kg/m²', `${htM.val} cm, ${wtM.val} kg`);
    }
  }

  // Blood Pressure
  const bpM = findNumeric(text, [
    /\b(?:resting\s+|systolic\s+)?(?:blood\s+pressure|bp)\s*[:\-=]?\s*(\d{2,3})\s*(?:\/\s*\d{2,3})?\s*(?:mm\s?hg)?/i,
  ]);
  if (bpM && bpM.val >= 75 && bpM.val <= 240) {
    const bpVal = clip(bpM.val, 80, 230);
    record('resting_bp', 'Systolic Blood Pressure', bpVal, 'mmHg', bpM.snippet);
    extracted.blood_pressure = clip(bpVal, 80, 220);
  }

  const specs: [string, string, string, number, number, RegExp[]][] = [
    ['cholesterol', 'Total Cholesterol', 'mg/dL', 100, 480, [/\b(?:total\s+)?cholesterol\s*[:\-=]?\s*(\d{2,3}(?:\.\d+)?)\s*(?:mg\/dl)?/i]],
    [
      'glucose',
      'Fasting Plasma Glucose',
      'mg/dL',
      55,
      320,
      [
        /\bfasting\s+(?:plasma\s+|blood\s+)?(?:glucose|sugar|fbs)\s*[:\-=]?\s*(\d{2,3}(?:\.\d+)?)/i,
        /\bfbs\s*[:\-=]?\s*(\d{2,3}(?:\.\d+)?)/i,
      ],
    ],
    [
      'blood_glucose_random',
      'Random Blood Glucose',
      'mg/dL',
      60,
      420,
      [
        /\b(?:random|post[\s-]?prandial|rbs|ppbs)\s+(?:blood\s+)?(?:glucose|sugar)?\s*[:\-=]?\s*(\d{2,3}(?:\.\d+)?)/i,
        /\brbs\s*[:\-=]?\s*(\d{2,3}(?:\.\d+)?)/i,
        /\bglucose\s*[:\-=]?\s*(\d{2,3}(?:\.\d+)?)\s*mg\/dl/i,
      ],
    ],
    ['hba1c', 'HbA1c', '%', 4.0, 13.5, [/\b(?:hba1c|hb\s?a1c|glycated\s+hemoglobin|a1c)\s*[:\-=]?\s*(\d{1,2}(?:\.\d+)?)\s*%?/i]],
    ['insulin', 'Fasting Serum Insulin', 'µU/mL', 2, 450, [/\b(?:fasting\s+)?(?:serum\s+)?insulin\s*[:\-=]?\s*(\d{1,3}(?:\.\d+)?)\s*(?:µu\/ml|uu\/ml|miu\/l)?/i]],
    ['bmi', 'Body Mass Index (BMI)', 'kg/m²', 15.0, 55.0, [/\b(?:body\s+mass\s+index|bmi)\s*[:\-=]?\s*(\d{2}(?:\.\d+)?)\s*(?:kg\/m2|kg\/m²)?/i]],
    ['physical_activity', 'Weekly Physical Activity', 'hrs/wk', 0.0, 20.0, [/\b(?:physical\s+activity|exercise)\s*[:\-=]?\s*(\d{1,2}(?:\.\d+)?)\s*(?:hrs?|hours?)(?:\/wk|\s*per\s*week)?/i]],
    ['pregnancies', 'Prior Pregnancies', 'count', 0, 14, [/\b(?:pregnancies|gravida)\s*[:\-=]?\s*(\d{1,2})/i]],
    ['serum_creatinine', 'Serum Creatinine', 'mg/dL', 0.4, 10.5, [/\b(?:serum\s+|s\.\s*)?creatinine\s*[:\-=]?\s*(\d{1,2}(?:\.\d+)?)\s*(?:mg\/dl)?/i]],
    ['blood_urea', 'Blood Urea', 'mg/dL', 10, 220, [/\b(?:blood\s+)?urea\s*[:\-=]?\s*(\d{1,3}(?:\.\d+)?)\s*(?:mg\/dl)?/i]],
    ['sodium', 'Serum Sodium', 'mEq/L', 115, 158, [/\b(?:serum\s+)?sodium(?:\s*\(na\+?\))?\s*[:\-=]?\s*(\d{3}(?:\.\d+)?)\s*(?:meq\/l|mmol\/l)?/i]],
    ['potassium', 'Serum Potassium', 'mEq/L', 2.5, 7.5, [/\b(?:serum\s+)?potassium(?:\s*\(k\+?\))?\s*[:\-=]?\s*(\d(?:\.\d+)?)\s*(?:meq\/l|mmol\/l)?/i]],
    ['hemoglobin', 'Hemoglobin', 'g/dL', 5.5, 18.0, [/\b(?:h[ae]moglobin|hgb|\bhb\b)\s*[:\-=]?\s*(\d{1,2}(?:\.\d+)?)\s*(?:g\/dl|gm\/dl)?/i]],
    [
      'max_hr',
      'Max Heart Rate Achieved',
      'bpm',
      65,
      215,
      [
        /\b(?:max(?:imum)?\s+heart\s+rate|peak\s+hr|thalach)\s*[:\-=]?\s*(\d{2,3})\s*(?:bpm)?/i,
        /\bheart\s+rate\s*[:\-=]?\s*(\d{2,3})\s*bpm/i,
      ],
    ],
    ['oldpeak', 'ST Depression (Oldpeak)', 'mm', 0.0, 6.2, [/\b(?:oldpeak|st[\s-]?depression)\s*[:\-=]?\s*(\d(?:\.\d+)?)\s*(?:mm)?/i]],
    ['specific_gravity', 'Urine Specific Gravity', '', 1.005, 1.025, [/\bspecific\s+gravity\s*[:\-=]?\s*(1\.0[0-2][05])\b/i]],
  ];

  for (const [key, label, unit, lo, hi, pats] of specs) {
    const found = findNumeric(text, pats);
    if (found) record(key, label, clip(found.val, lo, hi), unit, found.snippet);
  }

  // BUN conversion fallback
  if (!('blood_urea' in extracted)) {
    const bun = findNumeric(text, [/\bbun\s*[:\-=]?\s*(\d{1,3}(?:\.\d+)?)\s*(?:mg\/dl)?/i]);
    if (bun) record('blood_urea', 'Blood Urea (est. from BUN)', clip(Math.round(bun.val * 2.14), 10, 220), 'mg/dL', bun.snippet);
  }

  // mmol/L unit conversions when explicitly reported in SI units
  if (!('glucose' in extracted)) {
    const gSi = findNumeric(text, [/\bfasting\s+(?:plasma\s+|blood\s+)?glucose\s*[:\-=]?\s*(\d{1,2}(?:\.\d+)?)\s*mmol\/l/i]);
    if (gSi) record('glucose', 'Fasting Glucose (from mmol/L)', clip(Math.round(gSi.val * 18.018), 55, 320), 'mg/dL', gSi.snippet);
  }
  if (!('cholesterol' in extracted)) {
    const cSi = findNumeric(text, [/\b(?:total\s+)?cholesterol\s*[:\-=]?\s*(\d{1,2}(?:\.\d+)?)\s*mmol\/l/i]);
    if (cSi) record('cholesterol', 'Total Cholesterol (from mmol/L)', clip(Math.round(cSi.val * 38.67), 100, 480), 'mg/dL', cSi.snippet);
  }

  if ('glucose' in extracted && !('blood_glucose_random' in extracted)) {
    extracted.blood_glucose_random = clip(extracted.glucose, 60, 420);
  } else if ('blood_glucose_random' in extracted && !('glucose' in extracted)) {
    extracted.glucose = clip(extracted.blood_glucose_random, 55, 320);
  }

  if ('glucose' in extracted && !('fasting_bs' in extracted)) {
    const fbsVal = extracted.glucose > 120 ? 1 : 0;
    record(
      'fasting_bs',
      'Fasting Blood Sugar > 120',
      fbsVal,
      '',
      `Derived from Glucose ${extracted.glucose} mg/dL`,
      fbsVal === 1 ? 'Yes (> 120 mg/dL)' : 'No (≤ 120 mg/dL)'
    );
  }

  if ('specific_gravity' in extracted) {
    const validSg = [1.005, 1.01, 1.015, 1.02, 1.025];
    extracted.specific_gravity = validSg.reduce((best, cur) =>
      Math.abs(cur - extracted.specific_gravity) < Math.abs(best - extracted.specific_gravity) ? cur : best
    );
  }

  const albM = text.match(/\b(?:urine\s+)?(?:albumin|protein)\s*[:\-=]?\s*(negative|neg|nil|absent|trace|tr|\+{1,5}|[0-5])/i);
  if (albM) {
    const g = parseDipstickGrade(albM[1]);
    if (g !== null) record('albumin', 'Urine Albumin Dipstick', g, 'grade', albM[0].trim(), `Grade ${g} (${albM[1]})`);
  }

  const sugM = text.match(/\b(?:urine\s+)?(?:sugar|glucosuria)\s*[:\-=]?\s*(negative|neg|nil|absent|trace|tr|\+{1,5}|[0-5])/i);
  if (sugM) {
    const g = parseDipstickGrade(sugM[1]);
    if (g !== null) record('sugar', 'Urine Sugar Dipstick', g, 'grade', sugM[0].trim(), `Grade ${g} (${sugM[1]})`);
  }

  const angM = text.match(/\bexercise[\s-]?(?:induced\s+)?angina\s*[:\-=]?\s*(yes|positive|present|no|negative|absent)\b/i);
  if (angM) {
    const val = ['yes', 'positive', 'present'].includes(angM[1].toLowerCase()) ? 1 : 0;
    record('exercise_angina', 'Exercise-Induced Angina', val, '', angM[0].trim(), val === 1 ? 'Yes' : 'No');
  }

  const cpM = text.match(/\bchest\s+pain(?:\s+type)?\s*[:\-=]?\s*(typical angina|atypical angina|non[\s-]?anginal|asymptomatic)/i);
  if (cpM) {
    const raw = cpM[1].toLowerCase();
    const map: Record<string, number> = { 'typical angina': 0, 'atypical angina': 1, 'non-anginal': 2, 'non anginal': 2, asymptomatic: 3 };
    record('chest_pain_type', 'Chest Pain Type', map[raw] ?? 1, '', cpM[0].trim(), cpM[1]);
  }

  const ecgM = text.match(/\bresting\s+ecg\s*[:\-=]?\s*(normal|st[\s-]?t(?: wave)? abnormalit\w*|left ventricular hypertrophy|lvh)/i);
  if (ecgM) {
    const raw = ecgM[1].toLowerCase();
    const val = raw.includes('normal') ? 0 : raw.includes('hypertrophy') || raw.includes('lvh') ? 2 : 1;
    const lbl = val === 0 ? 'Normal' : val === 2 ? 'LV Hypertrophy' : 'ST-T Abnormality';
    record('resting_ecg', 'Resting ECG Result', val, '', ecgM[0].trim(), lbl);
  }

  const slopeM = text.match(/\bst[\s-]?slope\s*[:\-=]?\s*(upsloping|flat|downsloping)/i);
  if (slopeM) {
    const map: Record<string, number> = { upsloping: 0, flat: 1, downsloping: 2 };
    record('st_slope', 'Peak Exercise ST Slope', map[slopeM[1].toLowerCase()], '', slopeM[0].trim(), slopeM[1]);
  }

  const vesM = text.match(/\b(?:major\s+)?vessels(?:\s+colored)?\s*[:\-=]?\s*([0-3])\b/i);
  if (vesM) {
    const val = parseFloat(vesM[1]);
    record('major_vessels', 'Major Vessels Colored', val, 'vessels', vesM[0].trim(), `${val} vessels`);
  }

  const thalM = text.match(/\bthalassemia(?:\s+defect)?\s*[:\-=]?\s*(normal|fixed|reversible)/i);
  if (thalM) {
    const map: Record<string, number> = { normal: 0, fixed: 1, reversible: 2 };
    record('thalassemia', 'Thalassemia Defect', map[thalM[1].toLowerCase()], '', thalM[0].trim(), thalM[1]);
  }

  const htnM = text.match(/\b(?:known\s+|history\s+of\s+)?hypertension\s*[:\-=]?\s*(yes|present|positive|no|absent|negative)\b/i);
  if (htnM) {
    const val = ['yes', 'present', 'positive'].includes(htnM[1].toLowerCase()) ? 1 : 0;
    record('hypertension', 'Known Hypertension', val, '', htnM[0].trim(), val === 1 ? 'Yes' : 'No');
  }

  const famM = text.match(/\bfamily\s+history(?:\s+of\s+diabetes)?\s*[:\-=]?\s*(yes|present|positive|no|none|negative)\b/i);
  if (famM) {
    const val = ['yes', 'present', 'positive'].includes(famM[1].toLowerCase()) ? 1 : 0;
    record('family_history', 'Family History of Diabetes', val, '', famM[0].trim(), val === 1 ? 'Yes' : 'No');
  }

  return { featureMap: extracted, records };
}

export function extractClinicalFindings(text: string): ClinicalFinding[] {
  const findings: ClinicalFinding[] = [];
  // Keep line-wrapped clauses together (e.g. "No\npulmonary nodule.") by splitting on sentence punctuation or blank lines
  const sentences = text
    .split(/(?<=[.!?;])\s+|\n{2,}/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  for (const spec of IMAGING_AND_CLINICAL_PATTERNS) {
    let detectedStatus: 'positive' | 'negative' | null = null;
    let evidence = '';

    for (const pat of spec.patterns) {
      for (const clean of sentences) {
        const m = pat.exec(clean);
        if (!m) continue;
        const prefix = clean.slice(Math.max(0, m.index - 48), m.index);
        if (NEGATION_RE.test(prefix)) {
          if (detectedStatus === null) {
            detectedStatus = 'negative';
            evidence = clean.slice(0, 150);
          }
        } else {
          detectedStatus = 'positive';
          evidence = clean.slice(0, 150);
          break;
        }
      }
      if (detectedStatus === 'positive') break;
    }

    if (detectedStatus !== null) {
      findings.push({
        id: spec.id,
        label: spec.label,
        category: spec.category,
        status: detectedStatus === 'positive' ? 'detected' : 'ruled_out',
        severity: detectedStatus === 'positive' ? spec.severity : 'Normal',
        evidence,
        recommendation:
          detectedStatus === 'positive'
            ? spec.advice
            : 'Explicitly noted as absent/normal in report.',
      });
    }
  }

  const rank: Record<string, number> = { Critical: 0, High: 1, Moderate: 2, Normal: 3 };
  findings.sort((a, b) => {
    const sA = a.status === 'detected' ? 0 : 1;
    const sB = b.status === 'detected' ? 0 : 1;
    if (sA !== sB) return sA - sB;
    return (rank[a.severity] ?? 4) - (rank[b.severity] ?? 4);
  });
  return findings;
}

export function buildPanelFeatures(
  specs: FeatureDefinition[],
  extracted: Record<string, number>
): { features: Record<string, number>; usedExtracted: string[]; usedDefaults: string[] } {
  const features: Record<string, number> = {};
  const usedExtracted: string[] = [];
  const usedDefaults: string[] = [];

  for (const spec of specs) {
    if (spec.name in extracted) {
      let val = Number(extracted[spec.name]);
      if (spec.type === 'number') {
        val = clip(val, spec.min, spec.max);
        val = (spec.step ?? 1) >= 1 ? Math.round(val) : Math.round(val * 10) / 10;
      } else if (spec.type === 'select' && spec.options?.length) {
        val = spec.options.reduce((best, opt) =>
          Math.abs(opt.value - val) < Math.abs(best - val) ? opt.value : best,
          spec.options[0].value
        );
      }
      features[spec.name] = val;
      usedExtracted.push(spec.label);
    } else {
      features[spec.name] = Number(spec.default);
      usedDefaults.push(spec.label);
    }
  }
  return { features, usedExtracted, usedDefaults };
}

export function selectTargetPanels(
  categoryId: string,
  extracted: Record<string, number>
): DiseaseId[] {
  const base = new Set<DiseaseId>(
    (CATEGORY_MAP[categoryId] ?? CATEGORY_MAP.auto).target_panels
  );
  if (['hba1c', 'glucose', 'insulin', 'bmi'].some((k) => k in extracted)) base.add('diabetes');
  if (
    ['serum_creatinine', 'blood_urea', 'albumin', 'hemoglobin', 'specific_gravity'].some(
      (k) => k in extracted
    )
  ) {
    base.add('ckd');
  }
  if (
    ['cholesterol', 'oldpeak', 'max_hr', 'resting_ecg', 'exercise_angina', 'major_vessels'].some(
      (k) => k in extracted
    )
  ) {
    base.add('heart_disease');
  }
  const ordered = (['heart_disease', 'diabetes', 'ckd'] as DiseaseId[]).filter((d) => base.has(d));
  return ordered.length > 0 ? ordered : ['heart_disease'];
}

export function synthesizeDiagnosis(
  categoryId: string,
  extractedRecords: ExtractedBiomarker[],
  findings: ClinicalFinding[],
  predictions: PdfPredictionResult[],
  disclaimer: string
): PdfDiagnosisSummary {
  const positiveFindings = findings.filter((f) => f.status === 'detected');
  const abnormalLabs = extractedRecords.filter((r) =>
    ['High', 'Low', 'Flagged'].includes(r.status)
  );

  const sevRank: Record<string, number> = { Low: 0, Normal: 0, Moderate: 1, High: 2, Critical: 3 };
  let highestTier = 'Low';
  let highestScore = 0;

  for (const p of predictions) {
    const s = sevRank[p.risk_tier] ?? 0;
    if (s > highestScore) {
      highestScore = s;
      highestTier = p.risk_tier;
    }
  }
  for (const f of positiveFindings) {
    const s = sevRank[f.severity] ?? 0;
    if (s > highestScore) {
      highestScore = s;
      highestTier = f.severity;
    }
  }

  const tierColors: Record<string, string> = {
    Low: '#059669',
    Moderate: '#d97706',
    High: '#ea580c',
    Critical: '#dc2626',
  };
  const catName = (CATEGORY_MAP[categoryId] ?? CATEGORY_MAP.blood_test).name;

  const parts: string[] = [];
  if (positiveFindings.length > 0) {
    const names = positiveFindings
      .slice(0, 3)
      .map((f) => f.label)
      .join(', ');
    parts.push(`Report identifies ${positiveFindings.length} notable finding(s): ${names}.`);
  }
  if (abnormalLabs.length > 0) {
    const labs = abnormalLabs
      .slice(0, 4)
      .map((r) => `${r.label} (${r.display_value})`)
      .join(', ');
    parts.push(`Abnormal/flagged markers: ${labs}.`);
  }
  if (predictions.length > 0) {
    const topP = predictions.reduce((a, b) => (b.probability > a.probability ? b : a));
    parts.push(
      `Highest ML-predicted panel risk is ${topP.disease_name} at ${topP.probability_pct.toFixed(1)}% (${topP.risk_tier} risk).`
    );
  }
  if (parts.length === 0) {
    parts.push(
      `Reviewed ${catName}: extracted values appear within expected reference thresholds with no acute abnormalities flagged.`
    );
  }

  const actions: string[] = [];
  for (const f of positiveFindings) {
    if (!actions.includes(f.recommendation)) actions.push(f.recommendation);
  }
  for (const p of [...predictions].sort((a, b) => b.probability - a.probability)) {
    if (['Moderate', 'High', 'Critical'].includes(p.risk_tier)) {
      for (const tip of p.guidance.slice(0, 2)) {
        if (!actions.includes(tip)) actions.push(tip);
      }
    }
  }
  if (actions.length === 0) {
    actions.push(
      'Share this report with your primary care physician during routine follow-up.',
      'Continue preventive lifestyle habits and scheduled annual screening panels.'
    );
  }

  const conditionsFlagged: string[] = [];
  for (const p of predictions) {
    if (['High', 'Critical'].includes(p.risk_tier)) {
      conditionsFlagged.push(`Elevated ${p.disease_name} Risk (${p.risk_tier})`);
    } else if (p.risk_tier === 'Moderate') {
      conditionsFlagged.push(`Borderline ${p.disease_name} Risk (Moderate)`);
    }
  }
  for (const f of positiveFindings) conditionsFlagged.push(f.label);

  return {
    overall_priority: highestTier,
    priority_color: tierColors[highestTier] ?? '#059669',
    report_category_name: catName,
    summary: parts.join(' '),
    summary_source: 'local',
    conditions_flagged: conditionsFlagged,
    abnormal_marker_count: abnormalLabs.length,
    positive_finding_count: positiveFindings.length,
    recommended_actions: actions.slice(0, 6),
    disclaimer,
  };
}

/* -------------------------------------------------------------------------- */
/* Pure Client-Side Valid Binary PDF-1.4 Generator (for downloadable samples) */
/* -------------------------------------------------------------------------- */

function pdfEscape(text: string): string {
  return text
    .replace(/[–—]/g, '-')
    .replace(/[µ]/g, 'u')
    .replace(/[²]/g, '2')
    .replace(/[≤]/g, '<=')
    .replace(/[≥]/g, '>=')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrapText(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    if (!line) line = w;
    else if (line.length + 1 + w.length <= maxChars) line += ' ' + w;
    else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export function buildSamplePdfBlob(category: string): Blob {
  const key = category in SAMPLE_REPORTS ? category : 'blood_test';
  const spec = SAMPLE_REPORTS[key];

  const ops: string[] = [];
  let y = 740;

  // Header accent bar
  ops.push('0.059 0.463 0.431 rg 42 732 528 32 re f');
  ops.push(`BT /F2 13 Tf 1 1 1 rg 52 744 Td (${pdfEscape(spec.title)}) Tj ET`);
  y = 716;
  ops.push(`BT /F1 8.5 Tf 0.39 0.45 0.55 rg 44 ${y} Td (${pdfEscape(spec.subtitle)}) Tj ET`);
  y -= 22;

  // Patient block background
  const boxH = spec.patient.length * 16 + 10;
  ops.push(`0.97 0.98 0.99 rg 42 ${y - boxH + 10} 528 ${boxH} re f`);
  ops.push(`0.8 0.84 0.88 RG 0.6 w 42 ${y - boxH + 10} 528 ${boxH} re S`);
  for (const [left, right] of spec.patient) {
    ops.push(
      `BT /F2 8.8 Tf 0.12 0.16 0.23 rg 52 ${y - 4} Td (${pdfEscape(left)}) Tj 228 0 Td /F1 8.8 Tf (${pdfEscape(right)}) Tj ET`
    );
    y -= 16;
  }
  y -= 20;

  // Table headers
  const headers = spec.table_headers.filter(Boolean);
  const cols =
    headers.length === 3
      ? [44, 180, 485]
      : [44, 210, 300, 365, 485];

  ops.push(`0.059 0.463 0.431 rg 42 ${y - 5} 528 19 re f`);
  {
    const parts = headers.map((h, idx) => {
      if (idx === 0) return `${cols[0]} ${y + 1} Td (${pdfEscape(h)}) Tj`;
      const dx = (cols[idx] ?? 44) - (cols[idx - 1] ?? 44);
      return `${dx} 0 Td (${pdfEscape(h)}) Tj`;
    });
    ops.push(`BT /F2 8.5 Tf 1 1 1 rg ${parts.join(' ')} ET`);
  }
  y -= 20;

  // Table rows
  spec.rows.forEach((row, rIdx) => {
    if (rIdx % 2 === 1) {
      ops.push(`0.97 0.98 0.99 rg 42 ${y - 5} 528 17 re f`);
    }
    const sliced = row.slice(0, headers.length);
    const maxLen = headers.length === 3 ? 66 : 28;
    const parts = sliced.map((cell, idx) => {
      const txt = cell.length > maxLen && idx === 1 ? cell.slice(0, maxLen - 2) + '..' : cell;
      if (idx === 0) return `${cols[0]} ${y} Td (${pdfEscape(txt)}) Tj`;
      const dx = (cols[idx] ?? 44) - (cols[idx - 1] ?? 44);
      return `${dx} 0 Td (${pdfEscape(txt)}) Tj`;
    });
    ops.push(`BT /F1 8.5 Tf 0.12 0.16 0.23 rg ${parts.join(' ')} ET`);
    y -= 17;
  });

  // Preserve full text of long table observations invisibly? Actually wrap them cleanly in narrative!
  y -= 16;
  ops.push('0.8 0.84 0.88 RG 0.5 w 42 ' + (y + 8) + ' m 570 ' + (y + 8) + ' l S');
  y -= 6;

  for (const para of spec.narrative) {
    const lines = wrapText(para, 94);
    for (const line of lines) {
      if (y < 60) break;
      ops.push(`BT /F1 9 Tf 0.12 0.16 0.23 rg 44 ${y} Td (${pdfEscape(line)}) Tj ET`);
      y -= 13;
    }
    y -= 6;
  }

  ops.push(
    'BT /F1 7.8 Tf 0.45 0.5 0.58 rg 44 38 Td (Disclaimer: Synthetic sample medical report generated by CareLens AI for software testing only.) Tj ET'
  );

  const contentStream = ops.join('\n');
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj;
  }
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (const off of offsets) {
    pdf += `${String(off).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) bytes[i] = pdf.charCodeAt(i) & 0xff;
  return new Blob([bytes], { type: 'application/pdf' });
}
