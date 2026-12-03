using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.V1Sync.Api.Models;
using ClinicEz.V1Sync.Api.Services;
using ClinicEz.V1Sync.Api.Services.ConflictDiff;
using FluentAssertions;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;
using Xunit;

namespace ClinicEz.V1Sync.Tests;

[Collection("Pg17Integration")]
public sealed class ConflictDiffIntegrationTests : IClassFixture<Pg17TestFixture>
{
    private readonly Pg17TestFixture _fx;

    public ConflictDiffIntegrationTests(Pg17TestFixture fx)
    {
        _fx = fx;
    }

    private ConflictDiffService CreateService(bool allowBreakGlassClinicalNotes = false)
    {
        var cfg = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["V1Sync:AllowBreakGlassClinicalNotes"] = allowBreakGlassClinicalNotes ? "true" : "false"
            })
            .Build();

        IConflictDiffInspector[] inspectors =
        [
            new Track2PatientAccountConflictInspector(),
            new Track2PatientSocialHistoryConflictInspector(),
            new Track2PatientObstetricProfileConflictInspector(),
            new Track2PatientNcdQuestionnaireConflictInspector(),
            new Track1PatientConflictInspector(),
            new Track1PatientSocialHistoryConflictInspector(),
            new Track1PatientReproductiveHistoryConflictInspector(),
            new Track1NcdRiskAssessmentConflictInspector(),
            new Track1PatientVitalsConflictInspector()
        ];

        return new ConflictDiffService(
            _fx.Connections,
            _fx.Ledger,
            inspectors,
            cfg,
            NullLogger<ConflictDiffService>.Instance);
    }

    private async Task EnsureExtendedDiffTablesAsync()
    {
        await Pg17TestFixture.ExecuteSqlAsync(_fx.V1ConnectionString, """
            CREATE TABLE IF NOT EXISTS public."PersonalHistory" (
                id                     SERIAL PRIMARY KEY,
                "userId"               INT NOT NULL,
                "smokingStatus"        TEXT,
                "numberOfPacksPerYear" NUMERIC(8,2),
                "alcoholStatus"        TEXT,
                "numberOfBottlesPerDay" INT,
                "illicitDrugUse"       TEXT,
                "sexuallyActive"       TEXT,
                "createdAt"            TIMESTAMPTZ NOT NULL DEFAULT now(),
                "updatedAt"            TIMESTAMPTZ NOT NULL DEFAULT now(),
                "deletedAt"            TIMESTAMPTZ
            );

            CREATE TABLE IF NOT EXISTS public."VitalSign" (
                id                          SERIAL PRIMARY KEY,
                "userId"                    INT NOT NULL,
                "consultationTicketId"      INT,
                "dateTaken"                 TIMESTAMPTZ,
                height                      NUMERIC(6,2),
                weight                      NUMERIC(6,2),
                bmi                         NUMERIC(6,2),
                "bpSystolic"                INT,
                "bpDiastolic"               INT,
                "pulseRate"                 INT,
                temp                        NUMERIC(5,2),
                spo2                        NUMERIC(5,2),
                "respRate"                  INT,
                notes                       TEXT,
                "headCircumference"         NUMERIC(6,2),
                "hipCircumference"          NUMERIC(6,2),
                length                      NUMERIC(6,2),
                "limbCircumference"         NUMERIC(6,2),
                "midUpperArmCircumference"  NUMERIC(6,2),
                "skinfoldThickness"         NUMERIC(6,2),
                "visualAcuityLeft"          TEXT,
                "visualAcuityRight"         TEXT,
                "waistCircumference"        NUMERIC(6,2),
                "isActive"                  BOOLEAN NOT NULL DEFAULT TRUE,
                "deletedAt"                 TIMESTAMPTZ,
                "createdAt"                 TIMESTAMPTZ NOT NULL DEFAULT now(),
                "updatedAt"                 TIMESTAMPTZ NOT NULL DEFAULT now()
            );

            CREATE TABLE IF NOT EXISTS public."PreAssessmentNote" (
                id                 SERIAL PRIMARY KEY,
                "appointmentId"    INT NOT NULL,
                "clinicId"         INT NOT NULL,
                assessment         TEXT,
                "homeInstructions" TEXT,
                remarks            TEXT,
                "createdAt"        TIMESTAMPTZ NOT NULL DEFAULT now(),
                "updatedAt"        TIMESTAMPTZ NOT NULL DEFAULT now()
            );
            """);

        await Pg17TestFixture.ExecuteSqlAsync(_fx.ClinicConnectionString, """
            CREATE TABLE IF NOT EXISTS public."PatientSocialHistories" (
                "Id"                     UUID PRIMARY KEY,
                "PatientId"              UUID NOT NULL,
                "IsSmoker"               BOOLEAN NOT NULL DEFAULT FALSE,
                "SmokingPackYears"       NUMERIC(6,2),
                "SmokingStatus"          TEXT,
                "IsAlcoholDrinker"       BOOLEAN NOT NULL DEFAULT FALSE,
                "AlcoholBottlesPerDay"   INT,
                "AlcoholStatus"          TEXT,
                "UsesIllicitDrugs"       BOOLEAN NOT NULL DEFAULT FALSE,
                "IsSexuallyActive"       BOOLEAN NOT NULL DEFAULT FALSE,
                "IsPhysicallyActive"     BOOLEAN NOT NULL DEFAULT FALSE,
                "UsesFluorideToothpaste" BOOLEAN NOT NULL DEFAULT FALSE,
                "CreatedAt"              TIMESTAMPTZ NOT NULL DEFAULT now(),
                "CreatedBy"              TEXT,
                "UpdatedAt"              TIMESTAMPTZ NOT NULL DEFAULT now(),
                "UpdatedBy"              TEXT,
                "IsDeleted"              BOOLEAN NOT NULL DEFAULT FALSE,
                "TenantId"               TEXT NOT NULL,
                "ClinicId"               UUID NOT NULL
            );

            CREATE TABLE IF NOT EXISTS public."PatientVitals" (
                "Id"                         UUID PRIMARY KEY,
                "QueueItemId"                UUID,
                "ConsultationEncounterId"    UUID,
                "PatientId"                  UUID NOT NULL,
                "RecordedAt"                 TIMESTAMPTZ NOT NULL DEFAULT now(),
                "SystolicBp"                 INT,
                "DiastolicBp"                INT,
                "HeartRateBpm"               INT,
                "TemperatureCelsius"         NUMERIC(5,2),
                "RespiratoryRateBreathsPerMin" INT,
                "OxygenSaturationPercent"    NUMERIC(5,2),
                "HeightCm"                   NUMERIC(6,2),
                "WeightKg"                   NUMERIC(6,2),
                "Bmi"                        NUMERIC(6,2),
                "Notes"                      TEXT,
                "PreAssessmentNotes"         TEXT,
                "PreAssessmentRemarks"       TEXT,
                "HomeInstructions"           TEXT,
                "IsMeasuredRecumbent"        BOOLEAN NOT NULL DEFAULT FALSE,
                "RosCategory"                TEXT,
                "CreatedAt"                  TIMESTAMPTZ NOT NULL DEFAULT now(),
                "CreatedBy"                  TEXT,
                "UpdatedAt"                  TIMESTAMPTZ NOT NULL DEFAULT now(),
                "UpdatedBy"                  TEXT,
                "IsDeleted"                  BOOLEAN NOT NULL DEFAULT FALSE,
                "TenantId"                   TEXT NOT NULL,
                "ClinicId"                   UUID NOT NULL
            );
            """);

        await Pg17TestFixture.ExecuteSqlAsync(_fx.PatientConnectionString, """
            CREATE TABLE IF NOT EXISTS public.patient_social_histories (
                id                  UUID PRIMARY KEY,
                client_id           UUID NOT NULL,
                patient_id          UUID NOT NULL UNIQUE,
                smoking_status      TEXT,
                pack_years          NUMERIC(5,1),
                alcohol_use         TEXT,
                uses_substances     BOOLEAN NOT NULL DEFAULT FALSE,
                is_sexually_active  BOOLEAN,
                created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
                created_by          TEXT,
                updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
                updated_by          TEXT,
                is_deleted          BOOLEAN NOT NULL DEFAULT FALSE
            );
            """);
    }

    [Fact]
    public async Task Track2_PatientAccount_InspectsTier1Masked_DetectsHashDrift_LogsBreakGlassAudit_AndExportsZeroPhiReport()
    {
        await EnsureExtendedDiffTablesAsync();
        var service = CreateService();

        var binding = await _fx.Ledger.CreateBindingAsync(
            new CreateBindingRequest(SyncTrack.Track2Patient, "DiffInspectorTrack2", null, null, null, null, SyncCohortMode.Global),
            "test-admin");

        const int v1Uid = 9101;
        var v2Pid = DeterministicUuid.PatientAccountId(v1Uid);

        await using (var v1 = await _fx.Connections.OpenV1SourceAsync())
        await using (var cmd = new NpgsqlCommand("""
            INSERT INTO public."User" (
                id, "userId", "firstName", "lastName", "middleName", gender, dob,
                "civilStatus", "bloodType", mobile, email, "updatedAt"
            ) VALUES (
                @uid, 'auth0|9101', 'Maria', 'Santos', 'Cruz', 'FEMALE', '1992-07-19',
                'SINGLE', 'O_POSITIVE', '0917-555-0199', 'maria.santos@example.test', '2026-11-20T08:00:00Z'
            )
            ON CONFLICT (id) DO UPDATE SET
                "firstName" = EXCLUDED."firstName",
                "middleName" = EXCLUDED."middleName",
                mobile = EXCLUDED.mobile,
                email = EXCLUDED.email,
                "civilStatus" = EXCLUDED."civilStatus",
                "deletedAt" = NULL,
                "isActive" = true,
                "updatedAt" = EXCLUDED."updatedAt";
            """, v1))
        {
            cmd.Parameters.AddWithValue("uid", v1Uid);
            await cmd.ExecuteNonQueryAsync();
        }

        await _fx.Track2.ForceSyncEntityAsync(binding, "PatientAccount", v1Uid.ToString(), v2Pid, "seed", CancellationToken.None);

        // Edit v2: clear middle_name (V2_CLEARED_VALUE), fill alt_phone (V2_FILLED_EMPTY),
        // format-only change mobile (FORMAT_ONLY), modify civil_status & email (MODIFIED)
        await using (var v2 = await _fx.Connections.OpenPatientDbAsync())
        await using (var cmd = new NpgsqlCommand("""
            UPDATE public.patients
            SET middle_name = NULL,
                alt_phone = '0888123456',
                mobile = '09175550199',
                civil_status = 'Married',
                email = 'maria.new@example.test',
                updated_at = '2026-11-26T10:30:00Z'
            WHERE id = @id
            """, v2))
        {
            cmd.Parameters.AddWithValue("id", v2Pid);
            await cmd.ExecuteNonQueryAsync();
        }

        // Compute exact recorded hashes matching what sync engine records
        var v1Canonical = Track2PatientSyncEngine.BuildPatientCanonicalMap(
            "Maria", "Cruz", "Santos", null, "Female", new DateOnly(1992, 7, 19),
            null, "Single", "OPositive", null, null, "0917-555-0199", null, "maria.santos@example.test");
        var v2Canonical = Track2PatientSyncEngine.BuildPatientCanonicalMap(
            "Maria", null, "Santos", null, "Female", new DateOnly(1992, 7, 19),
            null, "Married", "OPositive", null, null, "09175550199", "0888123456", "maria.new@example.test");
        var recV1Hash = DeterministicUuid.ComputeCanonicalHash(v1Canonical);
        var recV2Hash = DeterministicUuid.ComputeCanonicalHash(v2Canonical);

        var runId = await _fx.Ledger.StartRunAsync(binding.Id, SyncRunMode.Incremental, 1, "test-admin");
        await _fx.Ledger.RecordConflictAsync(
            binding.Id, runId, "PatientAccount", v1Uid.ToString(), v2Pid,
            SyncConflictType.V2Modified,
            ["middle_name", "alt_phone", "mobile", "civil_status", "email"],
            CancellationToken.None, recV1Hash, recV2Hash);
        await _fx.Ledger.CompleteRunAsync(runId, new SyncRunSummary { Track = SyncTrack.Track2Patient, Mode = SyncRunMode.Incremental });

        var (conflicts, _) = await _fx.Ledger.ListConflictsAsync(binding.Id, SyncConflictStatus.Open);
        var conflict = conflicts.Should().ContainSingle(c => c.V1Id == v1Uid.ToString()).Subject;

        // 1. Tier 1 Zero-PHI Inspection (fresh hashes -> NOT stale)
        var tier1 = await service.GetConflictDetailAsync(
            conflict.Id, revealValues: false, reason: null, actor: "admin@clinicez.test", mfaVerified: false, CancellationToken.None);

        tier1.InspectorMode.Should().Be(ConflictInspectorMode.FieldDiff);
        tier1.IsStale.Should().BeFalse();
        tier1.HasV1HashDrift.Should().BeFalse();
        tier1.HasV2HashDrift.Should().BeFalse();
        tier1.V1RecordStatus.Should().Be(ConflictRecordStatus.Active);
        tier1.V2RecordStatus.Should().Be(ConflictRecordStatus.Active);
        tier1.V1UpdatedAtUtc.Should().Be(new DateTimeOffset(2026, 11, 20, 8, 0, 0, TimeSpan.Zero));
        tier1.V2UpdatedAtUtc.Should().Be(new DateTimeOffset(2026, 11, 26, 10, 30, 0, TimeSpan.Zero));
        tier1.ValuesRevealed.Should().BeFalse();

        tier1.Fields.Should().ContainSingle(f => f.FieldName == "middle_name" && f.Classification == FieldDiffClassification.V2ClearedValue);
        tier1.Fields.Should().ContainSingle(f => f.FieldName == "alt_phone" && f.Classification == FieldDiffClassification.V2FilledEmpty);
        tier1.Fields.Should().ContainSingle(f => f.FieldName == "mobile" && f.Classification == FieldDiffClassification.FormatOnly);
        tier1.Fields.Should().ContainSingle(f => f.FieldName == "email" && f.Classification == FieldDiffClassification.Modified);

        var civilField = tier1.Fields.Should().ContainSingle(f => f.FieldName == "civil_status").Subject;
        civilField.Classification.Should().Be(FieldDiffClassification.Modified);
        civilField.V1Preview.Should().Be("Single");
        civilField.V2Preview.Should().Be("Married");

        // Zero-PHI guarantee on Tier 1 JSON payload
        var tier1Json = JsonSerializer.Serialize(tier1);
        tier1Json.Should().NotContain("Maria");
        tier1Json.Should().NotContain("Santos");
        tier1Json.Should().NotContain("maria.santos@example.test");
        tier1Json.Should().NotContain("maria.new@example.test");
        tier1Json.Should().NotContain("0917-555-0199");
        tier1Json.Should().NotContain("0888123456");

        // 2. Tier 2 Break-Glass Reveal -> returns live values transiently & writes Zero-PHI audit event
        var tier2 = await service.GetConflictDetailAsync(
            conflict.Id, revealValues: true, reason: "Verifying patient email change before cutover",
            actor: "dpo.admin@clinicez.test", mfaVerified: true, CancellationToken.None);

        tier2.ValuesRevealed.Should().BeTrue();
        var emailField = tier2.Fields.Should().ContainSingle(f => f.FieldName == "email").Subject;
        emailField.V1Value.Should().Be("maria.santos@example.test");
        emailField.V2Value.Should().Be("maria.new@example.test");

        await using (var ledgerConn = await _fx.Connections.OpenSyncLedgerDbAsync())
        await using (var auditCmd = new NpgsqlCommand("""
            SELECT actor, details_json::text
            FROM sync_audit_logs
            WHERE binding_id = @bid AND action = 'CONFLICT_DIFF_VALUES_REVEALED'
            ORDER BY id DESC LIMIT 1
            """, ledgerConn))
        {
            auditCmd.Parameters.AddWithValue("bid", binding.Id);
            await using var r = await auditCmd.ExecuteReaderAsync();
            (await r.ReadAsync()).Should().BeTrue();
            r.GetString(0).Should().Be("dpo.admin@clinicez.test");
            var details = r.GetString(1);
            using (var doc = JsonDocument.Parse(details))
            {
                doc.RootElement.GetProperty("reason").GetString().Should().Be("Verifying patient email change before cutover");
                doc.RootElement.GetProperty("mfaVerified").GetBoolean().Should().BeTrue();
                doc.RootElement.GetProperty("clinicalNotesRedactedByPolicy").GetBoolean().Should().BeFalse();
            }
            details.Should().NotContain("maria.santos@example.test");
            details.Should().NotContain("maria.new@example.test");
            details.Should().NotContain("Maria");
        }

        // 3. Hash-drift detection: mutate live v2 row -> HasV2HashDrift = true, IsStale = true
        await using (var v2 = await _fx.Connections.OpenPatientDbAsync())
        await using (var cmd = new NpgsqlCommand("""UPDATE public.patients SET email = 'drifted.v2@example.test' WHERE id = @id""", v2))
        {
            cmd.Parameters.AddWithValue("id", v2Pid);
            await cmd.ExecuteNonQueryAsync();
        }

        var drifted = await service.GetConflictDetailAsync(
            conflict.Id, revealValues: false, reason: null, actor: "admin@clinicez.test", mfaVerified: false, CancellationToken.None);
        drifted.IsStale.Should().BeTrue();
        drifted.HasV2HashDrift.Should().BeTrue();
        drifted.HasV1HashDrift.Should().BeFalse();
        drifted.StaleReasons.Should().Contain(s => s.Contains("Clinic EZ v2 record changed", StringComparison.OrdinalIgnoreCase));

        // 4. Zero-PHI Conflict Review Report (JSON + CSV)
        var report = await service.BuildReviewReportAsync(binding.Id, SyncConflictStatus.Open, CancellationToken.None);
        report.TotalConflicts.Should().Be(1);
        report.Items.Should().ContainSingle();
        report.Items[0].IsStale.Should().BeTrue();
        report.Items[0].FieldClassifications.Should().Contain(fc => fc.FieldName == "email" && fc.Classification == FieldDiffClassification.Modified);

        var reportJson = JsonSerializer.Serialize(report);
        var reportCsv = ConflictDiffService.FormatReportCsv(report);
        reportJson.Should().NotContain("drifted.v2@example.test");
        reportJson.Should().NotContain("Maria");
        reportCsv.Should().NotContain("drifted.v2@example.test");
        reportCsv.Should().NotContain("Maria");
        reportCsv.Should().Contain("PatientAccount");
        reportCsv.Should().Contain("email:MODIFIED");
    }

    [Fact]
    public async Task Track1_Patient_PatientVitals_And_Track2_SocialHistory_InspectCorrectlyIncludingClinicalNoteRedactionAndDeletedEdgeCases()
    {
        await EnsureExtendedDiffTablesAsync();
        var service = CreateService(allowBreakGlassClinicalNotes: false);

        var v2ClinicId = Guid.NewGuid();
        var t1Binding = await _fx.Ledger.CreateBindingAsync(
            new CreateBindingRequest(SyncTrack.Track1Clinic, "DiffInspectorTrack1", 77, null, "tenant-diff-t1", v2ClinicId),
            "test-admin");
        var t2Binding = await _fx.Ledger.CreateBindingAsync(
            new CreateBindingRequest(SyncTrack.Track2Patient, "DiffInspectorTrack2Social", null, null, null, null, SyncCohortMode.Global),
            "test-admin");

        const int uid = 9201;
        var v2ClinicPatientId = DeterministicUuid.ClinicPatientId(v2ClinicId, uid);
        var v2VitalId = DeterministicUuid.SharedVitalsId(v2ClinicId, 501);
        var v2SocialId = DeterministicUuid.Create(DeterministicUuid.PatientNamespace, $"v1_social_user:{uid}");

        await using (var v1 = await _fx.Connections.OpenV1SourceAsync())
        await using (var cmd = new NpgsqlCommand("""
            INSERT INTO public."User" (id, "firstName", "lastName", gender, email, "isActive")
            VALUES (9201, 'Carlos', 'Reyes', 'MALE', 'carlos@example.test', true)
            ON CONFLICT (id) DO UPDATE SET "firstName" = 'Carlos', "deletedAt" = NULL, "isActive" = true;

            INSERT INTO public."ClinicPatient" (id, "clinicId", "patientId", "deletedAt")
            VALUES (9277, 77, 9201, NULL)
            ON CONFLICT (id) DO UPDATE SET "deletedAt" = NULL;

            INSERT INTO public."VitalSign" (id, "userId", "bpSystolic", "bpDiastolic", "pulseRate", temp, notes, "isActive")
            VALUES (501, 9201, 120, 80, 72, 36.60, 'V1 confidential clinical note text', true)
            ON CONFLICT (id) DO UPDATE SET "bpSystolic" = 120, notes = 'V1 confidential clinical note text', "deletedAt" = NULL, "isActive" = true;

            INSERT INTO public."PersonalHistory" (id, "userId", "smokingStatus", "numberOfPacksPerYear", "alcoholStatus", "illicitDrugUse", "sexuallyActive")
            VALUES (801, 9201, 'CURRENT', 5.0, 'OCCASIONAL', 'NO', 'YES')
            ON CONFLICT (id) DO UPDATE SET "smokingStatus" = 'CURRENT', "deletedAt" = NULL;
            """, v1))
        {
            await cmd.ExecuteNonQueryAsync();
        }

        await _fx.Track1.ForceSyncEntityAsync(t1Binding, "Patient", uid.ToString(), v2ClinicPatientId, "seed", CancellationToken.None);

        // Seed v2 PatientVitals & PatientSocialHistory rows with edits
        await using (var v2c = await _fx.Connections.OpenClinicDbAsync())
        await using (var cmd = new NpgsqlCommand("""
            UPDATE public."Patients"
            SET "CustomFields" = jsonb_set(COALESCE("CustomFields", '{}'::jsonb), '{student_id}', '"2026-V2-EDIT"'::jsonb)
            WHERE "Id" = @pid;

            INSERT INTO public."PatientVitals" (
                "Id", "PatientId", "RecordedAt", "SystolicBp", "DiastolicBp", "HeartRateBpm",
                "TemperatureCelsius", "Notes", "TenantId", "ClinicId"
            ) VALUES (
                @vid, @pid, now(), 138, 86, 72, 36.60, 'V2 sensitive physician assessment note', 'tenant-diff-t1', @cid
            ) ON CONFLICT ("Id") DO UPDATE SET "SystolicBp" = 138, "Notes" = 'V2 sensitive physician assessment note';
            """, v2c))
        {
            cmd.Parameters.AddWithValue("pid", v2ClinicPatientId);
            cmd.Parameters.AddWithValue("vid", v2VitalId);
            cmd.Parameters.AddWithValue("cid", v2ClinicId);
            await cmd.ExecuteNonQueryAsync();
        }

        await using (var v2p = await _fx.Connections.OpenPatientDbAsync())
        await using (var cmd = new NpgsqlCommand("""
            INSERT INTO public.patient_social_histories (
                id, client_id, patient_id, smoking_status, pack_years, alcohol_use, uses_substances, is_sexually_active
            ) VALUES (
                @sid, @sid, @pid, 'FormerSmoker', 5.0, 'Never', false, true
            ) ON CONFLICT (patient_id) DO UPDATE SET smoking_status = 'FormerSmoker', alcohol_use = 'Never';
            """, v2p))
        {
            cmd.Parameters.AddWithValue("sid", v2SocialId);
            cmd.Parameters.AddWithValue("pid", DeterministicUuid.PatientAccountId(uid));
            await cmd.ExecuteNonQueryAsync();
        }

        var t1RunId = await _fx.Ledger.StartRunAsync(t1Binding.Id, SyncRunMode.Incremental, 1, "test-admin");
        await _fx.Ledger.RecordConflictAsync(t1Binding.Id, t1RunId, "Patient", uid.ToString(), v2ClinicPatientId, SyncConflictType.V2Modified, ["customFields"]);
        await _fx.Ledger.RecordConflictAsync(t1Binding.Id, t1RunId, "PatientVitals", "vital:501", v2VitalId, SyncConflictType.V2Modified, ["systolicBp", "diastolicBp", "notes"]);
        await _fx.Ledger.RecordConflictAsync(t1Binding.Id, t1RunId, "UnmappedEntityType", "999", Guid.NewGuid(), SyncConflictType.V2Modified, ["someField"]);
        await _fx.Ledger.CompleteRunAsync(t1RunId, new SyncRunSummary { Track = SyncTrack.Track1Clinic, Mode = SyncRunMode.Incremental });

        var t2RunId = await _fx.Ledger.StartRunAsync(t2Binding.Id, SyncRunMode.Incremental, 1, "test-admin");
        await _fx.Ledger.RecordConflictAsync(t2Binding.Id, t2RunId, "PatientSocialHistory", "801", v2SocialId, SyncConflictType.V2Modified, ["smoking_status", "alcohol_use"]);
        await _fx.Ledger.CompleteRunAsync(t2RunId, new SyncRunSummary { Track = SyncTrack.Track2Patient, Mode = SyncRunMode.Incremental });

        var (t1Conflicts, _) = await _fx.Ledger.ListConflictsAsync(t1Binding.Id, SyncConflictStatus.Open);
        var patientConflict = t1Conflicts.Single(c => c.EntityType == "Patient");
        var vitalsConflict = t1Conflicts.Single(c => c.EntityType == "PatientVitals");
        var unmappedConflict = t1Conflicts.Single(c => c.EntityType == "UnmappedEntityType");

        var (t2Conflicts, _) = await _fx.Ledger.ListConflictsAsync(t2Binding.Id, SyncConflictStatus.Open);
        var socialConflict = t2Conflicts.Single(c => c.EntityType == "PatientSocialHistory");

        // 1. Track 1 Patient includes structured JSON sub-field diff for customFields without leaking raw value in Tier 1
        var patientDetail = await service.GetConflictDetailAsync(
            patientConflict.Id, revealValues: false, reason: null, actor: "admin", mfaVerified: false, CancellationToken.None);
        var cfField = patientDetail.Fields.Should().ContainSingle(f => f.FieldName == "customFields").Subject;
        cfField.Classification.Should().Be(FieldDiffClassification.Modified);
        cfField.SubFieldDiffs.Should().NotBeNull();
        cfField.SubFieldDiffs!.Should().ContainSingle(sf => sf.Key == "student_id" && sf.Classification == FieldDiffClassification.V2FilledEmpty);
        JsonSerializer.Serialize(patientDetail).Should().NotContain("2026-V2-EDIT");

        // 2. Track 1 PatientVitals: measurements revealed on Tier 2 break-glass, but clinical notes remain redacted by policy!
        var vitalsBreakGlass = await service.GetConflictDetailAsync(
            vitalsConflict.Id, revealValues: true, reason: "Checking BP discrepancy during clinic onboarding",
            actor: "dpo@clinicez.test", mfaVerified: true, CancellationToken.None);
        vitalsBreakGlass.ClinicalNotesRedactedByPolicy.Should().BeTrue();
        var sbpField = vitalsBreakGlass.Fields.Should().ContainSingle(f => f.FieldName == "systolicBp").Subject;
        sbpField.V1Value.Should().Be("120");
        sbpField.V2Value.Should().Be("138");
        var noteField = vitalsBreakGlass.Fields.Should().ContainSingle(f => f.FieldName == "notes").Subject;
        noteField.V1Value.Should().BeNull();
        noteField.V2Value.Should().BeNull();
        noteField.V1Preview.Should().Contain("Clinical note");
        JsonSerializer.Serialize(vitalsBreakGlass).Should().NotContain("confidential clinical note");
        JsonSerializer.Serialize(vitalsBreakGlass).Should().NotContain("physician assessment note");

        // 3. Track 2 PatientSocialHistory shows safe enum diffs directly in Tier 1
        var socialDetail = await service.GetConflictDetailAsync(
            socialConflict.Id, revealValues: false, reason: null, actor: "admin", mfaVerified: false, CancellationToken.None);
        var smokeField = socialDetail.Fields.Should().ContainSingle(f => f.FieldName == "smoking_status").Subject;
        smokeField.V1Preview.Should().Be("CurrentSmoker");
        smokeField.V2Preview.Should().Be("FormerSmoker");
        smokeField.Classification.Should().Be(FieldDiffClassification.Modified);

        // 4. Unmapped entity falls back cleanly to METADATA_ONLY
        var unmappedDetail = await service.GetConflictDetailAsync(
            unmappedConflict.Id, revealValues: false, reason: null, actor: "admin", mfaVerified: false, CancellationToken.None);
        unmappedDetail.InspectorMode.Should().Be(ConflictInspectorMode.MetadataOnly);
        unmappedDetail.Note.Should().Contain("UnmappedEntityType");
        unmappedDetail.Fields.Should().ContainSingle(f => f.FieldName == "someField");

        // 5. Soft-deleted v1 edge case flags V1RecordStatus = SOFT_DELETED and IsStale = true on V2_MODIFIED
        await using (var v1 = await _fx.Connections.OpenV1SourceAsync())
        await using (var cmd = new NpgsqlCommand("""UPDATE public."User" SET "deletedAt" = now(), "isActive" = false WHERE id = 9201""", v1))
        {
            await cmd.ExecuteNonQueryAsync();
        }
        var deletedV1Detail = await service.GetConflictDetailAsync(
            patientConflict.Id, revealValues: false, reason: null, actor: "admin", mfaVerified: false, CancellationToken.None);
        deletedV1Detail.V1RecordStatus.Should().Be(ConflictRecordStatus.SoftDeleted);
        deletedV1Detail.IsStale.Should().BeTrue();
        deletedV1Detail.StaleReasons.Should().Contain(r => r.Contains("soft-deleted", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public async Task GetConflictDetail_Track1ObGynAndNcd_AndTrack2Ncd_InspectLiveFieldDiffs()
    {
        var service = CreateService();
        const int uid = 9346;
        const int v1ClinicId = 101;
        var v2ClinicId = Guid.Parse("77777777-8888-9999-aaaa-bbbbbbbbbbbb");

        await Pg17TestFixture.ExecuteSqlAsync(_fx.V1ConnectionString, """
            CREATE TABLE IF NOT EXISTS public."ObGyneHistory" (
                id SERIAL PRIMARY KEY, "userId" INT NOT NULL, menarche INT, "lastMenstrualPeriod" DATE, "menopauseAge" INT, "menopauseStatus" TEXT,
                "ageAtFirstSexualIntercourse" INT, "birthControlMethod" TEXT, "menstrualPeriodDuration" INT, "menstrualCycleInterval" INT, "numberOfPadsPerDay" INT,
                gravidity INT, parity INT, "fullTerm" INT, premature INT, abortion INT, "livingChildren" INT, "typeOfDelivery" TEXT,
                "hasPreEclampsia" BOOLEAN NOT NULL DEFAULT FALSE, "isFamilyPlanning" BOOLEAN NOT NULL DEFAULT FALSE,
                "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(), "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(), "deletedAt" TIMESTAMPTZ
            );
            ALTER TABLE public."PatientNcdQuestionnaire"
                ADD COLUMN IF NOT EXISTS q1 TEXT, ADD COLUMN IF NOT EXISTS q2 TEXT, ADD COLUMN IF NOT EXISTS q3 TEXT, ADD COLUMN IF NOT EXISTS q4 TEXT,
                ADD COLUMN IF NOT EXISTS q5 TEXT, ADD COLUMN IF NOT EXISTS q6 TEXT, ADD COLUMN IF NOT EXISTS q7 TEXT, ADD COLUMN IF NOT EXISTS q8 TEXT,
                ADD COLUMN IF NOT EXISTS q9 TEXT, ADD COLUMN IF NOT EXISTS q10 TEXT, ADD COLUMN IF NOT EXISTS q11 TEXT, ADD COLUMN IF NOT EXISTS q12 TEXT,
                ADD COLUMN IF NOT EXISTS q13 TEXT, ADD COLUMN IF NOT EXISTS q14 TEXT, ADD COLUMN IF NOT EXISTS q15 TEXT, ADD COLUMN IF NOT EXISTS q16 TEXT,
                ADD COLUMN IF NOT EXISTS q17 TEXT, ADD COLUMN IF NOT EXISTS q18 TEXT, ADD COLUMN IF NOT EXISTS q19 TEXT, ADD COLUMN IF NOT EXISTS q20 TEXT,
                ADD COLUMN IF NOT EXISTS q21 TEXT, ADD COLUMN IF NOT EXISTS q22 TEXT, ADD COLUMN IF NOT EXISTS q23 TEXT, ADD COLUMN IF NOT EXISTS q24 TEXT,
                ADD COLUMN IF NOT EXISTS "q19_Fbsmg" TEXT, ADD COLUMN IF NOT EXISTS "q19_Fbsmmol" TEXT, ADD COLUMN IF NOT EXISTS "q19_Fbsdate" TIMESTAMPTZ,
                ADD COLUMN IF NOT EXISTS "q20_Choleval" TEXT, ADD COLUMN IF NOT EXISTS "q20_Choledate" TIMESTAMPTZ,
                ADD COLUMN IF NOT EXISTS "q21_Ketonval" TEXT, ADD COLUMN IF NOT EXISTS "q21_Ketondate" TIMESTAMPTZ,
                ADD COLUMN IF NOT EXISTS "q22_Proteinval" TEXT, ADD COLUMN IF NOT EXISTS "q22_Proteindate" TIMESTAMPTZ,
                ADD COLUMN IF NOT EXISTS "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
                ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now();

            INSERT INTO public."ObGyneHistory" (
                id, "userId", gravidity, parity, "fullTerm", premature, abortion, "livingChildren",
                "typeOfDelivery", "hasPreEclampsia", "isFamilyPlanning", "birthControlMethod"
            ) VALUES (9601, 9346, 1, 1, 1, 0, 0, 1, 'CESAREAN', true, true, 'Pill')
            ON CONFLICT (id) DO UPDATE SET "birthControlMethod" = 'Pill', "hasPreEclampsia" = true;

            INSERT INTO public."PatientNcdQuestionnaire" (
                id, "patientId", q1, q2, q3, q4, q5, q17
            ) VALUES (9701, 9346, 'N', 'Y', 'Y', 'Y', 'N', 'A')
            ON CONFLICT (id) DO UPDATE SET q1 = 'N', q17 = 'A';
            """);

        var v2ClinicPatientId = DeterministicUuid.ClinicPatientId(v2ClinicId, uid);
        var v2ReproId = DeterministicUuid.Create(DeterministicUuid.ClinicNamespace, $"clinic:{v2ClinicId:D}:v1_repro_user:{uid}");
        var v2NcdId = DeterministicUuid.Create(DeterministicUuid.ClinicNamespace, $"clinic:{v2ClinicId:D}:v1_ncd_user:{uid}");
        var v2PatientNcdId = DeterministicUuid.Create(DeterministicUuid.PatientNamespace, $"v1_ncd_user:{uid}");

        await Pg17TestFixture.ExecuteSqlAsync(_fx.ClinicConnectionString, $"""
            CREATE TABLE IF NOT EXISTS public."PatientReproductiveHistories" (
                "Id" UUID PRIMARY KEY, "PatientId" UUID NOT NULL, "IsApplicable" BOOLEAN NOT NULL DEFAULT TRUE,
                "MenarcheAge" INT, "LastMenstrualPeriod" DATE, "MenopauseAge" INT, "IsMenopausal" BOOLEAN NOT NULL DEFAULT FALSE,
                "CoitarcheAge" INT, "ContraceptiveMethod" VARCHAR(100), "PeriodDurationDays" INT, "CycleIntervalDays" INT, "PadsPerDay" INT,
                "Gravidity" INT NOT NULL DEFAULT 0, "Parity" INT NOT NULL DEFAULT 0, "TermBirths" INT NOT NULL DEFAULT 0,
                "PretermBirths" INT NOT NULL DEFAULT 0, "Abortions" INT NOT NULL DEFAULT 0, "LivingChildren" INT NOT NULL DEFAULT 0,
                "DeliveryType" VARCHAR(50), "HadPreEclampsiaHypertension" BOOLEAN NOT NULL DEFAULT FALSE,
                "ReceivedFamilyPlanningCounseling" BOOLEAN NOT NULL DEFAULT FALSE,
                "CreatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(), "UpdatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(), "IsDeleted" BOOLEAN NOT NULL DEFAULT FALSE
            );
            CREATE TABLE IF NOT EXISTS public."NcdRiskAssessments" (
                "Id" UUID PRIMARY KEY, "PatientId" UUID NOT NULL,
                "EatsProcessedFoodWeekly" BOOLEAN, "ThreeServingsVegetablesDaily" BOOLEAN, "TwoToThreeServingsFruitDaily" BOOLEAN, "PhysicalActivityAtLeast150MinsWeekly" BOOLEAN,
                "DiagnosedDiabetes" VARCHAR(10), "HasPolyphagia" BOOLEAN, "HasPolydipsia" BOOLEAN, "HasPolyuria" BOOLEAN, "DiabetesMedicationStatus" VARCHAR(10),
                "HasRaisedBloodGlucose" BOOLEAN, "FastingBloodSugarMgDl" NUMERIC(6,2), "FastingBloodSugarMmolL" NUMERIC(6,2), "FastingBloodSugarDate" DATE,
                "HasChestPain" BOOLEAN, "PainInCenterOfChestOrLeftArm" BOOLEAN, "PainWhenWalkingUphill" BOOLEAN, "SlowsDownWhenPainOccurs" BOOLEAN,
                "PainRelievedWithin10Mins" BOOLEAN, "PainRelievedByNitrates" BOOLEAN, "PainRelievedWithin10MinsOrNitrates" BOOLEAN,
                "SevereChestPainOver30Mins" BOOLEAN, "TransientNeurologicalDeficits" BOOLEAN,
                "HasRaisedBloodLipids" BOOLEAN, "TotalCholesterolMgDl" NUMERIC(6,2), "TotalCholesterolDate" DATE,
                "HasHistoryAnginaHeartAttack" BOOLEAN, "HasHistoryStrokeOrTia" BOOLEAN,
                "UrineKetonesPresent" BOOLEAN, "UrineKetonesValue" VARCHAR(50), "UrineKetonesDate" DATE,
                "UrineProteinPresent" BOOLEAN, "UrineProteinValue" VARCHAR(50), "UrineProteinDate" DATE,
                "RiskBand" VARCHAR(50) NOT NULL DEFAULT 'BandA', "CvdRiskLevelCode" VARCHAR(20), "CalculatedRiskScorePercent" NUMERIC(5,2),
                "CreatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(), "UpdatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(), "IsDeleted" BOOLEAN NOT NULL DEFAULT FALSE
            );

            INSERT INTO public."PatientReproductiveHistories" (
                "Id","PatientId","IsApplicable","Gravidity","Parity","TermBirths","LivingChildren","DeliveryType","HadPreEclampsiaHypertension","ReceivedFamilyPlanningCounseling","ContraceptiveMethod"
            ) VALUES (
                '{v2ReproId}','{v2ClinicPatientId}',true,1,1,1,1,'Cesarean',true,true,'IUD'
            ) ON CONFLICT ("Id") DO UPDATE SET "ContraceptiveMethod" = 'IUD';

            INSERT INTO public."NcdRiskAssessments" (
                "Id","PatientId","EatsProcessedFoodWeekly","ThreeServingsVegetablesDaily","TwoToThreeServingsFruitDaily","PhysicalActivityAtLeast150MinsWeekly",
                "DiagnosedDiabetes","RiskBand","CvdRiskLevelCode","CalculatedRiskScorePercent"
            ) VALUES (
                '{v2NcdId}','{v2ClinicPatientId}',true,true,true,true,'N','BandB','B',15.00
            ) ON CONFLICT ("Id") DO UPDATE SET "EatsProcessedFoodWeekly" = true, "RiskBand" = 'BandB', "CvdRiskLevelCode" = 'B';
            """);

        await Pg17TestFixture.ExecuteSqlAsync(_fx.PatientConnectionString, $"""
            CREATE TABLE IF NOT EXISTS public.patient_ncd_questionnaires (
                id UUID PRIMARY KEY, patient_id UUID NOT NULL,
                qid1yn VARCHAR(5), qid2yn VARCHAR(5), qid3yn VARCHAR(5), qid4yn VARCHAR(5), qid5ynx VARCHAR(5),
                qid6yn VARCHAR(5), qid7yn VARCHAR(5), qid8yn VARCHAR(5), qid9yn VARCHAR(5), qid10yn VARCHAR(5),
                qid11yn VARCHAR(5), qid12yn VARCHAR(5), qid13yn VARCHAR(5), qid14yn VARCHAR(5), qid15yn VARCHAR(5),
                qid16yn VARCHAR(5), qid17abcde VARCHAR(5), qid18yn VARCHAR(5),
                qid19yn VARCHAR(5), qid19fbs_mgdl NUMERIC(6,2), qid19fbs_mmol NUMERIC(5,2), qid19fbs_date DATE,
                qid20yn VARCHAR(5), qid20chole_val NUMERIC(6,2), qid20chole_date DATE,
                qid21yn VARCHAR(5), qid21keton_val NUMERIC(5,2), qid21keton_date DATE,
                qid22yn VARCHAR(5), qid22protein_val NUMERIC(5,2), qid22protein_date DATE,
                qid23yn VARCHAR(5), qid24yn VARCHAR(5),
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ, is_deleted BOOLEAN NOT NULL DEFAULT FALSE
            );
            INSERT INTO public.patient_ncd_questionnaires (id, patient_id, qid1yn, qid2yn, qid3yn, qid4yn, qid5ynx, qid17abcde)
            VALUES ('{v2PatientNcdId}', '{DeterministicUuid.PatientAccountId(uid)}', 'Y', 'Y', 'Y', 'Y', 'N', 'B')
            ON CONFLICT (id) DO UPDATE SET qid1yn = 'Y', qid17abcde = 'B';
            """);

        var t1Binding = await _fx.Ledger.CreateBindingAsync(new CreateBindingRequest(
            SyncTrack.Track1Clinic, "Diff Issue346 Track1", v1ClinicId, null, "tnt-diff-346", v2ClinicId, SyncCohortMode.Scoped), "test");
        var t2Binding = await _fx.Ledger.CreateBindingAsync(new CreateBindingRequest(
            SyncTrack.Track2Patient, "Diff Issue346 Track2", v1ClinicId, null, "tnt-diff-346", v2ClinicId, SyncCohortMode.Scoped), "test");

        var t1Run = await _fx.Ledger.StartRunAsync(t1Binding.Id, SyncRunMode.Incremental, 1, "test");
        await _fx.Ledger.RecordConflictAsync(t1Binding.Id, t1Run, "PatientReproductiveHistory", "9601", v2ReproId, SyncConflictType.V2Modified, ["contraceptiveMethod"]);
        await _fx.Ledger.RecordConflictAsync(t1Binding.Id, t1Run, "NcdRiskAssessment", "9701", v2NcdId, SyncConflictType.V2Modified, ["eatsProcessedFoodWeekly", "riskBand"]);
        await _fx.Ledger.CompleteRunAsync(t1Run, new SyncRunSummary { Track = SyncTrack.Track1Clinic, Mode = SyncRunMode.Incremental });

        var t2Run = await _fx.Ledger.StartRunAsync(t2Binding.Id, SyncRunMode.Incremental, 1, "test");
        await _fx.Ledger.RecordConflictAsync(t2Binding.Id, t2Run, "PatientNcdQuestionnaire", "9701", v2PatientNcdId, SyncConflictType.V2Modified, ["qid1yn", "qid17abcde"]);
        await _fx.Ledger.CompleteRunAsync(t2Run, new SyncRunSummary { Track = SyncTrack.Track2Patient, Mode = SyncRunMode.Incremental });

        var (t1Conflicts, _) = await _fx.Ledger.ListConflictsAsync(t1Binding.Id, SyncConflictStatus.Open);
        var (t2Conflicts, _) = await _fx.Ledger.ListConflictsAsync(t2Binding.Id, SyncConflictStatus.Open);

        var reproDetail = await service.GetConflictDetailAsync(
            t1Conflicts.Single(c => c.EntityType == "PatientReproductiveHistory").Id,
            revealValues: false, reason: null, actor: "admin", mfaVerified: false, CancellationToken.None);
        reproDetail.InspectorMode.Should().Be(ConflictInspectorMode.FieldDiff);
        var contraField = reproDetail.Fields.Should().ContainSingle(f => f.FieldName == "contraceptiveMethod").Subject;
        contraField.V1Preview.Should().Be("Oral Contraceptives");
        contraField.V2Preview.Should().Be("IUD");

        var t1NcdDetail = await service.GetConflictDetailAsync(
            t1Conflicts.Single(c => c.EntityType == "NcdRiskAssessment").Id,
            revealValues: false, reason: null, actor: "admin", mfaVerified: false, CancellationToken.None);
        t1NcdDetail.InspectorMode.Should().Be(ConflictInspectorMode.FieldDiff);
        var bandField = t1NcdDetail.Fields.Should().ContainSingle(f => f.FieldName == "riskBand").Subject;
        bandField.V1Preview.Should().Be("BandA");
        bandField.V2Preview.Should().Be("BandB");

        var t2NcdDetail = await service.GetConflictDetailAsync(
            t2Conflicts.Single(c => c.EntityType == "PatientNcdQuestionnaire").Id,
            revealValues: false, reason: null, actor: "admin", mfaVerified: false, CancellationToken.None);
        t2NcdDetail.InspectorMode.Should().Be(ConflictInspectorMode.FieldDiff);
        var q1Field = t2NcdDetail.Fields.Should().ContainSingle(f => f.FieldName == "qid1yn").Subject;
        q1Field.V1Preview.Should().Be("N");
        q1Field.V2Preview.Should().Be("Y");
    }

    [Fact]
    public async Task CdcChangedColumns_AndFieldHistory_ClassifyV1FilledEmptyVsV2Cleared_AndExposeTier1PerFieldTimestamps()
    {
        await using var fx = await Track2AndCdcIntegrationTests.CreateInitializedTrack2FixtureAsync();

        const int v1ClinicId = 980;
        const int v1Uid = 9801;
        var v2ClinicId = Guid.NewGuid();
        var v2Pid = DeterministicUuid.PatientAccountId(v1Uid);

        await Pg17TestFixture.ExecuteSqlAsync(fx.V1ConnectionString, $"""
            INSERT INTO public."User" (
                id, "userId", "firstName", "lastName", "middleName", gender, dob,
                "civilStatus", "bloodType", mobile, email, religion, "updatedAt"
            ) VALUES (
                {v1Uid}, 'auth0|9801', 'Elena', 'Reyes', 'Bautista', 'FEMALE', '1991-04-12',
                'SINGLE', 'A_POSITIVE', '0917-100-0001', NULL, 'Catholic', '2026-11-10T08:00:00Z'
            ) ON CONFLICT (id) DO UPDATE SET
                "firstName" = EXCLUDED."firstName",
                "middleName" = EXCLUDED."middleName",
                mobile = EXCLUDED.mobile,
                email = EXCLUDED.email,
                religion = EXCLUDED.religion,
                "deletedAt" = NULL,
                "isActive" = true,
                "updatedAt" = EXCLUDED."updatedAt";

            INSERT INTO public."ClinicPatient" ("clinicId", "patientId")
            VALUES ({v1ClinicId}, {v1Uid});
            """);

        var binding = await fx.Ledger.CreateBindingAsync(new CreateBindingRequest(
            SyncTrack.Track2Patient, "Issue351 Track2 CDC & History", v1ClinicId, null, "tnt-351", v2ClinicId, SyncCohortMode.Scoped), "test");

        // Initial backfill seeds sync_row_hashes AND sync_field_history baseline
        // (middle_name = "Bautista" -> non-null hash; email = NULL -> NULL hash)
        var initialRun = await fx.Coordinator.ExecuteAsync(
            binding.Id, SyncRunMode.Backfill, sampleLimit: null, forceV1OnConflict: false,
            triggeredBy: "test", CancellationToken.None);
        initialRun.Status.Should().Be(SyncRunStatus.Completed);

        // Verify INSERT changelog entry has NULL changed_columns (Zero-PHI)
        await using (var v1Conn = await fx.Connections.OpenV1SourceAsync())
        await using (var insCmd = new NpgsqlCommand("""
            SELECT op, changed_columns
            FROM _v1_sync.changelog
            WHERE table_name = 'User' AND row_id = @rid AND op = 'I'
            ORDER BY seq DESC LIMIT 1
            """, v1Conn))
        {
            insCmd.Parameters.AddWithValue("rid", v1Uid.ToString());
            await using var r = await insCmd.ExecuteReaderAsync();
            (await r.ReadAsync()).Should().BeTrue();
            r.IsDBNull(1).Should().BeTrue("INSERT changelog rows must leave changed_columns NULL");
        }

        // Edit V1: populate previously empty email AND update mobile -> trigger captures changed_columns only (Zero-PHI)
        await Pg17TestFixture.ExecuteSqlAsync(fx.V1ConnectionString, $"""
            UPDATE public."User"
            SET email = 'elena.reyes@example.test',
                mobile = '0917-200-0002',
                "updatedAt" = '2026-11-28T14:00:00Z'
            WHERE id = {v1Uid};
            """);

        await using (var v1Conn = await fx.Connections.OpenV1SourceAsync())
        await using (var updCmd = new NpgsqlCommand("""
            SELECT changed_columns
            FROM _v1_sync.changelog
            WHERE table_name = 'User' AND row_id = @rid AND op = 'U'
            ORDER BY seq DESC LIMIT 1
            """, v1Conn))
        {
            updCmd.Parameters.AddWithValue("rid", v1Uid.ToString());
            var cols = (string[]?)await updCmd.ExecuteScalarAsync();
            cols.Should().NotBeNull();
            cols.Should().Contain("email");
            cols.Should().Contain("mobile");
            cols.Should().NotContain("firstName");
            cols.Should().NotContain("elena.reyes@example.test");
        }

        // Edit V2: true removal of middle_name (was synced as "Bautista"), fill alt_phone, modify civil_status
        await Pg17TestFixture.ExecuteSqlAsync(fx.PatientConnectionString, $"""
            UPDATE public.patients
            SET middle_name = NULL,
                alt_phone = '0288881234',
                civil_status = 'Married',
                updated_at = '2026-11-25T09:00:00Z'
            WHERE id = '{v2Pid}';
            """);

        // Incremental sync detects V2_MODIFIED conflict and records SYNC_OBSERVED field history
        var incRun = await fx.Coordinator.ExecuteAsync(
            binding.Id, SyncRunMode.Incremental, sampleLimit: null, forceV1OnConflict: false,
            triggeredBy: "test", CancellationToken.None);
        incRun.Status.Should().Be(SyncRunStatus.Completed);

        var (conflicts, _) = await fx.Ledger.ListConflictsAsync(binding.Id, SyncConflictStatus.Open);
        var conflict = conflicts.Should().ContainSingle(c => c.V1Id == v1Uid.ToString()).Subject;

        // Tier 1 Zero-PHI inspection (no break-glass required)
        var detail = await fx.ConflictDiff.GetConflictDetailAsync(
            conflict.Id, revealValues: false, reason: null, actor: "admin@clinicez.test", mfaVerified: false, CancellationToken.None);

        detail.InspectorMode.Should().Be(ConflictInspectorMode.FieldDiff);
        detail.ValuesRevealed.Should().BeFalse();

        // email was NULL at last sync -> V1_FILLED_EMPTY with EXACT_CDC timestamp
        var emailField = detail.Fields.Should().ContainSingle(f => f.FieldName == "email").Subject;
        emailField.Classification.Should().Be(FieldDiffClassification.V1FilledEmpty);
        emailField.V1TimestampSource.Should().Be(FieldTimestampSource.ExactCdc);
        emailField.V1LastChangedAtUtc.Should().NotBeNull();

        // mobile updated via CDC -> EXACT_CDC timestamp
        var mobileField = detail.Fields.Should().ContainSingle(f => f.FieldName == "mobile").Subject;
        mobileField.Classification.Should().Be(FieldDiffClassification.Modified);
        mobileField.V1TimestampSource.Should().Be(FieldTimestampSource.ExactCdc);

        // middle_name was "Bautista" at last sync -> V2_CLEARED_VALUE with SYNC_OBSERVED V2 timestamp
        var middleField = detail.Fields.Should().ContainSingle(f => f.FieldName == "middle_name").Subject;
        middleField.Classification.Should().Be(FieldDiffClassification.V2ClearedValue);
        middleField.V2TimestampSource.Should().Be(FieldTimestampSource.SyncObserved);
        middleField.V2LastChangedAtUtc.Should().NotBeNull();

        // alt_phone populated only in V2 -> V2_FILLED_EMPTY
        var altPhoneField = detail.Fields.Should().ContainSingle(f => f.FieldName == "alt_phone").Subject;
        altPhoneField.Classification.Should().Be(FieldDiffClassification.V2FilledEmpty);

        // Tier 1 JSON remains strictly Zero-PHI
        var tier1Json = JsonSerializer.Serialize(detail);
        tier1Json.Should().NotContain("Elena");
        tier1Json.Should().NotContain("Bautista");
        tier1Json.Should().NotContain("elena.reyes@example.test");
        tier1Json.Should().NotContain("0288881234");

        // Pre-tracking legacy record (no sync_field_history baseline) -> V2_EMPTY_UNKNOWN_ORIGIN
        await Pg17TestFixture.ExecuteSqlAsync(fx.SyncConnectionString, $"""
            DELETE FROM sync_field_history
            WHERE binding_id = '{binding.Id}' AND entity_type = 'PatientAccount' AND v1_id = '{v1Uid}';
            """);

        var legacyDetail = await fx.ConflictDiff.GetConflictDetailAsync(
            conflict.Id, revealValues: false, reason: null, actor: "admin@clinicez.test", mfaVerified: false, CancellationToken.None);
        legacyDetail.Fields.Should().ContainSingle(f => f.FieldName == "middle_name")
            .Subject.Classification.Should().Be(FieldDiffClassification.V2EmptyUnknownOrigin);
        legacyDetail.Fields.Should().ContainSingle(f => f.FieldName == "email")
            .Subject.Classification.Should().Be(FieldDiffClassification.V2EmptyUnknownOrigin);
    }

    [Fact]
    public async Task MergeFields_AtomicallyMergesSelectedParameters_PreservesUntouchedV2_HandlesCustomFieldSubKeys_AndEnforcesGuardrails()
    {
        const int v1ClinicId = 981;
        const int v1Uid = 9802;
        var v2ClinicId = Guid.NewGuid();
        var v2PatientAccountId = DeterministicUuid.PatientAccountId(v1Uid);
        var v2ClinicPatientId = DeterministicUuid.ClinicPatientId(v2ClinicId, v1Uid);

        // --- Part A: Track 2 PatientAccount partial field merge + re-sync idempotency + V2-wins protection ---
        await using var t2Fx = await Track2AndCdcIntegrationTests.CreateInitializedTrack2FixtureAsync();
        await Pg17TestFixture.ExecuteSqlAsync(t2Fx.V1ConnectionString, $"""
            INSERT INTO public."User" (
                id, "userId", "firstName", "lastName", "middleName", gender, dob,
                "civilStatus", "bloodType", mobile, email, nationality, religion, "placeOfBirth", "caseNumber", "updatedAt"
            ) VALUES (
                {v1Uid}, 'auth0|9802', 'Carlos', 'Mendoza', 'Dela Cruz', 'MALE', '1988-09-05',
                'SINGLE', 'B_POSITIVE', '0917-300-0001', 'carlos.v1@example.test', 'Filipino', 'Catholic', 'Cebu City', 'LEGACY-9802', '2026-11-20T08:00:00Z'
            );

            INSERT INTO public."ClinicPatient" ("clinicId", "patientId")
            VALUES ({v1ClinicId}, {v1Uid});
            """);

        var t2Binding = await t2Fx.Ledger.CreateBindingAsync(new CreateBindingRequest(
            SyncTrack.Track2Patient, "Issue351 Track2 Merge", v1ClinicId, null, "tnt-351m", v2ClinicId, SyncCohortMode.Scoped), "test");

        await t2Fx.Coordinator.ExecuteAsync(t2Binding.Id, SyncRunMode.Backfill, null, false, "test", CancellationToken.None);

        // Mutate V1 (new email) & V2 (clear middle_name, change civil_status, fill alt_phone)
        await Pg17TestFixture.ExecuteSqlAsync(t2Fx.V1ConnectionString, $"""
            UPDATE public."User"
            SET email = 'carlos.updated@example.test', "updatedAt" = '2026-11-26T10:00:00Z'
            WHERE id = {v1Uid};
            """);
        await Pg17TestFixture.ExecuteSqlAsync(t2Fx.PatientConnectionString, $"""
            UPDATE public.patients
            SET middle_name = NULL,
                civil_status = 'Married',
                alt_phone = '0918-999-8888',
                updated_at = '2026-11-27T11:00:00Z'
            WHERE id = '{v2PatientAccountId}';
            """);

        await t2Fx.Coordinator.ExecuteAsync(t2Binding.Id, SyncRunMode.Backfill, null, false, "test", CancellationToken.None);
        var (t2Conflicts, _) = await t2Fx.Ledger.ListConflictsAsync(t2Binding.Id, SyncConflictStatus.Open);
        var t2Conflict = t2Conflicts.Should().ContainSingle(c => c.V1Id == v1Uid.ToString()).Subject;

        var t2Detail = await t2Fx.ConflictDiff.GetConflictDetailAsync(
            t2Conflict.Id, revealValues: false, reason: null, actor: "admin", mfaVerified: false, CancellationToken.None);

        // Guardrail 1: Stale expected hash -> 409 (InvalidOperationException)
        var staleAct = () => t2Fx.Coordinator.ResolveConflictAsync(
            t2Conflict.Id,
            new ResolveConflictRequest(
                Resolution: "MERGE_FIELDS",
                FieldDecisions: new Dictionary<string, string> { ["email"] = "V1" },
                ExpectedV2Hash: "stale-hash-value"),
            "admin@clinicez.test",
            CancellationToken.None);
        await staleAct.Should().ThrowAsync<InvalidOperationException>();

        // Guardrail 2: Unknown/non-allowlisted column name -> 400 (ArgumentException)
        var badColAct = () => t2Fx.Coordinator.ResolveConflictAsync(
            t2Conflict.Id,
            new ResolveConflictRequest(
                Resolution: "MERGE_FIELDS",
                FieldDecisions: new Dictionary<string, string> { ["is_deleted; DROP TABLE patients;"] = "V1" }),
            "admin@clinicez.test",
            CancellationToken.None);
        await badColAct.Should().ThrowAsync<ArgumentException>();

        // Guardrail 3: Frozen binding -> 409 (InvalidOperationException)
        await t2Fx.Ledger.FreezeBindingAsync(t2Binding.Id, "admin", "maintenance");
        var frozenAct = () => t2Fx.Coordinator.ResolveConflictAsync(
            t2Conflict.Id,
            new ResolveConflictRequest(
                Resolution: "MERGE_FIELDS",
                FieldDecisions: new Dictionary<string, string> { ["email"] = "V1" }),
            "admin@clinicez.test",
            CancellationToken.None);
        await frozenAct.Should().ThrowAsync<InvalidOperationException>();
        await t2Fx.Ledger.UnfreezeBindingAsync(t2Binding.Id, "admin");

        // Apply atomic partial merge: pull ONLY email from V1; keep middle_name, civil_status, alt_phone in V2
        var mergeResp = await t2Fx.Coordinator.ResolveConflictAsync(
            t2Conflict.Id,
            new ResolveConflictRequest(
                Resolution: "MERGE_FIELDS",
                FieldDecisions: new Dictionary<string, string>
                {
                    ["email"] = "V1",
                    ["middle_name"] = "V2",
                    ["civil_status"] = "V2",
                    ["alt_phone"] = "V2"
                },
                ExpectedV1Hash: t2Detail.CurrentV1Hash,
                ExpectedV2Hash: t2Detail.CurrentV2Hash),
            "reviewer@clinicez.test",
            CancellationToken.None);

        mergeResp.Should().NotBeNull();
        mergeResp!.Conflict.Status.Should().Be(SyncConflictStatus.ResolvedMerged);
        mergeResp.MergeSummary.Should().NotBeNull();
        mergeResp.MergeSummary!.V1FieldsPulled.Should().Equal(["email"]);
        mergeResp.MergeSummary.V2FieldsKept.Should().BeEquivalentTo(["middle_name", "civil_status", "alt_phone"]);

        // Verify V2 row: email updated from V1, untouched V2 fields preserved!
        await using (var pConn = await t2Fx.Connections.OpenPatientDbAsync())
        await using (var checkCmd = new NpgsqlCommand("""
            SELECT email, middle_name, civil_status, alt_phone
            FROM public.patients
            WHERE id = @id
            """, pConn))
        {
            checkCmd.Parameters.AddWithValue("id", v2PatientAccountId);
            await using var r = await checkCmd.ExecuteReaderAsync();
            (await r.ReadAsync()).Should().BeTrue();
            r.GetString(0).Should().Be("carlos.updated@example.test");
            r.IsDBNull(1).Should().BeTrue("V2 cleared middle_name must remain preserved");
            r.GetString(2).Should().Be("Married");
            r.GetString(3).Should().Be("0918-999-8888");
        }

        // Verify Zero-PHI CONFLICT_RESOLVED_MERGED audit log (field names only, no raw PHI)
        await using (var lConn = await t2Fx.Connections.OpenSyncLedgerDbAsync())
        await using (var auditCmd = new NpgsqlCommand("""
            SELECT actor, details_json::text
            FROM sync_audit_logs
            WHERE binding_id = @bid AND action = 'CONFLICT_RESOLVED_MERGED'
            ORDER BY id DESC LIMIT 1
            """, lConn))
        {
            auditCmd.Parameters.AddWithValue("bid", t2Binding.Id);
            await using var r = await auditCmd.ExecuteReaderAsync();
            (await r.ReadAsync()).Should().BeTrue();
            r.GetString(0).Should().Be("reviewer@clinicez.test");
            var detailsJson = r.GetString(1);
            detailsJson.Should().Contain("email");
            detailsJson.Should().Contain("middle_name");
            detailsJson.Should().NotContain("carlos.updated@example.test");
            detailsJson.Should().NotContain("0918-999-8888");
        }

        // Re-running sync with unchanged V1 must report Unchanged and raise ZERO new conflicts
        var rerun = await t2Fx.Coordinator.ExecuteAsync(t2Binding.Id, SyncRunMode.Backfill, null, false, "test", CancellationToken.None);
        rerun.Status.Should().Be(SyncRunStatus.Completed);
        var (openAfterMerge, _) = await t2Fx.Ledger.ListConflictsAsync(t2Binding.Id, SyncConflictStatus.Open);
        openAfterMerge.Should().BeEmpty();

        // If V1 later changes ANOTHER field (religion), V2-wins guard must fire and preserve V2's kept edits
        await Pg17TestFixture.ExecuteSqlAsync(t2Fx.V1ConnectionString, $"""
            UPDATE public."User" SET religion = 'Christian', "updatedAt" = '2026-11-29T10:00:00Z' WHERE id = {v1Uid};
            """);
        await t2Fx.Coordinator.ExecuteAsync(t2Binding.Id, SyncRunMode.Backfill, null, false, "test", CancellationToken.None);
        await using (var pConn = await t2Fx.Connections.OpenPatientDbAsync())
        await using (var preserveCmd = new NpgsqlCommand("""
            SELECT civil_status, alt_phone FROM public.patients WHERE id = @id
            """, pConn))
        {
            preserveCmd.Parameters.AddWithValue("id", v2PatientAccountId);
            await using var r = await preserveCmd.ExecuteReaderAsync();
            (await r.ReadAsync()).Should().BeTrue();
            r.GetString(0).Should().Be("Married", "subsequent V1 sync must never silently clobber previously kept V2 fields");
            r.GetString(1).Should().Be("0918-999-8888");
        }

        // --- Part B: Track 1 Patient merge with customFields subFieldDecisions ---
        await using var t1Fx = await Track1ClinicSyncIntegrationTests.CreateInitializedTrack1FixtureAsync();
        await Pg17TestFixture.ExecuteSqlAsync(t1Fx.ClinicConnectionString, $"""
            INSERT INTO public."Settings" ("Id","TenantId","TenantSlug","FacilitySlug","ClinicId","ClinicName")
            VALUES ('{Guid.NewGuid()}','tnt-351m','test-org','test-clinic','{v2ClinicId}','Issue351 Clinic');
            """);
        await Pg17TestFixture.ExecuteSqlAsync(t1Fx.V1ConnectionString, $"""
            INSERT INTO public."User" (
                id, "userId", "firstName", "lastName", "middleName", gender, dob,
                "civilStatus", "bloodType", mobile, email, nationality, religion, "placeOfBirth", "caseNumber", "updatedAt"
            ) VALUES (
                {v1Uid}, 'auth0|9802', 'Carlos', 'Mendoza', 'Dela Cruz', 'MALE', '1988-09-05',
                'SINGLE', 'B_POSITIVE', '0917-300-0001', 'carlos.v1@example.test', 'Filipino', 'Catholic', 'Cebu City', 'LEGACY-9802', '2026-11-20T08:00:00Z'
            );

            INSERT INTO public."ClinicPatient" ("clinicId", "patientId")
            VALUES ({v1ClinicId}, {v1Uid});
            """);

        var t1Binding = await t1Fx.Ledger.CreateBindingAsync(new CreateBindingRequest(
            SyncTrack.Track1Clinic, "Issue351 Track1 SubFields", v1ClinicId, null, "tnt-351m", v2ClinicId, SyncCohortMode.Scoped), "test");

        await t1Fx.Coordinator.ExecuteAsync(t1Binding.Id, SyncRunMode.Backfill, null, false, "test", CancellationToken.None);

        // Edit V1: update placeOfBirth & caseNumber & email; Edit V2: edit firstName & customFields.place_of_birth & add customFields.clinic_custom_tag
        await Pg17TestFixture.ExecuteSqlAsync(t1Fx.V1ConnectionString, $"""
            UPDATE public."User"
            SET "placeOfBirth" = 'Davao City',
                "caseNumber" = 'LEGACY-9802-NEW',
                email = 'carlos.clinic@example.test',
                "updatedAt" = '2026-11-28T12:00:00Z'
            WHERE id = {v1Uid};
            """);
        await Pg17TestFixture.ExecuteSqlAsync(t1Fx.ClinicConnectionString, $$"""
            UPDATE public."Patients"
            SET "FirstName" = 'Carlos Miguel',
                "CustomFields" = jsonb_set(
                    jsonb_set(COALESCE("CustomFields", '{}'::jsonb), '{place_of_birth}', '"Makati City"'::jsonb),
                    '{clinic_custom_tag}', '"VIP"'::jsonb
                ),
                "UpdatedAt" = '2026-11-28T13:00:00Z'
            WHERE "Id" = '{{v2ClinicPatientId}}';
            """);

        await t1Fx.Coordinator.ExecuteAsync(t1Binding.Id, SyncRunMode.Backfill, null, false, "test", CancellationToken.None);
        var (t1Conflicts, _) = await t1Fx.Ledger.ListConflictsAsync(t1Binding.Id, SyncConflictStatus.Open);
        var t1Conflict = t1Conflicts.Should().ContainSingle(c => c.EntityType == "Patient" && c.V1Id == v1Uid.ToString()).Subject;

        var t1MergeResp = await t1Fx.Coordinator.ResolveConflictAsync(
            t1Conflict.Id,
            new ResolveConflictRequest(
                Resolution: "MERGE_FIELDS",
                FieldDecisions: new Dictionary<string, string>
                {
                    ["email"] = "V1",
                    ["firstName"] = "V2",
                    ["customFields"] = "V2"
                },
                SubFieldDecisions: new Dictionary<string, string>
                {
                    ["legacy_case_number"] = "V1",
                    ["place_of_birth"] = "V2",
                    ["clinic_custom_tag"] = "V2"
                }),
            "reviewer@clinicez.test",
            CancellationToken.None);

        t1MergeResp.Should().NotBeNull();
        t1MergeResp!.Conflict.Status.Should().Be(SyncConflictStatus.ResolvedMerged);
        t1MergeResp.MergeSummary!.V1FieldsPulled.Should().Equal(["email"]);
        t1MergeResp.MergeSummary.V1SubFieldsPulled.Should().Equal(["legacy_case_number"]);
        t1MergeResp.MergeSummary.V2SubFieldsKept.Should().BeEquivalentTo(["place_of_birth", "clinic_custom_tag"]);

        await using (var cConn = await t1Fx.Connections.OpenClinicDbAsync())
        await using (var cCmd = new NpgsqlCommand("""
            SELECT "FirstName", "Email", "CustomFields"::text
            FROM public."Patients"
            WHERE "Id" = @id
            """, cConn))
        {
            cCmd.Parameters.AddWithValue("id", v2ClinicPatientId);
            await using var r = await cCmd.ExecuteReaderAsync();
            (await r.ReadAsync()).Should().BeTrue();
            r.GetString(0).Should().Be("Carlos Miguel");
            r.GetString(1).Should().Be("carlos.clinic@example.test");
            using var doc = JsonDocument.Parse(r.GetString(2));
            doc.RootElement.GetProperty("legacy_case_number").GetString().Should().Be("LEGACY-9802-NEW");
            doc.RootElement.GetProperty("place_of_birth").GetString().Should().Be("Makati City");
            doc.RootElement.GetProperty("clinic_custom_tag").GetString().Should().Be("VIP");
        }

        // --- Part C: Deletion Shield blocks MERGE_FIELDS with 409 ---
        var shieldRunId = await t2Fx.Ledger.StartRunAsync(t2Binding.Id, SyncRunMode.Incremental, 1, "test");
        await t2Fx.Ledger.RecordConflictAsync(
            t2Binding.Id, shieldRunId, "PatientAccount", "99999", Guid.NewGuid(),
            SyncConflictType.V1SoftDeletedShielded, ["is_deleted"]);
        await t2Fx.Ledger.CompleteRunAsync(shieldRunId, new SyncRunSummary { Track = SyncTrack.Track2Patient, Mode = SyncRunMode.Incremental });
        var (shieldConflicts, _) = await t2Fx.Ledger.ListConflictsAsync(t2Binding.Id, SyncConflictStatus.Open);
        var shieldConflict = shieldConflicts.Should().ContainSingle(c => c.ConflictType == SyncConflictType.V1SoftDeletedShielded).Subject;

        var shieldAct = () => t2Fx.Coordinator.ResolveConflictAsync(
            shieldConflict.Id,
            new ResolveConflictRequest(
                Resolution: "MERGE_FIELDS",
                FieldDecisions: new Dictionary<string, string> { ["email"] = "V1" }),
            "reviewer@clinicez.test",
            CancellationToken.None);
        await shieldAct.Should().ThrowAsync<InvalidOperationException>();
    }
}
