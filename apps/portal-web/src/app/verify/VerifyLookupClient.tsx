'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ShieldCheck, Search, ArrowRight, CheckCircle2, FileText, Pill, FileSpreadsheet, Send } from 'lucide-react';
import { SelectField } from '@/components/ui/select';
import { ClinicEzMark } from '@/components/ClinicEzLogo';

export type DocumentKindChoice = 'auto' | 'rx' | 'med-cert' | 'referral' | 'lab-report';

export const DOCUMENT_CATEGORY_OPTIONS: ReadonlyArray<{ value: DocumentKindChoice; label: string }> = [
  { value: 'auto', label: 'Auto-detect document type' },
  { value: 'rx', label: 'Electronic Prescription' },
  { value: 'med-cert', label: 'Medical Certificate' },
  { value: 'referral', label: 'Clinical Referral Letter' },
  { value: 'lab-report', label: 'Laboratory Report' },
];

export default function VerifyLookupClient({
  initialDocType = 'auto',
}: {
  initialDocType?: DocumentKindChoice;
} = {}) {
  const [query, setQuery] = useState('');
  const [docType, setDocType] = useState<DocumentKindChoice>(initialDocType);
  const [seal, setSeal] = useState('');
  const router = useRouter();

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedRef = query.trim();
    if (!trimmedRef) return;

    const cleanSig = seal.trim().replace(/^SEC-SHA256-/i, '');
    const sigParam = cleanSig ? `&sig=${encodeURIComponent(cleanSig)}` : '';
    const sigOnlyParam = cleanSig ? `?sig=${encodeURIComponent(cleanSig)}` : '';

    if (docType === 'auto') {
      router.push(`/verify?ref=${encodeURIComponent(trimmedRef)}${sigParam}`);
    } else if (docType === 'rx') {
      router.push(`/verify/rx/${encodeURIComponent(trimmedRef)}`);
    } else {
      router.push(`/verify/${encodeURIComponent(docType)}/${encodeURIComponent(trimmedRef)}${sigOnlyParam}`);
    }
  };

  return (
    <div className="min-h-screen bg-background text-foreground py-12 sm:py-16 px-4 sm:px-6 lg:px-8">
      <div className="max-w-2xl mx-auto space-y-8">
        {/* Brand Header */}
        <header className="text-center space-y-3">
          <div className="flex justify-center">
            <ClinicEzMark
              variant="squircle"
              data-testid="clinicez-brand-mark"
              className="h-14 w-14 shadow-md"
            />
          </div>
          <p className="text-xs font-bold uppercase tracking-widest text-primary">
            Clinic EZ
          </p>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
            Document Verification Portal
          </h1>
          <p className="text-sm text-muted-foreground max-w-lg mx-auto leading-relaxed">
            Verify the authenticity of Medical Certificates, Clinical Referral Letters, Electronic Prescriptions, and Laboratory Reports issued through Clinic EZ.
          </p>
        </header>

        {/* Verification Search Form */}
        <div className="bg-card border border-border rounded-3xl p-6 sm:p-8 shadow-sm space-y-6">
          <form onSubmit={handleSearch} className="space-y-5">
            {/* Document Type Selector */}
            <div className="space-y-1.5">
              <label htmlFor="doc-type-select" className="block text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Document Type
              </label>
              <SelectField
                id="doc-type-select"
                value={docType}
                onValueChange={(v) => setDocType(v as DocumentKindChoice)}
                size="md"
                className="bg-muted text-sm font-medium"
                options={DOCUMENT_CATEGORY_OPTIONS}
              />
            </div>

            {/* Document Reference Input */}
            <div className="space-y-1.5">
              <label htmlFor="search-input" className="block text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Document Reference Number
              </label>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <input
                    id="search-input"
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="e.g. MC-20261004-0001"
                    className="w-full pl-10 pr-4 py-3 bg-muted border border-input rounded-2xl text-sm font-mono text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary focus:bg-background transition-all"
                  />
                  <Search className="h-4 w-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2" />
                </div>
                <button
                  type="submit"
                  disabled={!query.trim()}
                  className="bg-primary hover:opacity-95 text-primary-foreground font-bold text-sm px-6 py-3 rounded-2xl transition-all shadow-sm inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                >
                  Verify
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Optional Verification Code */}
            {docType !== 'rx' && (
              <div className="space-y-1.5">
                <label htmlFor="seal-input" className="block text-xs font-semibold text-muted-foreground">
                  Verification Code <span className="font-normal">(Optional)</span>
                </label>
                <input
                  id="seal-input"
                  type="text"
                  value={seal}
                  onChange={(e) => setSeal(e.target.value)}
                  placeholder="e.g. 4FA8B19C30E2"
                  className="w-full py-2.5 px-3.5 bg-muted border border-input rounded-xl text-xs font-mono text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary focus:bg-background transition-all"
                />
                <p className="text-[11px] text-muted-foreground">
                  Only needed if a document reference number is shared across more than one clinic.
                </p>
              </div>
            )}

            <p className="text-xs text-muted-foreground leading-relaxed">
              Tip: You can also scan the QR code printed on the official clinic document using your phone camera.
            </p>
          </form>

          {/* Supported Document Types Grid */}
          <div className="border-t border-border pt-5 space-y-3">
            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground block">
              Supported Document Types
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setDocType('med-cert')}
                className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${
                  docType === 'med-cert' ? 'bg-primary/10 border-primary/30' : 'bg-muted border-border hover:bg-muted/80'
                }`}
              >
                <div className="flex items-center gap-2">
                  <FileText className="h-4 w-4 text-primary shrink-0" />
                  <span className="font-bold text-foreground text-xs">Medical Certificates</span>
                </div>
                <span className="text-muted-foreground text-[11px] font-mono mt-1 block">MC-YYYYMMDD-XXXX</span>
              </button>

              <button
                type="button"
                onClick={() => setDocType('referral')}
                className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${
                  docType === 'referral' ? 'bg-primary/10 border-primary/30' : 'bg-muted border-border hover:bg-muted/80'
                }`}
              >
                <div className="flex items-center gap-2">
                  <Send className="h-4 w-4 text-primary shrink-0" />
                  <span className="font-bold text-foreground text-xs">Clinical Referrals</span>
                </div>
                <span className="text-muted-foreground text-[11px] font-mono mt-1 block">REF-YYYYMMDD-XXXX</span>
              </button>

              <button
                type="button"
                onClick={() => setDocType('rx')}
                className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${
                  docType === 'rx' ? 'bg-primary/10 border-primary/30' : 'bg-muted border-border hover:bg-muted/80'
                }`}
              >
                <div className="flex items-center gap-2">
                  <Pill className="h-4 w-4 text-primary shrink-0" />
                  <span className="font-bold text-foreground text-xs">Electronic Prescriptions</span>
                </div>
                <span className="text-muted-foreground text-[11px] font-mono mt-1 block">RX-YYYYMMDD-XXXX</span>
              </button>

              <button
                type="button"
                onClick={() => setDocType('lab-report')}
                className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${
                  docType === 'lab-report' ? 'bg-primary/10 border-primary/30' : 'bg-muted border-border hover:bg-muted/80'
                }`}
              >
                <div className="flex items-center gap-2">
                  <FileSpreadsheet className="h-4 w-4 text-primary shrink-0" />
                  <span className="font-bold text-foreground text-xs">Laboratory Reports</span>
                </div>
                <span className="text-muted-foreground text-[11px] font-mono mt-1 block">ORD-YYYYMMDD-XXXX</span>
              </button>
            </div>
          </div>
        </div>

        {/* Trust & Privacy Indicators */}
        <div className="flex flex-col sm:flex-row items-center justify-center sm:justify-between gap-3 text-xs text-muted-foreground px-1">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-success shrink-0" />
            <span>Verified Clinic EZ Records</span>
          </div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-primary shrink-0" />
            <span>Patient Privacy Protected</span>
          </div>
        </div>
      </div>
    </div>
  );
}
