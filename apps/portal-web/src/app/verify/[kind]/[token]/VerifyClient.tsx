'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ShieldCheck,
  Building2,
  UserCheck,
  Calendar,
  FileText,
  Lock,
  Printer,
  Search,
  CheckCircle2,
  Copy,
  KeyRound,
  ArrowRight,
  HelpCircle,
} from 'lucide-react';
import Link from 'next/link';
import MarkdownText from '@/components/ui/MarkdownText';
import { ClinicEzMark } from '@/components/ClinicEzLogo';

export interface DocumentVerificationData {
  isVerified: boolean;
  documentType: string;
  documentNumber: string;
  facilityName: string;
  facilityAddress: string;
  patientMaskedName: string;
  doctorName: string;
  doctorPrcLicense: string;
  issueDate: string;
  status: string;
  securityDigest: string;
  verificationMessage: string;
  notes?: string | null;
  requiresSignatureSeal?: boolean;
  statusCode?: number;
}

export interface VerifyClientProps {
  token: string;
  kind?: string;
  data: DocumentVerificationData;
  initialSig?: string;
}

function getStatusBadgeClasses(status?: string): string {
  const normalized = (status || '').trim().toUpperCase();
  if (normalized === 'REVOKED' || normalized === 'CANCELLED') {
    return 'text-destructive bg-destructive/10 border-destructive/20';
  }
  if (normalized === 'EXPIRED' || normalized === 'DISPENSED') {
    return 'text-warning bg-warning/10 border-warning/25';
  }
  return 'text-success bg-success/10 border-success/20';
}

function formatStatusLabel(status?: string): string {
  const trimmed = (status || '').trim();
  if (!trimmed) return 'Valid';
  switch (trimmed.toUpperCase()) {
    case 'VALID':
      return 'Valid';
    case 'EXPIRED':
      return 'Expired';
    case 'REVOKED':
      return 'Revoked';
    case 'DISPENSED':
      return 'Dispensed';
    default:
      return trimmed;
  }
}

export default function VerifyClient({ token, kind, data, initialSig = '' }: VerifyClientProps) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [sealInput, setSealInput] = useState(initialSig);
  const [isSubmittingSeal, setIsSubmittingSeal] = useState(false);

  const displayReference = data.securityDigest || token;

  const handleCopy = () => {
    navigator.clipboard.writeText(displayReference);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handlePrint = () => {
    window.print();
  };

  const handleSealSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanSig = sealInput.trim().replace(/^SEC-SHA256-/i, '');
    if (!cleanSig) return;

    setIsSubmittingSeal(true);
    const targetUrl = kind
      ? `/verify/${encodeURIComponent(kind)}/${encodeURIComponent(token)}?sig=${encodeURIComponent(cleanSig)}`
      : `/verify?ref=${encodeURIComponent(token)}&sig=${encodeURIComponent(cleanSig)}`;
    router.push(targetUrl);
  };

  return (
    <div className="min-h-screen bg-background text-foreground py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-3xl mx-auto space-y-6">
        {/* Top Header */}
        <header className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-border pb-5">
          <div className="flex items-center gap-3.5">
            <ClinicEzMark
              variant="squircle"
              data-testid="clinicez-brand-mark"
              className="h-11 w-11 shrink-0 shadow-sm"
            />
            <div>
              <h1 className="text-xl font-bold tracking-tight text-foreground">
                Clinic EZ Document Verification
              </h1>
              <p className="text-xs text-muted-foreground">
                Official healthcare document verification portal
              </p>
            </div>
          </div>
          <Link
            href="/verify"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary bg-primary/10 hover:bg-primary/15 px-3.5 py-2 rounded-xl border border-primary/20 transition-colors shrink-0 print:hidden"
          >
            <Search className="h-3.5 w-3.5" />
            Verify Another Document
          </Link>
        </header>

        {/* Multi-Clinic Verification Code Disambiguation Box (HTTP 409) */}
        {data.requiresSignatureSeal && (
          <div className="bg-warning/10 border border-warning/30 rounded-2xl p-6 shadow-sm space-y-4">
            <div className="flex items-start gap-3.5">
              <HelpCircle className="w-6 h-6 text-warning shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h2 className="text-base font-bold text-foreground">
                  Verification Code Required
                </h2>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Document number <span className="font-mono font-bold text-foreground">{data.documentNumber}</span> matches records from more than one clinic. Please enter the verification code printed on the physical document to confirm the right record.
                </p>
              </div>
            </div>

            <form onSubmit={handleSealSubmit} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
              <div className="relative flex-1 w-full">
                <KeyRound className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={sealInput}
                  onChange={(e) => setSealInput(e.target.value)}
                  placeholder="e.g. A1B2C3D4"
                  className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-input text-xs font-mono bg-card text-foreground uppercase tracking-wider focus:ring-2 focus:ring-primary focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={!sealInput.trim() || isSubmittingSeal}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-primary text-primary-foreground font-bold text-xs shadow-sm hover:opacity-95 transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <span>Confirm Code</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </form>
          </div>
        )}

        {/* Verification Status Banner */}
        {data.isVerified ? (
          <div className="bg-success/10 border border-success/25 rounded-2xl p-6 shadow-sm">
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
              <div className="h-12 w-12 rounded-2xl bg-success flex items-center justify-center text-primary-foreground shrink-0 shadow-sm">
                <ShieldCheck className="h-7 w-7" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="inline-flex items-center gap-1.5 bg-success/15 text-success text-[11px] font-bold px-2.5 py-0.5 rounded-full mb-1.5 uppercase tracking-wide">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Officially Verified
                </div>
                <h2 className="text-lg font-extrabold text-foreground break-words">
                  {data.documentType}: {data.documentNumber}
                </h2>
                <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                  {data.verificationMessage}
                </p>
              </div>
            </div>
          </div>
        ) : !data.requiresSignatureSeal ? (
          <div className="bg-destructive/10 border border-destructive/25 rounded-2xl p-6 shadow-sm">
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
              <div className="h-12 w-12 rounded-2xl bg-destructive flex items-center justify-center text-primary-foreground shrink-0 shadow-sm">
                <Lock className="h-6 w-6" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="inline-flex items-center gap-1.5 bg-destructive/15 text-destructive text-[11px] font-bold px-2.5 py-0.5 rounded-full mb-1.5 uppercase tracking-wide">
                  Document Not Found
                </div>
                <h2 className="text-lg font-extrabold text-foreground break-words">
                  {data.documentType}: {data.documentNumber}
                </h2>
                <p className="text-xs text-destructive mt-1 leading-relaxed">
                  {data.verificationMessage}
                </p>
              </div>
            </div>
          </div>
        ) : null}

        {/* Verification Reference Box */}
        <div className="bg-card border border-border rounded-2xl p-4 sm:p-5 shadow-sm">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider block">
                Verification Reference
              </span>
              <span className="font-mono text-xs sm:text-sm font-semibold text-foreground break-all block">
                {displayReference}
              </span>
            </div>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground bg-muted hover:bg-muted/80 px-3 py-2 rounded-lg transition-colors shrink-0 cursor-pointer print:hidden"
            >
              <Copy className="h-3.5 w-3.5" />
              {copied ? 'Copied!' : 'Copy Reference'}
            </button>
          </div>
        </div>

        {/* Verified Document Details Card */}
        {data.isVerified && (
          <section className="bg-card border border-border rounded-2xl p-6 shadow-sm space-y-6">
            <h3 className="text-xs font-bold text-foreground uppercase tracking-wider flex items-center gap-2 border-b border-border pb-3">
              <FileText className="h-4 w-4 text-primary" />
              Document Details
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              {/* Issuing Clinic */}
              <div className="space-y-1.5">
                <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                  <Building2 className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  Issuing Clinic
                </span>
                <p className="text-sm font-bold text-foreground">{data.facilityName}</p>
                <p className="text-xs text-muted-foreground leading-relaxed">{data.facilityAddress}</p>
              </div>

              {/* Attending Physician */}
              <div className="space-y-1.5">
                <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                  <UserCheck className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  Attending Doctor
                </span>
                <p className="text-sm font-bold text-foreground">{data.doctorName || 'Attending Physician'}</p>
                <p className="text-xs text-muted-foreground">PRC License: {data.doctorPrcLicense || '—'}</p>
              </div>

              {/* Patient Name (Masked) */}
              <div className="space-y-1.5">
                <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                  <Lock className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  Patient
                </span>
                <p className="text-sm font-semibold text-foreground">
                  {!data.patientMaskedName || data.patientMaskedName === 'Prescription Bearer'
                    ? 'Protected for Privacy'
                    : data.patientMaskedName}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Name is hidden to protect patient privacy.
                </p>
              </div>

              {/* Date Issued & Status */}
              <div className="space-y-1.5">
                <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                  <Calendar className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  Date Issued
                </span>
                <p className="text-sm font-bold text-foreground">{data.issueDate}</p>
                <span
                  className={`inline-flex items-center text-xs font-semibold px-2.5 py-0.5 rounded-full border ${getStatusBadgeClasses(data.status)}`}
                >
                  {`Status: ${formatStatusLabel(data.status)}`}
                </span>
              </div>
            </div>

            {/* Clinical Notes */}
            {data.notes && (
              <div className="bg-muted border border-border rounded-xl p-4 text-xs text-foreground leading-relaxed">
                <span className="font-bold text-foreground block mb-1.5">Clinical Remarks:</span>
                <MarkdownText size="xs" compact>
                  {data.notes}
                </MarkdownText>
              </div>
            )}
          </section>
        )}

        {/* Legal & Regulatory Notice */}
        <div className="bg-primary/5 border border-primary/20 rounded-2xl p-4 text-xs text-foreground leading-relaxed flex items-start gap-3">
          <ShieldCheck className="h-5 w-5 text-primary shrink-0 mt-0.5" />
          <div>
            <span className="font-bold block text-foreground mb-0.5">Philippine Regulatory Compliance</span>
            Verified under Republic Act No. 8792 (Electronic Commerce Act of 2000), Republic Act No. 6675 (Generics Act of 1988), and Department of Health / FDA standards.
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-2 print:hidden">
          {data.isVerified ? (
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center justify-center gap-2 bg-primary hover:opacity-95 text-primary-foreground font-bold text-xs px-5 py-2.5 rounded-xl transition-colors shadow-sm cursor-pointer"
            >
              <Printer className="h-4 w-4" />
              Print Verification Record
            </button>
          ) : (
            <div />
          )}

          <Link
            href="/verify"
            className="inline-flex items-center justify-center gap-1.5 text-muted-foreground hover:text-foreground font-semibold text-xs px-4 py-2.5 rounded-xl border border-border hover:bg-muted transition-colors"
          >
            Check Another Reference
          </Link>
        </div>
      </div>
    </div>
  );
}
