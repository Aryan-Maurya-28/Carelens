import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Brain,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Droplets,
  FileText,
  FileUp,
  HeartPulse,
  MessageSquare,
  ScanLine,
  Send,
  ShieldAlert,
  Sparkles,
  Stethoscope,
  TestTube2,
} from 'lucide-react';
import { api } from '../api';
import type {
  DiseaseId,
  PdfAiStatus,
  PdfAnalyzeResponse,
  PdfCategoryInfo,
  PdfPredictionResult,
} from '../types';
import { RiskGauge } from './RiskGauge';
import { ShapChart } from './ShapChart';

interface PdfUploadPageProps {
  onSaved: () => void;
  onOpenInLab: (diseaseId: DiseaseId, features: Record<string, number>, label: string) => void;
  onPdfAnalyzed?: (analysis: PdfAnalyzeResponse | null) => void;
  onOpenSettings?: () => void;
}

const CAT_ICON: Record<string, React.ReactNode> = {
  auto: <Sparkles className="w-4 h-4" />,
  blood_test: <TestTube2 className="w-4 h-4" />,
  xray_report: <ScanLine className="w-4 h-4" />,
  cardiac_ecg: <HeartPulse className="w-4 h-4" />,
  renal_urinalysis: <Droplets className="w-4 h-4" />,
  diabetes_panel: <Activity className="w-4 h-4" />,
  general_checkup: <ClipboardCheck className="w-4 h-4" />,
};

export const PdfUploadPage: React.FC<PdfUploadPageProps> = ({
  onSaved,
  onOpenInLab,
  onPdfAnalyzed,
  onOpenSettings,
}) => {
  const [categories, setCategories] = useState<PdfCategoryInfo[]>([]);
  const [sampleCats, setSampleCats] = useState<string[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('auto');
  const [file, setFile] = useState<File | null>(null);
  const [patientLabel, setPatientLabel] = useState('');
  const [saveToHistory, setSaveToHistory] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<PdfAnalyzeResponse | null>(null);
  const [expandedShap, setExpandedShap] = useState<DiseaseId | null>(null);
  const [expandedInputs, setExpandedInputs] = useState<DiseaseId | null>(null);
  const [showRawText, setShowRawText] = useState(false);
  const [showReasoning, setShowReasoning] = useState(false);
  const [aiStatus, setAiStatus] = useState<PdfAiStatus | null>(null);
  const [useAi, setUseAi] = useState(true);
  const [conversationState, setConversationState] = useState<Record<string, unknown>[] | null>(null);
  const [followupQ, setFollowupQ] = useState('');
  const [followupLoading, setFollowupLoading] = useState(false);
  const [followupHistory, setFollowupHistory] = useState<
    { q: string; a: string; reasoning: string }[]
  >([]);
  const [followupError, setFollowupError] = useState<string | null>(null);
  const [pasteMode, setPasteMode] = useState(false);
  const [pastedText, setPastedText] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api
      .pdfCategories()
      .then((res) => {
        setCategories(res.categories);
        setSampleCats(res.sample_categories);
        if (res.ai) {
          setAiStatus(res.ai);
          setUseAi(res.ai.enabled);
        }
      })
      .catch(() => {
        // leave empty if backend unreachable
      });
  }, []);

  const handleFilePick = (picked: File | undefined) => {
    if (!picked) return;
    if (!picked.name.toLowerCase().endsWith('.pdf')) {
      setError('Please select a valid .pdf medical report file.');
      return;
    }
    setFile(picked);
    setError(null);
    if (!patientLabel.trim()) {
      setPatientLabel(picked.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' '));
    }
  };

  const runAnalysis = async (targetFile: File, targetCat: string, label: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.analyzePdf(
        targetFile,
        targetCat,
        label.trim() || targetFile.name.replace(/\.pdf$/i, ''),
        saveToHistory,
        useAi
      );
      setAnalysis(res);
      onPdfAnalyzed?.(res);
      setConversationState(res.conversation_state ?? null);
      setFollowupHistory([]);
      setFollowupError(null);
      setExpandedShap(res.predictions[0]?.disease_id ?? null);
      if (saveToHistory) onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to analyze PDF report.');
    } finally {
      setLoading(false);
    }
  };

  const handleFollowupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!conversationState || !followupQ.trim()) return;
    const question = followupQ.trim();
    setFollowupLoading(true);
    setFollowupError(null);
    try {
      const res = await api.pdfFollowup(conversationState, question);
      setConversationState(res.conversation_state);
      setFollowupHistory((prev) => [
        ...prev,
        { q: question, a: res.answer, reasoning: res.reasoning_preview },
      ]);
      setFollowupQ('');
    } catch (err) {
      setFollowupError(err instanceof Error ? err.message : 'AI follow-up failed.');
    } finally {
      setFollowupLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pasteMode) {
      if (!pastedText.trim()) {
        setError('Please paste medical report text first.');
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const res = await api.analyzePastedText(
          pastedText,
          selectedCategory,
          patientLabel.trim() || 'Pasted Report',
          saveToHistory,
          useAi
        );
        setAnalysis(res);
        onPdfAnalyzed?.(res);
        setConversationState(res.conversation_state ?? null);
        setFollowupHistory([]);
        setFollowupError(null);
        setExpandedShap(res.predictions[0]?.disease_id ?? null);
        if (saveToHistory) onSaved();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to analyze report text.');
      } finally {
        setLoading(false);
      }
      return;
    }
    if (!file) {
      setError('Please upload a PDF report first or click a sample report below.');
      return;
    }
    await runAnalysis(file, selectedCategory, patientLabel);
  };

  const testWithSample = async (catId: string) => {
    setError(null);
    setLoading(true);
    try {
      const blob = await api.samplePdfBlob(catId);
      const sampleFile = new File([blob], `sample_${catId}_report.pdf`, {
        type: 'application/pdf',
      });
      setFile(sampleFile);
      setSelectedCategory(catId);
      const niceName = categories.find((c) => c.id === catId)?.short_name ?? catId;
      const lbl = `Sample ${niceName} Report`;
      setPatientLabel(lbl);
      await runAnalysis(sampleFile, catId, lbl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load sample PDF.');
      setLoading(false);
    }
  };

  const statusBadgeStyle = (status: string): React.CSSProperties => {
    switch (status) {
      case 'High':
      case 'Critical':
        return { color: 'var(--soft-danger-text)' };
      case 'detected':
        return { color: 'var(--soft-orange-text)' };
      case 'Low':
      case 'Flagged':
      case 'Moderate':
        return { color: 'var(--soft-amber-text)' };
      case 'Normal':
      case 'ruled_out':
        return { color: 'var(--soft-green-text)' };
      default:
        return { color: 'var(--soft-muted)' };
    }
  };

  return (
    <div className="space-y-7">
      {/* Header & Upload Form */}
      <section className="surface space-y-5">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <div className="soft-pill stat--accent">
              <FileUp className="w-3.5 h-3.5" />
              Automated Report Parsing &amp; Multi-Panel Diagnosis
            </div>
            <h1 className="text-xl md:text-2xl font-bold text-[#1F2937]">
              Upload Medical Report PDF
            </h1>
            <p className="text-sm muted">
              Upload a blood test PDF, chest X-ray radiology report, ECG stress test, urinalysis,
              HbA1c report, or full health checkup. CareLens AI automatically extracts clinical
              values and imaging findings, then runs disease risk assessment and health diagnosis.
            </p>
          </div>
        </div>

        {/* Category selector grid */}
        <fieldset className="space-y-3">
          <legend className="text-xs font-bold uppercase tracking-wider muted">
            1. Select Report Category
          </legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            {categories.map((cat) => {
              const active = selectedCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCategory(cat.id)}
                  aria-pressed={active}
                  className={`text-left rounded-xl p-3.5 transition cursor-pointer flex flex-col gap-1 border ${
                    active
                      ? 'well border-[#2563EB]/45 ring-2 ring-[#2563EB]/40'
                      : 'surface border-transparent hover:translate-y-[-1px]'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className={active ? 'stat--accent' : 'muted'}>
                      {CAT_ICON[cat.id] ?? <FileText className="w-4 h-4" />}
                    </span>
                    <span className="text-xs font-bold text-[#1F2937]">{cat.short_name}</span>
                  </div>
                  <p className="text-[11px] muted line-clamp-2">{cat.description}</p>
                </button>
              );
            })}
          </div>
        </fieldset>

        {/* Drop zone + Patient options */}
        <form onSubmit={handleSubmit} className="space-y-4">
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPasteMode(false)}
                className={`button text-xs py-1.5 px-3 ${!pasteMode ? 'button-primary' : 'button-neutral'}`}
              >
                Upload PDF File
              </button>
              <button
                type="button"
                onClick={() => setPasteMode(true)}
                className={`button text-xs py-1.5 px-3 ${pasteMode ? 'button-primary' : 'button-neutral'}`}
              >
                Paste Report Text
              </button>
            </div>

          {pasteMode ? (
            <div className="well p-4 space-y-2">
              <label htmlFor="pdf-paste-input" className="block text-xs font-semibold text-[#1F2937]">
                Paste raw lab, radiology, ECG, or discharge report text
              </label>
              <textarea
                id="pdf-paste-input"
                rows={6}
                placeholder="e.g., Age: 58 years, Sex: Male, BP: 146/92 mmHg, Fasting Glucose: 144 mg/dL, HbA1c: 6.9%, Total Cholesterol: 258 mg/dL, Serum Creatinine: 1.7 mg/dL, Hemoglobin: 11.2 g/dL, No pneumothorax."
                value={pastedText}
                onChange={(e) => setPastedText(e.target.value)}
                className="clinical-input font-mono-num text-xs"
              />
            </div>
          ) : (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              handleFilePick(e.dataTransfer.files?.[0]);
            }}
            className={`well p-6 md:p-8 text-center transition border-2 border-dashed ${
              dragging
                ? 'border-[#2563EB] ring-2 ring-[#2563EB]/30'
                : file
                ? 'border-[#22C55E]'
                : 'border-[#94A3B8]/50'
            }`}
          >
            <input
              ref={inputRef}
              id="pdf-file-input"
              type="file"
              accept=".pdf,application/pdf"
              className="visually-hidden"
              onChange={(e) => handleFilePick(e.target.files?.[0])}
            />
            <div className="soft-icon-badge h-12 w-12 stat--accent mx-auto mb-3">
              {file ? <FileText className="w-6 h-6 stat--up" /> : <FileUp className="w-6 h-6" />}
            </div>
            {file ? (
              <div className="space-y-1">
                <p className="text-sm font-bold text-[#1F2937]">{file.name}</p>
                <p className="text-xs muted font-mono-num">
                  {(file.size / 1024).toFixed(1)} KB · PDF ready for extraction
                </p>
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="text-xs font-semibold stat--accent hover:underline mt-1 cursor-pointer"
                >
                  Choose a different PDF
                </button>
              </div>
            ) : (
              <div className="space-y-1.5">
                <p className="text-sm font-bold text-[#1F2937]">
                  Drag &amp; drop a medical report PDF here
                </p>
                <p className="text-xs muted">
                  Supports text-based PDFs up to 10 MB (CBC, BMP, Lipid, ECG, X-Ray, Urinalysis, HbA1c, Discharge)
                </p>
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="button text-xs mt-2"
                >
                  <FileUp className="w-3.5 h-3.5" />
                  Browse PDF File
                </button>
              </div>
            )}
          </div>
          )}

          <div className="flex flex-col md:flex-row md:items-end gap-3 justify-between">
            <div className="flex-1 max-w-md">
              <label
                htmlFor="pdf-patient-label"
                className="block text-xs font-semibold text-[#1F2937] mb-1"
              >
                Patient / Case Label
              </label>
              <input
                id="pdf-patient-label"
                type="text"
                placeholder="e.g., Annual Checkup — R. Sharma"
                value={patientLabel}
                onChange={(e) => setPatientLabel(e.target.value)}
                className="clinical-input"
              />
            </div>

            <div className="flex flex-wrap items-center gap-4">
              {aiStatus?.enabled ? (
                <label className="soft-pill py-1.5 px-3 text-xs font-semibold stat--accent cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useAi}
                    onChange={(e) => setUseAi(e.target.checked)}
                    className="w-4 h-4 rounded accent-[#2563EB]"
                  />
                  <Brain className="w-3.5 h-3.5" />
                  <span>AI Reasoning Extraction</span>
                </label>
              ) : (
                onOpenSettings && (
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="soft-pill py-1.5 px-3 text-xs font-semibold muted hover:text-[#2563EB] cursor-pointer"
                  >
                    <Brain className="w-3.5 h-3.5" />
                    <span>Enable AI Reasoning</span>
                  </button>
                )
              )}

              <label className="inline-flex items-center gap-2 text-xs font-medium text-[#1F2937] cursor-pointer">
                <input
                  type="checkbox"
                  checked={saveToHistory}
                  onChange={(e) => setSaveToHistory(e.target.checked)}
                  className="w-4 h-4 rounded accent-[#2563EB]"
                />
                Save results to history
              </label>

              <button
                type="submit"
                disabled={loading || (pasteMode ? !pastedText.trim() : !file)}
                className="button button-primary text-sm"
              >
                <Stethoscope className="w-4 h-4" />
                {loading
                  ? useAi && aiStatus?.enabled
                    ? 'AI Reasoning & Diagnosing...'
                    : 'Extracting & Diagnosing...'
                  : 'Extract Data & Run Diagnosis'}
              </button>
            </div>
          </div>
        </form>

        {/* Quick-test Sample PDFs */}
        {sampleCats.length > 0 && (
          <div className="pt-4 border-t border-[#D1D9E6]/80 space-y-2.5">
            <div className="text-xs font-bold muted uppercase tracking-wide">
              Try with Built-In Sample Medical PDFs:
            </div>
            <div className="flex flex-wrap gap-2.5">
              {sampleCats.map((catId) => {
                const cat = categories.find((c) => c.id === catId);
                return (
                  <div
                    key={catId}
                    className="soft-pill p-0 overflow-hidden"
                  >
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => testWithSample(catId)}
                      className="px-3 py-2 text-xs font-semibold text-[#1F2937] hover:text-[#2563EB] transition cursor-pointer"
                    >
                      Test {cat?.short_name ?? catId}
                    </button>
                    <button
                      type="button"
                      onClick={() => void api.downloadSamplePdf(catId)}
                      aria-label={`Download sample ${cat?.short_name ?? catId} PDF`}
                      title={`Download sample ${cat?.short_name ?? catId} PDF`}
                      className="px-2.5 py-2 border-l border-[#D1D9E6] muted hover:text-[#2563EB] cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="well p-3.5 text-xs text-[#B91C1C] flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
      </section>

      {/* Analysis Results */}
      {analysis && (
        <div className="space-y-6">
          {/* Extracted Patient Details Profile Card */}
          {(() => {
            const pd = analysis.patient_details;
            const fields: { label: string; value: string }[] = [];
            if (pd?.name) fields.push({ label: 'Patient Name', value: pd.name });
            if (pd?.age_display) fields.push({ label: 'Age', value: pd.age_display });
            if (pd?.sex) fields.push({ label: 'Sex', value: pd.sex });
            if (pd?.patient_id) fields.push({ label: 'Patient ID / MRN', value: pd.patient_id });
            if (pd?.dob) fields.push({ label: 'Date of Birth', value: pd.dob });
            if (pd?.report_date) fields.push({ label: 'Report Date', value: pd.report_date });
            if (pd?.referred_by) fields.push({ label: 'Referred By', value: pd.referred_by });
            if (pd?.facility) fields.push({ label: 'Facility / Lab', value: pd.facility });
            if (pd?.study_type) fields.push({ label: 'Study / Panel', value: pd.study_type });
            if (pd?.blood_pressure) fields.push({ label: 'Blood Pressure', value: pd.blood_pressure });
            if (pd?.heart_rate) fields.push({ label: 'Heart Rate', value: pd.heart_rate });
            if (pd?.spo2) fields.push({ label: 'SpO₂', value: pd.spo2 });
            if (pd?.bmi) fields.push({ label: 'BMI', value: pd.bmi });
            if (pd?.height) fields.push({ label: 'Height', value: pd.height });
            if (pd?.weight) fields.push({ label: 'Weight', value: pd.weight });
            if (pd?.extras?.length) {
              for (const ex of pd.extras) fields.push(ex);
            }
            if (fields.length === 0 && !analysis.diagnosis.patient_summary) return null;
            return (
              <section className="surface space-y-3.5" aria-labelledby="patient-profile-heading">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 id="patient-profile-heading" className="text-sm sm:text-base font-bold text-[#1F2937]">
                      Extracted Patient Profile
                      {pd?.name ? ` — ${pd.name}` : ''}
                    </h2>
                    <p className="text-xs muted">
                      Automatically pulled from report metadata and reflected across all risk assessments below
                    </p>
                  </div>
                  {(pd?.age_display || pd?.sex) && (
                    <span className="soft-pill stat--accent text-xs">
                      {[pd?.age_display, pd?.sex].filter(Boolean).join(' · ')}
                    </span>
                  )}
                </div>
                {analysis.diagnosis.patient_summary && (
                  <p className="text-xs muted italic">{analysis.diagnosis.patient_summary}</p>
                )}
                {fields.length > 0 && (
                  <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
                    {fields.map((f) => (
                      <div key={`${f.label}-${f.value}`} className="well p-3 min-w-0">
                        <dt className="text-[10px] font-bold uppercase tracking-wider muted">
                          {f.label}
                        </dt>
                        <dd className="text-xs sm:text-sm font-semibold text-[#1F2937] mt-0.5 break-words">
                          {f.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
              </section>
            );
          })()}

          {/* Integrated Health Diagnosis Summary Card */}
          <section className="surface space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs muted">
                  <span className="font-semibold text-[#1F2937]">{analysis.filename}</span>
                  <span>·</span>
                  <span>{analysis.page_count} page(s)</span>
                  <span>·</span>
                  <span>
                    Category:{' '}
                    <strong className="stat--accent">{analysis.effective_category_name}</strong>
                    {analysis.requested_category === 'auto' && ' (auto-detected)'}
                  </span>
                  {analysis.ai_used && (
                    <>
                      <span>·</span>
                      <span className="soft-pill stat--accent text-[10px]">
                        <Brain className="w-3 h-3" />
                        AI Extracted ({analysis.ai_model})
                      </span>
                    </>
                  )}
                </div>
                <h2 className="text-lg font-bold text-[#1F2937]">
                  Integrated Health Diagnosis &amp; Risk Summary
                  {analysis.patient_details?.name ? (
                    <span className="block sm:inline sm:ml-2 text-sm font-semibold stat--accent">
                      ({analysis.patient_details.name}
                      {analysis.patient_details.age_display || analysis.patient_details.sex
                        ? ` · ${[analysis.patient_details.age_display, analysis.patient_details.sex].filter(Boolean).join(', ')}`
                        : ''}
                      )
                    </span>
                  ) : null}
                </h2>
              </div>
              <span
                className="soft-pill px-3.5 py-1.5 text-xs font-bold uppercase tracking-wide"
                style={{
                  color:
                    analysis.diagnosis.overall_priority === 'Low'
                      ? 'var(--soft-green-text)'
                      : analysis.diagnosis.overall_priority === 'Critical'
                      ? 'var(--soft-danger-text)'
                      : 'var(--soft-orange-text)',
                }}
              >
                {analysis.diagnosis.overall_priority} Priority
              </span>
            </div>

            {analysis.ai_warning && (
              <div className="well p-3 text-xs stat--warn">
                {analysis.ai_warning}
              </div>
            )}

            <p className="well text-sm text-[#1F2937] leading-relaxed p-4">
              {analysis.diagnosis.summary}
            </p>

            {analysis.diagnosis.doctor_questions && analysis.diagnosis.doctor_questions.length > 0 && (
              <div className="well p-4 space-y-1.5">
                <h3 className="text-xs font-bold uppercase tracking-wider stat--accent">
                  Suggested Questions to Ask Your Doctor
                </h3>
                <ul className="list-disc pl-5 text-xs text-[#1F2937] space-y-1">
                  {analysis.diagnosis.doctor_questions.map((q) => (
                    <li key={q}>{q}</li>
                  ))}
                </ul>
              </div>
            )}

            {analysis.ai_reasoning_preview && (
              <div className="well p-0 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowReasoning((s) => !s)}
                  className="w-full px-4 py-2.5 text-left text-xs font-semibold text-[#1F2937] flex items-center justify-between cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Brain className="w-3.5 h-3.5 stat--accent" />
                    AI Reasoning Trace ({analysis.ai_model})
                  </span>
                  <span className="stat--accent">{showReasoning ? 'Hide' : 'Show'}</span>
                </button>
                {showReasoning && (
                  <pre className="p-4 text-[11px] leading-relaxed font-mono-num bg-[#1F2937] text-[#F0F4F8] whitespace-pre-wrap overflow-x-auto max-h-64">
                    {analysis.ai_reasoning_preview}
                  </pre>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 text-xs">
              <div className="well p-4">
                <div className="muted font-medium">Biomarkers Extracted</div>
                <div className="text-2xl font-bold font-mono-num text-[#1F2937] mt-1">
                  {analysis.extracted_count}
                </div>
                <div className="muted mt-0.5">
                  {analysis.diagnosis.abnormal_marker_count} flagged / abnormal
                </div>
              </div>
              <div className="well p-4">
                <div className="muted font-medium">Imaging / Clinical Findings</div>
                <div className="text-2xl font-bold font-mono-num text-[#1F2937] mt-1">
                  {analysis.diagnosis.positive_finding_count}
                </div>
                <div className="muted mt-0.5">
                  {analysis.clinical_findings.filter((f) => f.status === 'ruled_out').length} explicitly ruled out
                </div>
              </div>
              <div className="well p-4">
                <div className="muted font-medium">Panels Assessed</div>
                <div className="text-2xl font-bold font-mono-num stat--accent mt-1">
                  {analysis.predictions.length}
                </div>
                <div className="muted mt-0.5">
                  {analysis.predictions.map((p) => p.disease_name.split(' ')[0]).join(' · ')}
                </div>
              </div>
            </div>

            <div className="space-y-2 pt-2 border-t border-[#D1D9E6]/80">
              <h3 className="text-xs font-bold uppercase tracking-wider muted">
                Recommended Clinical Follow-Up
              </h3>
              <ul className="space-y-1.5 text-xs text-[#1F2937] list-disc pl-5">
                {analysis.diagnosis.recommended_actions.map((act) => (
                  <li key={act}>{act}</li>
                ))}
              </ul>
            </div>

            <aside className="well px-4 py-3 flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 stat--warn shrink-0 mt-0.5" />
              <p className="text-[11px] text-[#1F2937] leading-relaxed">
                {analysis.disclaimer} Always verify auto-extracted values against the original PDF.
              </p>
            </aside>
          </section>

          {/* Detected Radiology / Narrative Findings */}
          {analysis.clinical_findings.length > 0 && (
            <section className="surface space-y-3">
              <h2 className="text-sm font-bold text-[#1F2937]">
                Extracted Imaging &amp; Clinical Findings (Negation-Aware)
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {analysis.clinical_findings.map((f) => (
                  <div
                    key={f.id}
                    className="well p-4 space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {f.status === 'detected' ? (
                          <AlertTriangle className="w-4 h-4 stat--warn shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-4 h-4 stat--up shrink-0" />
                        )}
                        <span className="text-xs font-bold text-[#1F2937]">{f.label}</span>
                      </div>
                      <span
                        className="soft-pill text-[10px] uppercase"
                        style={statusBadgeStyle(f.status === 'detected' ? f.severity : 'ruled_out')}
                      >
                        {f.status === 'detected' ? f.severity : 'Absent / Clear'}
                      </span>
                    </div>
                    <p className="text-[11px] muted italic">&ldquo;{f.evidence}&rdquo;</p>
                    <p className="text-[11px] text-[#1F2937]">{f.recommendation}</p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* ML Disease Risk Predictions */}
          <section className="space-y-3.5">
            <h2 className="text-sm font-bold text-[#1F2937]">
              ML Disease Risk Assessments from Extracted Report Data
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5">
              {analysis.predictions.map((pred: PdfPredictionResult) => (
                <div
                  key={pred.disease_id}
                  className="surface flex flex-col justify-between gap-4 min-w-0"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2 mb-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-[#1F2937]">{pred.disease_name}</h3>
                        <p className="text-xs font-semibold stat--accent break-words mt-0.5">
                          <span className="muted font-medium">Patient: </span>
                          {pred.patient_label}
                        </p>
                        <p className="text-[11px] muted">{pred.model_name}</p>
                      </div>
                      <span
                        className="soft-pill font-mono-num text-[10px] shrink-0"
                        style={{
                          color:
                            pred.coverage.coverage_pct >= 65
                              ? 'var(--soft-green-text)'
                              : pred.coverage.coverage_pct >= 35
                              ? 'var(--soft-amber-text)'
                              : 'var(--soft-danger-text)',
                        }}
                      >
                        {pred.coverage.matched_count}/{pred.coverage.total_features} fetched
                      </span>
                    </div>

                    <RiskGauge
                      probabilityPct={pred.probability_pct}
                      riskTier={pred.risk_tier}
                      riskColor={pred.risk_color}
                      compact
                    />

                    <div className="mt-3 pt-3 border-t border-[#D1D9E6]/80 text-[11px] space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[#1F2937]">
                          Data coverage: {pred.coverage.coverage_pct}%
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedInputs((cur) => (cur === pred.disease_id ? null : pred.disease_id))
                          }
                          className="font-semibold stat--accent hover:underline cursor-pointer"
                        >
                          {expandedInputs === pred.disease_id ? 'Hide inputs' : 'See inputs'}
                        </button>
                      </div>
                      <div
                        className={`meter ${pred.coverage.coverage_pct >= 65 ? '' : pred.coverage.coverage_pct >= 35 ? 'meter--blue' : 'meter--warn'}`}
                        style={{ ['--value' as string]: `${Math.round(pred.coverage.coverage_pct)}%` }}
                        aria-hidden="true"
                      />
                      <p className="muted">
                        {pred.coverage.defaulted_count > 0
                          ? pred.coverage.coverage_pct < 40
                            ? `Limited PDF data (${pred.coverage.defaulted_count} defaulted) — verify in Risk Lab for higher accuracy.`
                            : `Remaining ${pred.coverage.defaulted_count} unmentioned fields used cohort defaults.`
                          : 'All required model features extracted directly from PDF.'}
                      </p>
                      {expandedInputs === pred.disease_id && (
                        <div className="well p-2.5 space-y-1.5 mt-1.5">
                          <div>
                            <span className="font-bold" style={{ color: 'var(--soft-green-text)' }}>
                              From PDF ({pred.coverage.matched_labels.length}):{' '}
                            </span>
                            <span className="muted">
                              {pred.coverage.matched_labels.length > 0
                                ? pred.coverage.matched_labels.join(', ')
                                : 'None'}
                            </span>
                          </div>
                          {pred.coverage.defaulted_labels.length > 0 && (
                            <div>
                              <span className="font-bold" style={{ color: 'var(--soft-amber-text)' }}>
                                Cohort Default ({pred.coverage.defaulted_labels.length}):{' '}
                              </span>
                              <span className="muted">
                                {pred.coverage.defaulted_labels.join(', ')}
                              </span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedShap((cur) => (cur === pred.disease_id ? null : pred.disease_id))
                      }
                      className="button button-neutral text-xs py-2 w-full"
                    >
                      {expandedShap === pred.disease_id ? 'Hide SHAP Breakdown' : 'View SHAP Breakdown'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onOpenInLab(
                          pred.disease_id,
                          pred.features,
                          pred.patient_label || analysis.filename
                        )
                      }
                      className="button button-primary text-xs py-2 w-full"
                    >
                      Refine &amp; Simulate in Risk Lab
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {expandedShap &&
              analysis.predictions
                .filter((p) => p.disease_id === expandedShap)
                .map((p) => (
                  <div
                    key={p.disease_id}
                    className="surface space-y-2"
                  >
                    <h3 className="text-sm font-bold text-[#1F2937]">
                      {p.disease_name} — Exact SHAP Feature Contributions
                      <span className="block sm:inline sm:ml-2 text-xs font-semibold stat--accent">
                        (Patient: {p.patient_label})
                      </span>
                    </h3>
                    <ShapChart
                      contributions={p.contributions}
                      explanationSpace={p.explanation_space}
                      maxFeatures={8}
                    />
                  </div>
                ))}
          </section>

          {/* Extracted Biomarkers Table */}
          {analysis.extracted_biomarkers.length > 0 && (
            <section className="space-y-2.5">
              <h2 id="extracted-markers-caption" className="text-sm font-bold text-[#1F2937]">
                Extracted Biomarkers &amp; Source Audit Trail
              </h2>
              <div
                tabIndex={0}
                role="region"
                aria-labelledby="extracted-markers-caption"
                className="responsive-table-wrapper"
              >
                <table className="responsive-table">
                  <caption className="visually-hidden">
                    Biomarkers extracted from uploaded medical PDF
                  </caption>
                  <thead>
                    <tr>
                      <th>Biomarker</th>
                      <th>Extracted Value</th>
                      <th>Reference Range</th>
                      <th>Status</th>
                      <th>Source</th>
                      <th>Matched PDF Text</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analysis.extracted_biomarkers.map((row) => (
                      <tr key={row.feature}>
                        <th>{row.label}</th>
                        <td data-label="Value" className="font-mono-num font-bold">
                          {row.display_value}
                        </td>
                        <td data-label="Reference" className="muted">
                          {row.reference_range}
                        </td>
                        <td data-label="Status">
                          <span
                            className="soft-pill text-[11px]"
                            style={statusBadgeStyle(row.status)}
                          >
                            {row.status}
                          </span>
                        </td>
                        <td data-label="Extractor">
                          <span
                            className="soft-pill text-[10px] uppercase"
                            style={{ color: row.source === 'ai' ? '#2563EB' : '#4B5563' }}
                          >
                            {row.source === 'ai' ? 'AI' : 'Regex'}
                          </span>
                        </td>
                        <td data-label="Source" className="text-xs muted font-mono-num">
                          {row.snippet}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Follow-up reasoning Q&A (preserves unmodified reasoning_details) */}
          {conversationState && aiStatus?.enabled && (
            <section className="surface space-y-4">
              <div>
                <h2 className="text-sm font-bold text-[#1F2937] flex items-center gap-2">
                  <MessageSquare className="w-4 h-4 stat--accent" />
                  Ask Follow-Up Questions About This Report
                </h2>
                <p className="text-xs muted mt-0.5">
                  Continues reasoning directly from preserved model context (<code>reasoning_details</code>) via {aiStatus.model}.
                </p>
              </div>

              {followupHistory.length > 0 && (
                <div className="space-y-3">
                  {followupHistory.map((turn, i) => (
                    <div key={i} className="well space-y-2 p-4">
                      <div className="text-xs font-bold text-[#1F2937]">Q: {turn.q}</div>
                      <div className="text-xs text-[#1F2937] whitespace-pre-wrap leading-relaxed">
                        {turn.a}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {followupError && (
                <div role="alert" className="well p-3 text-xs text-[#B91C1C]">
                  {followupError}
                </div>
              )}

              <form onSubmit={handleFollowupSubmit} className="flex flex-col sm:flex-row gap-2.5">
                <label htmlFor="pdf-followup-input" className="visually-hidden">
                  Follow-up question about the uploaded report
                </label>
                <input
                  id="pdf-followup-input"
                  type="text"
                  placeholder="e.g., Are you sure about the kidney risk? Which lab value should I repeat first?"
                  value={followupQ}
                  onChange={(e) => setFollowupQ(e.target.value)}
                  className="clinical-input flex-1"
                />
                <button
                  type="submit"
                  disabled={followupLoading || !followupQ.trim()}
                  className="button button-primary text-xs shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                  {followupLoading ? 'Reasoning...' : 'Ask AI'}
                </button>
              </form>
            </section>
          )}

          {/* Raw text preview toggle */}
          <section className="surface p-0 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowRawText((s) => !s)}
              className="w-full px-5 py-3.5 text-left text-xs font-semibold text-[#1F2937] flex items-center justify-between cursor-pointer"
            >
              <span>Inspect Raw Extracted PDF Text</span>
              <span className="stat--accent">{showRawText ? 'Hide' : 'Show'}</span>
            </button>
            {showRawText && (
              <pre className="p-4 text-[11px] leading-relaxed font-mono-num bg-[#1F2937] text-[#F0F4F8] overflow-x-auto max-h-80">
                {analysis.raw_text_preview}
              </pre>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
