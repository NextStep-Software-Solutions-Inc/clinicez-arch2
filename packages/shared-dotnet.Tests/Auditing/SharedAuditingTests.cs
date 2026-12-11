using System;
using System.Collections.Generic;
using System.Security.Claims;
using ClinicEz.Shared.Auditing;
using FluentAssertions;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Shared.Tests.Auditing;

public class SharedAuditingTests
{
    private sealed class TestChainEntry : IAuditChainEntry
    {
        public Guid Id { get; init; } = Guid.NewGuid();
        public string TenantId { get; init; } = "tenant_test";
        public Guid FacilityId { get; init; } = Guid.Parse("11111111-1111-1111-1111-111111111111");
        public DateTime Timestamp { get; init; } = new(2026, 12, 11, 8, 0, 0, DateTimeKind.Utc);
        public string Category { get; init; } = "Clinical";
        public string Severity { get; init; } = "Standard";
        public string Action { get; init; } = "SoapNoteCreated";
        public Guid? ActorId { get; init; } = Guid.Parse("22222222-2222-2222-2222-222222222222");
        public string ActorName { get; set; } = "Dr. Santos";
        public string ActorRole { get; init; } = "Doctor";
        public string TargetEntityType { get; init; } = "Encounter";
        public string? TargetEntityId { get; init; } = "enc-1";
        public string Outcome { get; init; } = "Success";
        public string Description { get; set; } = "Created clinical note";
        public string MetadataJson { get; init; } = "{}";
        public long? SequenceNumber { get; set; }
        public string? PreviousHash { get; set; }
        public string? EntryHash { get; set; }
    }

    private sealed class TestAuditEntity
    {
        public Guid Id { get; set; } = Guid.NewGuid();
        public string Action { get; set; } = "TestAction";
        public bool IsDeleted { get; set; }
    }

    private sealed class TestWormDbContext(DbContextOptions<TestAuditDbContext> options) : DbContext(options)
    {
        public DbSet<TestAuditEntity> AuditLogs => Set<TestAuditEntity>();

        public void EnforceWorm() => WormAuditDbGuard.EnforceAppendOnly<TestAuditEntity>(ChangeTracker, "TestAuditLog");
    }

    // Separate alias so DbContextOptions generic parameter matches cleanly
    private sealed class TestAuditDbContext(DbContextOptions<TestAuditDbContext> options) : DbContext(options)
    {
        public DbSet<TestAuditEntity> AuditLogs => Set<TestAuditEntity>();

        public void EnforceWorm() => WormAuditDbGuard.EnforceAppendOnly<TestAuditEntity>(ChangeTracker, "TestAuditLog");
    }

    [Fact]
    public void AuditFieldLimits_TruncatesAndPreservesBounds()
    {
        AuditFieldLimits.Truncate(null, 10).Should().BeNull();
        AuditFieldLimits.Truncate("short", 10).Should().Be("short");
        AuditFieldLimits.Truncate("exact10chr", 10).Should().Be("exact10chr");
        AuditFieldLimits.Truncate("0123456789ABCDEF", 10).Should().Be("0123456...");
        AuditFieldLimits.Truncate("abcdef", 3).Should().Be("abc");
        AuditFieldLimits.Truncate("abcdef", 0).Should().BeEmpty();

        AuditFieldLimits.TruncateRequired(null, 20, "Fallback").Should().Be("Fallback");
        AuditFieldLimits.TruncateRequired("   ", 20, "Fallback").Should().Be("Fallback");
        AuditFieldLimits.TruncateRequired("LongRequiredValue", 10, "Fallback").Should().Be("LongReq...");
    }

    [Fact]
    public void AuditHashChain_ValidSequentialAndLegacyUnchained_PassesVerification()
    {
        var facilityId = Guid.NewGuid();
        var legacy = new TestChainEntry
        {
            FacilityId = facilityId,
            SequenceNumber = null,
            PreviousHash = null,
            EntryHash = null
        };

        var e1 = BuildChainedEntry(facilityId, 1, AuditHashChain.GenesisHash, "First event");
        var e2 = BuildChainedEntry(facilityId, 2, e1.EntryHash!, "Second event");
        var e3 = BuildChainedEntry(facilityId, 3, e2.EntryHash!, "Third event");

        // Pass out of order to confirm sorting by SequenceNumber
        var result = AuditHashChain.VerifyChain(new[] { e3, legacy, e1, e2 });

        result.IsValid.Should().BeTrue();
        result.CheckedCount.Should().Be(3);
        result.UnchainedLegacyCount.Should().Be(1);
        result.FirstSequenceNumber.Should().Be(1);
        result.LastSequenceNumber.Should().Be(3);
        result.Violations.Should().BeEmpty();
    }

    [Fact]
    public void AuditHashChain_DetectsTamperedField_SequenceGap_AndWrongGenesisHash()
    {
        var facilityId = Guid.NewGuid();
        var e1 = BuildChainedEntry(facilityId, 1, "bad_genesis_hash", "First event");
        var e2 = BuildChainedEntry(facilityId, 2, e1.EntryHash!, "Second event");
        var e3 = BuildChainedEntry(facilityId, 4, e2.EntryHash!, "Fourth event (gap)");

        // Tamper with e2 description without updating hash
        e2.Description = "Tampered description";

        var result = AuditHashChain.VerifyChain(new[] { e1, e2, e3 });

        result.IsValid.Should().BeFalse();
        result.Violations.Should().Contain(v => v.EntryId == e1.Id && v.ViolationType == "GENESIS_HASH_MISMATCH");
        result.Violations.Should().Contain(v => v.EntryId == e2.Id && v.ViolationType == "ENTRY_HASH_MISMATCH");
        result.Violations.Should().Contain(v => v.EntryId == e3.Id && v.ViolationType == "SEQUENCE_GAP");

        // Also check PREVIOUS_HASH_MISMATCH when e2 is deleted completely
        var deletedMiddleResult = AuditHashChain.VerifyChain(new[] { e1, e3 });
        deletedMiddleResult.IsValid.Should().BeFalse();
        deletedMiddleResult.Violations.Should().Contain(v => v.EntryId == e3.Id && v.ViolationType == "PREVIOUS_HASH_MISMATCH");
    }

    [Fact]
    public void AuditHashChain_ComputePayloadSha256_ReturnsLowercaseHex()
    {
        var payload = "audit,csv,row"u8.ToArray();
        var sha = AuditHashChain.ComputePayloadSha256(payload);
        sha.Should().HaveLength(64);
        sha.Should().MatchRegex("^[0-9a-f]{64}$");
        AuditHashChain.ComputePayloadSha256(payload).Should().Be(sha);
    }

    [Fact]
    public void AuditCsvSanitizer_NeutralizesFormulas_QuotesRfc4180_PreservesNegativeDecimals()
    {
        AuditCsvSanitizer.EscapeField(null).Should().BeEmpty();
        AuditCsvSanitizer.EscapeField("").Should().BeEmpty();
        AuditCsvSanitizer.EscapeField("plain text").Should().Be("plain text");

        // RFC 4180 quoting
        AuditCsvSanitizer.EscapeField("hello, \"world\"").Should().Be("\"hello, \"\"world\"\"\"");
        AuditCsvSanitizer.EscapeField("line1\nline2").Should().Be("\"line1\nline2\"");

        // OWASP formula neutralization
        AuditCsvSanitizer.EscapeField("=SUM(A1:A2)").Should().Be("'=SUM(A1:A2)");
        AuditCsvSanitizer.EscapeField("+cmd|' /C calc'!A0").Should().Be("'+cmd|' /C calc'!A0");
        AuditCsvSanitizer.EscapeField("@SUM(1+1)*cmd").Should().Be("'@SUM(1+1)*cmd");
        AuditCsvSanitizer.EscapeField("-cmd|calc").Should().Be("'-cmd|calc");
        AuditCsvSanitizer.EscapeField(" =1+1").Should().Be("' =1+1");
        AuditCsvSanitizer.EscapeField("\t=1+1").Should().Be("'\t=1+1");

        // Valid negative numbers preserved cleanly
        AuditCsvSanitizer.EscapeField("-125.50").Should().Be("-125.50");
        AuditCsvSanitizer.EscapeField("-42").Should().Be("-42");
    }

    [Fact]
    public void AuditRedactionEngine_RedactsAllSecretKeys_AndMasksDpaPhi()
    {
        var rawJson = """
        {
          "temporaryPassword": "Temp!Password123",
          "currentPassword": "Old!Password123",
          "recoveryCode": "REC-998877",
          "quickUnlockPin": "1234",
          "kioskToken": "kiosk-secret-token",
          "invitationToken": "invite-secret-token",
          "playbackTicket": "playback-ticket-xyz",
          "commsTicket": "comms-ticket-xyz",
          "oneTimePin": "654321",
          "otp": "998877",
          "patientName": "Dela Cruz, Juan",
          "philHealthPin": "123456789012",
          "subjective": "Patient reports chest pain for 3 days"
        }
        """;

        var redacted = AuditRedactionEngine.RedactPayloadJson(rawJson);

        redacted.Should().NotContain("Temp!Password123");
        redacted.Should().NotContain("Old!Password123");
        redacted.Should().NotContain("REC-998877");
        redacted.Should().NotContain("1234");
        redacted.Should().NotContain("kiosk-secret-token");
        redacted.Should().NotContain("invite-secret-token");
        redacted.Should().NotContain("playback-ticket-xyz");
        redacted.Should().NotContain("comms-ticket-xyz");
        redacted.Should().NotContain("654321");
        redacted.Should().NotContain("998877");
        redacted.Should().NotContain("Dela Cruz");
        redacted.Should().NotContain("123456789012");
        redacted.Should().NotContain("chest pain");

        redacted.Should().Contain(AuditRedactionEngine.SecretRedactedToken);
        redacted.Should().Contain(AuditRedactionEngine.ClinicalRedactedToken);
        redacted.Should().Contain("D*** C***, J***");
        redacted.Should().Contain("12-****8901-2");
    }

    [Fact]
    public void WormAuditDbGuard_EnforcesAppendOnly_AndBuildsPostgresTriggerSql()
    {
        var options = new DbContextOptionsBuilder<TestAuditDbContext>()
            .UseInMemoryDatabase($"worm_guard_test_{Guid.NewGuid()}")
            .Options;

        using var db = new TestAuditDbContext(options);

        // Added with IsDeleted = false passes
        var valid = new TestAuditEntity { IsDeleted = false };
        db.AuditLogs.Add(valid);
        db.EnforceWorm();
        db.SaveChanges();

        // Modified throws WORM error
        valid.Action = "Tampered";
        db.AuditLogs.Update(valid);
        FluentActions.Invoking(() => db.EnforceWorm())
            .Should().Throw<InvalidOperationException>()
            .WithMessage("*append-only (WORM)*Modified*");

        db.ChangeTracker.Clear();

        // Deleted throws WORM error
        var toDelete = db.AuditLogs.Find(valid.Id)!;
        db.AuditLogs.Remove(toDelete);
        FluentActions.Invoking(() => db.EnforceWorm())
            .Should().Throw<InvalidOperationException>()
            .WithMessage("*append-only (WORM)*Deleted*");

        db.ChangeTracker.Clear();

        // Added with IsDeleted = true throws WORM error
        db.AuditLogs.Add(new TestAuditEntity { IsDeleted = true });
        FluentActions.Invoking(() => db.EnforceWorm())
            .Should().Throw<InvalidOperationException>()
            .WithMessage("*append-only (WORM)*Added*");

        // Trigger DDL & SQL identifier guard
        var createSql = WormAuditDbGuard.BuildPostgresWormTriggerSql("public", "AuditEntries");
        createSql.Should().Contain("BEFORE UPDATE OR DELETE ON public.\"AuditEntries\"");
        createSql.Should().Contain("trg_auditentries_worm");

        var dropSql = WormAuditDbGuard.BuildDropPostgresWormTriggerSql("public", "AuditEntries");
        dropSql.Should().Contain("DROP TRIGGER IF EXISTS trg_auditentries_worm");

        FluentActions.Invoking(() => WormAuditDbGuard.BuildPostgresWormTriggerSql("public; DROP TABLE users;--", "AuditEntries"))
            .Should().Throw<ArgumentException>();
    }

    [Fact]
    public void AuditHttpContextResolver_ExtractsClaimsHeadersAndCorrelation()
    {
        var facilityId = Guid.NewGuid();
        var actorId = Guid.NewGuid();

        var httpContext = new DefaultHttpContext();
        httpContext.Request.Headers["X-Forwarded-For"] = "203.177.10.5, 10.0.0.1";
        httpContext.Request.Headers.UserAgent = "Mozilla/5.0 ClinicEz-Test";
        httpContext.Request.Headers["X-Correlation-Id"] = "corr-abc-123";
        httpContext.TraceIdentifier = "trace-fallback";
        httpContext.User = new ClaimsPrincipal(new ClaimsIdentity(new[]
        {
            new Claim("tenant_id", "tenant_ph_01"),
            new Claim("clinic_id", facilityId.ToString()),
            new Claim("sub", actorId.ToString()),
            new Claim("name", "Nurse Reyes"),
            new Claim("staff_role", "Nurse")
        }, "TestAuth"));

        var resolved = AuditHttpContextResolver.Resolve(httpContext);

        resolved.TenantId.Should().Be("tenant_ph_01");
        resolved.FacilityId.Should().Be(facilityId);
        resolved.ActorId.Should().Be(actorId);
        resolved.ActorName.Should().Be("Nurse Reyes");
        resolved.ActorRole.Should().Be("Nurse");
        resolved.ClientIpAddress.Should().Be("203.177.10.5");
        resolved.UserAgent.Should().Be("Mozilla/5.0 ClinicEz-Test");
        resolved.CorrelationId.Should().Be("corr-abc-123");
        resolved.TraceId.Should().NotBeNullOrWhiteSpace();
    }

    private static TestChainEntry BuildChainedEntry(Guid facilityId, long seq, string prevHash, string description)
    {
        var entry = new TestChainEntry
        {
            FacilityId = facilityId,
            SequenceNumber = seq,
            PreviousHash = prevHash,
            Description = description
        };
        entry.EntryHash = AuditHashChain.ComputeEntryHash(entry);
        return entry;
    }
}
