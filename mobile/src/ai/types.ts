export type AiConfidenceLevel = 'HIGH' | 'MEDIUM' | 'LOW';
export type AiDefectSeverity = 'MINOR' | 'MODERATE' | 'MAJOR';
export type AiPhotoQualityStatus = 'GOOD' | 'WARNING' | 'POOR';
export type AiMissingAnglePriority = 'REQUIRED' | 'RECOMMENDED';
export type AiDraftContextMode = 'LISTING' | 'INVENTORY';

export type AiApplicableField =
  | 'itemName'
  | 'title'
  | 'categoryId'
  | 'condition'
  | 'description'
  | 'courseCode'
  | 'courseName'
  | 'author'
  | 'priceVnd';

export interface AiDraftRequestPayload {
  mediaUrls: string[];
  contextMode?: AiDraftContextMode;
  sellerHint?: string;
  forceRefresh?: boolean;
}

export interface AiSuggestedFields {
  itemName: string | null;
  title: string | null;
  categoryId: string | null;
  categoryName: string | null;
  condition: string | null;
  description: string | null;
  courseCode: string | null;
  courseName: string | null;
  author: string | null;
  edition: string | null;
  suggestedPriceVnd: number | null;
  priceHintNote: string | null;
}

export interface AiFieldProvenance {
  confidence: AiConfidenceLevel;
  evidencePhotos: number[];
  source: string;
  note: string | null;
}

export interface AiBarcodeMatch {
  rawValue: string;
  format: string;
  isbn13: string | null;
  photoIndex: number;
  source: string;
  bookTitle: string | null;
  authors: string[];
  publisher: string | null;
  publishYear: string | null;
  matchedCourseCode: string | null;
  matchedCourseName: string | null;
}

export interface AiDetectedDefect {
  severity: AiDefectSeverity;
  area: string;
  description: string;
  photoIndex: number | null;
}

export interface AiPhotoQuality {
  photoIndex: number;
  mediaUrl: string;
  status: AiPhotoQualityStatus;
  sharpnessScore: number;
  brightnessScore: number;
  width: number;
  height: number;
  issues: string[];
  guidance: string | null;
}

export interface AiMissingAngle {
  code: string;
  label: string;
  reason: string;
  priority: AiMissingAnglePriority;
  retakePhotoIndex: number | null;
}

export interface AiListingDraftResponse {
  draftId: string;
  cached: boolean;
  modelUsed: string;
  latencyMs: number;
  detectedItemSummary: string;
  overallConfidence: AiConfidenceLevel;
  isTextbook: boolean;
  suggested: AiSuggestedFields;
  fieldMeta: Record<string, AiFieldProvenance>;
  barcodes: AiBarcodeMatch[];
  defects: AiDetectedDefect[];
  photoQuality: AiPhotoQuality[];
  missingAngles: AiMissingAngle[];
}

export interface AiApplyResult {
  appliedFields: AiApplicableField[];
  skippedFields: AiApplicableField[];
}

type RawRecord = Record<string, unknown>;

function asRecord(value: unknown): RawRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as RawRecord) : {};
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value.trim() : fallback;
}

function asNullableString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function asNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function asConfidence(value: unknown): AiConfidenceLevel {
  const upper = asString(value, 'MEDIUM').toUpperCase();
  if (upper === 'HIGH' || upper === 'MEDIUM' || upper === 'LOW') return upper;
  return 'MEDIUM';
}

function asSeverity(value: unknown): AiDefectSeverity {
  const upper = asString(value, 'MINOR').toUpperCase();
  if (upper === 'MINOR' || upper === 'MODERATE' || upper === 'MAJOR') return upper;
  return 'MINOR';
}

function asQualityStatus(value: unknown): AiPhotoQualityStatus {
  const upper = asString(value, 'GOOD').toUpperCase();
  if (upper === 'GOOD' || upper === 'WARNING' || upper === 'POOR') return upper;
  return 'GOOD';
}

function asPriority(value: unknown): AiMissingAnglePriority {
  const upper = asString(value, 'RECOMMENDED').toUpperCase();
  return upper === 'REQUIRED' ? 'REQUIRED' : 'RECOMMENDED';
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((item) => item.length > 0);
}

function asIntArray(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === 'number' && Number.isInteger(item) ? item : null))
    .filter((item): item is number => item !== null && item >= 0);
}

export function normalizeAiListingDraft(raw: unknown): AiListingDraftResponse {
  const rec = asRecord(raw);
  const sug = asRecord(rec.suggested);
  const rawMeta = asRecord(rec.fieldMeta);

  const fieldMeta: Record<string, AiFieldProvenance> = {};
  for (const [key, value] of Object.entries(rawMeta)) {
    const entry = asRecord(value);
    fieldMeta[key] = {
      confidence: asConfidence(entry.confidence),
      evidencePhotos: asIntArray(entry.evidencePhotos),
      source: asString(entry.source, 'VISION'),
      note: asNullableString(entry.note),
    };
  }

  const barcodes: AiBarcodeMatch[] = Array.isArray(rec.barcodes)
    ? rec.barcodes
        .map((item): AiBarcodeMatch | null => {
          const b = asRecord(item);
          const rawValue = asString(b.rawValue);
          if (!rawValue) return null;
          return {
            rawValue,
            format: asString(b.format, 'EAN_13'),
            isbn13: asNullableString(b.isbn13),
            photoIndex: Math.max(0, Math.floor(asNumber(b.photoIndex, 0))),
            source: asString(b.source, 'ZXING_BARCODE'),
            bookTitle: asNullableString(b.bookTitle),
            authors: asStringArray(b.authors),
            publisher: asNullableString(b.publisher),
            publishYear: asNullableString(b.publishYear),
            matchedCourseCode: asNullableString(b.matchedCourseCode),
            matchedCourseName: asNullableString(b.matchedCourseName),
          };
        })
        .filter((item): item is AiBarcodeMatch => item !== null)
    : [];

  const defects: AiDetectedDefect[] = Array.isArray(rec.defects)
    ? rec.defects
        .map((item): AiDetectedDefect | null => {
          const d = asRecord(item);
          const description = asString(d.description);
          if (!description) return null;
          return {
            severity: asSeverity(d.severity),
            area: asString(d.area, 'Tổng thể'),
            description,
            photoIndex: asNullableNumber(d.photoIndex),
          };
        })
        .filter((item): item is AiDetectedDefect => item !== null)
    : [];

  const photoQuality: AiPhotoQuality[] = Array.isArray(rec.photoQuality)
    ? rec.photoQuality.map((item, idx) => {
        const q = asRecord(item);
        return {
          photoIndex: Math.max(0, Math.floor(asNumber(q.photoIndex, idx))),
          mediaUrl: asString(q.mediaUrl),
          status: asQualityStatus(q.status),
          sharpnessScore: asNumber(q.sharpnessScore, 0),
          brightnessScore: asNumber(q.brightnessScore, 0),
          width: Math.max(0, Math.floor(asNumber(q.width, 0))),
          height: Math.max(0, Math.floor(asNumber(q.height, 0))),
          issues: asStringArray(q.issues),
          guidance: asNullableString(q.guidance),
        };
      })
    : [];

  const missingAngles: AiMissingAngle[] = Array.isArray(rec.missingAngles)
    ? rec.missingAngles
        .map((item, idx): AiMissingAngle | null => {
          const a = asRecord(item);
          const label = asString(a.label);
          const reason = asString(a.reason);
          if (!label || !reason) return null;
          return {
            code: asString(a.code, `ANGLE_${idx + 1}`),
            label,
            reason,
            priority: asPriority(a.priority),
            retakePhotoIndex: asNullableNumber(a.retakePhotoIndex),
          };
        })
        .filter((item): item is AiMissingAngle => item !== null)
    : [];

  const suggestedPriceRaw = asNullableNumber(sug.suggestedPriceVnd);

  return {
    draftId: asString(rec.draftId),
    cached: Boolean(rec.cached),
    modelUsed: asString(rec.modelUsed),
    latencyMs: Math.max(0, asNumber(rec.latencyMs, 0)),
    detectedItemSummary: asString(rec.detectedItemSummary, 'Đã nhận diện sản phẩm từ ảnh'),
    overallConfidence: asConfidence(rec.overallConfidence),
    isTextbook: Boolean(rec.isTextbook),
    suggested: {
      itemName: asNullableString(sug.itemName),
      title: asNullableString(sug.title),
      categoryId: asNullableString(sug.categoryId),
      categoryName: asNullableString(sug.categoryName),
      condition: asNullableString(sug.condition),
      description: asNullableString(sug.description),
      courseCode: asNullableString(sug.courseCode),
      courseName: asNullableString(sug.courseName),
      author: asNullableString(sug.author),
      edition: asNullableString(sug.edition),
      suggestedPriceVnd:
        suggestedPriceRaw !== null && suggestedPriceRaw > 0 ? Math.round(suggestedPriceRaw) : null,
      priceHintNote: asNullableString(sug.priceHintNote),
    },
    fieldMeta,
    barcodes,
    defects,
    photoQuality,
    missingAngles,
  };
}
