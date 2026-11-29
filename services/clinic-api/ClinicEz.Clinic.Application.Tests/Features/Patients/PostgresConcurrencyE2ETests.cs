using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Exceptions;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Appointments;
using ClinicEz.Clinic.Application.Features.Billing.Commands;
using ClinicEz.Clinic.Application.Features.Documents.Commands;
using ClinicEz.Clinic.Application.Features.Patients.Commands;
using ClinicEz.Clinic.Application.Features.Queue.Commands;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Clinic.Infrastructure.Persistence.Interceptors;
using ClinicEz.Clinic.Infrastructure.Persistence.Repositories;
using ClinicEz.Clinic.Infrastructure.Services;
using ClinicEz.Shared.Documents.Security;
using ClinicEz.Shared.Exceptions;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using NSubstitute;
using Sieve.Services;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Features.Patients;

/// <summary>
/// End-to-end PostgreSQL 17 multi-connection concurrency & race-condition simulation across
/// Patients, Queue, Direct Visits, Appointments, Billing, and Medical Certificates.
/// Executes when CLINICEZ_TEST_PG_CONN is provided (against a real PostgreSQL 17 database
/// with full EF Core migrations, unique indexes, and exclusion constraints).
/// </summary>
public sealed class PostgresConcurrencyE2ETests
{
    private static string? GetPostgresConn() =>
        Environment.GetEnvironmentVariable("CLINICEZ_TEST_PG_CONN");

    private static IClinicContext CreateClinicContext(Guid clinicId, string tenantId)
    {
        var ctx = Substitute.For<IClinicContext>();
        ctx.ClinicId.Returns(clinicId);
        ctx.TenantId.Returns(tenantId);
        ctx.StaffId.Returns(Guid.NewGuid());
        ctx.StaffName.Returns("PostgreSQL Concurrency E2E Tester");
        return ctx;
    }

    private static (ApplicationDbContext Db, UnitOfWork Uow, ISieveProcessor Sieve) CreatePgContext(
        string connString,
        IClinicContext clinicContext)
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new[] { new KeyValuePair<string, string?>("DbSchema", "public") })
            .Build();

        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseNpgsql(
                connString,
                npgsql => npgsql.MigrationsHistoryTable("__EFMigrationsHistory", "public"))
            .AddInterceptors(
                new SoftDeleteSaveChangesInterceptor(),
                new ClinicPortalProjectionInterceptor(),
                new DomainEventDispatchSaveChangesInterceptor(Substitute.For<IServiceProvider>()))
            .Options;

        var db = new ApplicationDbContext(options, config, clinicContext);
        var sieve = Substitute.For<ISieveProcessor>();
        var uow = new UnitOfWork(db, sieve, Substitute.For<IProductRepository>());
        return (db, uow, sieve);
    }

    [Fact]
    public async Task PostgreSql17_FullClinicConcurrencySimulation_All7BurstsPassWithZeroDuplicatesAndZero500s()
    {
        var connString = GetPostgresConn();
        if (string.IsNullOrWhiteSpace(connString))
        {
            return; // Opt-in real PostgreSQL 17 E2E harness via CLINICEZ_TEST_PG_CONN
        }

        var clinicId = Guid.NewGuid();
        var tenantId = $"pg_race_{Guid.NewGuid():N}";
        var clinicCtx = CreateClinicContext(clinicId, tenantId);

        // Apply full EF Core migrations on real PostgreSQL 17
        var (migDb, _, _) = CreatePgContext(connString, clinicCtx);
        await using (migDb)
        {
            await migDb.Database.MigrateAsync();

            // Seed FacilitySettings in ClinicDesk mode so local payment concurrency can be exercised directly
            await migDb.Set<FacilitySettings>().AddAsync(new FacilitySettings
            {
                Id = Guid.NewGuid(),
                TenantId = tenantId,
                ClinicId = clinicId,
                ClinicName = "Concurrency PG17 Test Clinic",
                CashierMode = "ClinicDesk"
            });
            await migDb.SaveChangesAsync();
        }

        // ── BURST 1: 8 simultaneous Register + SendToTriage (auto PatientCode + sequential QueueNumber) ──
        var burst1Results = await Task.WhenAll(Enumerable.Range(1, 8).Select(async i =>
        {
            var (db, uow, sieve) = CreatePgContext(connString, clinicCtx);
            await using var dbScope = db;
            var handler = new RegisterClinicPatientCommandHandler(
                new Repository<Patient>(db, sieve),
                uow,
                clinicCtx,
                queueRepo: new Repository<QueueItem>(db, sieve),
                codeGenerator: new PatientCodeGenerator(db));

            return await handler.Handle(new RegisterClinicPatientCommand(
                FirstName: $"AutoBurst{i}",
                LastName: "ConcurrencyPg",
                MiddleName: null,
                Suffix: null,
                DateOfBirth: new DateOnly(1991, 4, i),
                Sex: "Male",
                CivilStatus: "Single",
                ContactNumber: $"0917888000{i}",
                Email: null,
                AddressLine: null,
                Barangay: null,
                City: null,
                Province: null,
                EmergencyContactName: null,
                EmergencyContactPhone: null,
                EmergencyContactRelationship: null,
                PhilHealthNumber: null,
                SeniorCitizenId: null,
                PwdId: null,
                BloodType: "O+",
                Allergies: null,
                ChronicConditions: null,
                Alerts: null,
                SendToTriage: true,
                Priority: "Routine",
                ChiefComplaint: "Routine Checkup"), CancellationToken.None);
        }));

        burst1Results.Select(r => r.PatientCode).Distinct().Should().HaveCount(8,
            "8 simultaneous PostgreSQL registrations must produce 8 strictly unique PAT-YYYY-XXXXX codes");
        burst1Results.Select(r => r.ActiveQueueTicket).Distinct().Should().HaveCount(8,
            "8 simultaneous PostgreSQL Register & Queue calls must produce 8 strictly unique queue tickets");

        // ── BURST 2: 5 simultaneous Register with IDENTICAL explicit PatientCode ──
        var burst2Winners = new ConcurrentBag<(Guid Id, string FullName, DateTime? UpdatedAt)>();
        var burst2Conflicts = new ConcurrentBag<DuplicatePatientCodeConflictException>();

        await Task.WhenAll(Enumerable.Range(1, 5).Select(async i =>
        {
            var (db, uow, sieve) = CreatePgContext(connString, clinicCtx);
            await using var dbScope = db;
            var handler = new RegisterClinicPatientCommandHandler(
                new Repository<Patient>(db, sieve),
                uow,
                clinicCtx,
                codeGenerator: new PatientCodeGenerator(db));

            try
            {
                var created = await handler.Handle(new RegisterClinicPatientCommand(
                    FirstName: $"DupCode{i}",
                    LastName: "ConcurrencyPg",
                    MiddleName: null,
                    Suffix: null,
                    DateOfBirth: new DateOnly(1992, 5, i),
                    Sex: "Female",
                    CivilStatus: "Single",
                    ContactNumber: $"0917888100{i}",
                    Email: null,
                    AddressLine: null,
                    Barangay: null,
                    City: null,
                    Province: null,
                    EmergencyContactName: null,
                    EmergencyContactPhone: null,
                    EmergencyContactRelationship: null,
                    PhilHealthNumber: null,
                    SeniorCitizenId: null,
                    PwdId: null,
                    BloodType: null,
                    Allergies: null,
                    ChronicConditions: null,
                    Alerts: null,
                    PatientCode: "PAT-RACE-PG-001"), CancellationToken.None);

                burst2Winners.Add((created.Id, created.FullName, created.UpdatedAt));
            }
            catch (DuplicatePatientCodeConflictException ex)
            {
                burst2Conflicts.Add(ex);
            }
        }));

        burst2Winners.Should().HaveCount(1, "only 1 concurrent registration with an explicit PatientCode may succeed in PostgreSQL");
        burst2Conflicts.Should().HaveCount(4, "all 4 competing registrations must map to 409 DUPLICATE_PATIENT_CODE without 500s");
        var winner = burst2Winners.Single();

        // ── BURST 3: 5 simultaneous CheckInPatient for the SAME patient ──
        var checkInWinners = new ConcurrentBag<string>();
        var checkInConflicts = new ConcurrentBag<ActiveQueueTicketConflictException>();
        var queueDate = new DateOnly(2026, 11, 28);

        await Task.WhenAll(Enumerable.Range(1, 5).Select(async _ =>
        {
            var (db, uow, sieve) = CreatePgContext(connString, clinicCtx);
            await using var dbScope = db;
            var handler = new CheckInPatientCommandHandler(
                new Repository<QueueItem>(db, sieve),
                new Repository<Appointment>(db, sieve),
                uow,
                clinicCtx,
                Substitute.For<IClinicIdentityProvider>(),
                Substitute.For<IPatientAppointmentPublisher>());

            try
            {
                var ticket = await handler.Handle(new CheckInPatientCommand(
                    PatientId: winner.Id,
                    PatientName: winner.FullName,
                    QueueDate: queueDate,
                    VisitType: VisitType.RoutineCheckup), CancellationToken.None);
                checkInWinners.Add(ticket.QueueNumber);
            }
            catch (ActiveQueueTicketConflictException ex)
            {
                checkInConflicts.Add(ex);
            }
        }));

        checkInWinners.Should().HaveCount(1);
        checkInConflicts.Should().HaveCount(4);

        // ── BURST 4: 5 simultaneous EnsureDirectVisit for a fresh patient ──
        var directPatient = burst1Results[0];
        var directDate = new DateOnly(2026, 11, 29);
        var directResults = await Task.WhenAll(Enumerable.Range(1, 5).Select(async _ =>
        {
            var (db, uow, sieve) = CreatePgContext(connString, clinicCtx);
            await using var dbScope = db;
            var handler = new EnsureDirectVisitCommandHandler(
                new Repository<QueueItem>(db, sieve),
                uow,
                clinicCtx);

            return await handler.Handle(new EnsureDirectVisitCommand(
                PatientId: directPatient.Id,
                PatientName: directPatient.FullName,
                QueueDate: directDate,
                VisitType: VisitType.RoutineCheckup), CancellationToken.None);
        }));

        directResults.Select(r => r.Id).Distinct().Should().HaveCount(1);
        directResults.Select(r => r.QueueNumber).Distinct().Should().Equal("DV-001");

        // ── BURST 5: 6 simultaneous UpdateClinicPatient with SAME ExpectedUpdatedAt ──
        var updateWinners = new ConcurrentBag<string>();
        var updateConflicts = new ConcurrentBag<ConcurrencyConflictException>();

        await Task.WhenAll(Enumerable.Range(1, 6).Select(async i =>
        {
            var (db, uow, sieve) = CreatePgContext(connString, clinicCtx);
            await using var dbScope = db;
            var handler = new UpdateClinicPatientCommandHandler(
                new Repository<Patient>(db, sieve),
                uow,
                clinicContext: clinicCtx);

            try
            {
                var updated = await handler.Handle(new UpdateClinicPatientCommand(
                    Id: winner.Id,
                    FirstName: "DupCodeWinner",
                    LastName: "ConcurrencyPg",
                    MiddleName: $"Edit{i}",
                    Suffix: null,
                    DateOfBirth: new DateOnly(1992, 5, 1),
                    Sex: "Female",
                    CivilStatus: "Single",
                    ContactNumber: "09178881001",
                    Email: null,
                    ExpectedUpdatedAt: winner.UpdatedAt), CancellationToken.None);
                updateWinners.Add(updated.MiddleName ?? "");
            }
            catch (ConcurrencyConflictException ex)
            {
                updateConflicts.Add(ex);
            }
        }));

        updateWinners.Should().HaveCount(1);
        updateConflicts.Should().HaveCount(5);

        // ── BURST 6: 6 simultaneous CreateAppointment for the SAME doctor & slot ──
        var doctorId = Guid.NewGuid();
        var futureSlot = DateTime.UtcNow.Date.AddDays(10).AddHours(9);
        var aptWinners = new ConcurrentBag<Guid>();
        var aptConflicts = new ConcurrentBag<ConflictException>();

        await Task.WhenAll(Enumerable.Range(1, 6).Select(async i =>
        {
            var (db, uow, sieve) = CreatePgContext(connString, clinicCtx);
            await using var dbScope = db;
            var handler = new CreateAppointmentCommandHandler(
                new Repository<Appointment>(db, sieve),
                uow,
                clinicCtx);

            try
            {
                var apt = await handler.Handle(new CreateAppointmentCommand(
                    PatientId: burst1Results[i].Id,
                    PatientName: burst1Results[i].FullName,
                    DoctorId: doctorId,
                    DoctorName: "Dr. Concurrency Guard",
                    ScheduledAt: futureSlot,
                    DurationMinutes: 30,
                    ServiceType: "Routine Checkup"), CancellationToken.None);
                aptWinners.Add(apt.Id);
            }
            catch (ConflictException ex)
            {
                aptConflicts.Add(ex);
            }
        }));

        aptWinners.Should().HaveCount(1);
        aptConflicts.Should().HaveCount(5);

        // ── BURST 7: 6 simultaneous Invoices + 5 simultaneous Full Payments + 6 simultaneous Med Certs ──
        var billingPub = Substitute.For<IBillingRequestPublisher>();
        var createdInvoices = await Task.WhenAll(Enumerable.Range(0, 6).Select(async i =>
        {
            var (db, uow, sieve) = CreatePgContext(connString, clinicCtx);
            await using var dbScope = db;
            var handler = new CreateInvoiceCommandHandler(
                new Repository<Invoice>(db, sieve),
                new Repository<Patient>(db, sieve),
                new Repository<ConsultationEncounter>(db, sieve),
                new Repository<FacilitySettings>(db, sieve),
                uow,
                clinicCtx,
                billingPub);

            return await handler.Handle(new CreateInvoiceCommand(
                patientId: burst1Results[i].Id,
                patientName: burst1Results[i].FullName), CancellationToken.None);
        }));

        createdInvoices.Select(inv => inv.InvoiceNumber).Distinct().Should().HaveCount(6);

        var targetInvoice = createdInvoices[0];
        var payWinners = new ConcurrentBag<string>();
        var payRejections = new ConcurrentBag<BadRequestException>();

        await Task.WhenAll(Enumerable.Range(1, 5).Select(async _ =>
        {
            var (db, uow, sieve) = CreatePgContext(connString, clinicCtx);
            await using var dbScope = db;
            var handler = new RecordPaymentCommandHandler(
                new Repository<Invoice>(db, sieve),
                new Repository<PaymentRecord>(db, sieve),
                uow,
                clinicCtx);

            try
            {
                var paid = await handler.Handle(new RecordPaymentCommand(
                    InvoiceId: targetInvoice.Id,
                    Amount: targetInvoice.NetAmount,
                    Method: PaymentMethod.Cash), CancellationToken.None);
                payWinners.Add(paid.Payments.Last().PaymentNumber);
            }
            catch (BadRequestException ex)
            {
                payRejections.Add(ex);
            }
        }));

        payWinners.Should().HaveCount(1, "an invoice must NEVER be double-charged under concurrent payments in PostgreSQL");
        payRejections.Should().HaveCount(4);

        var security = new DocumentSecurityService();
        var emptyConfig = new ConfigurationBuilder().Build();
        var medCerts = await Task.WhenAll(Enumerable.Range(0, 6).Select(async i =>
        {
            var (db, uow, sieve) = CreatePgContext(connString, clinicCtx);
            await using var dbScope = db;
            var handler = new IssueMedicalCertificateCommandHandler(
                new Repository<MedicalCertificate>(db, sieve),
                uow,
                clinicCtx,
                Substitute.For<IClinicIdentityProvider>(),
                Substitute.For<IPatientDocumentPublisher>(),
                security,
                emptyConfig);

            return await handler.Handle(new IssueMedicalCertificateCommand(
                PatientId: burst1Results[i].Id,
                PatientName: burst1Results[i].FullName,
                ConsultationId: null,
                DoctorId: doctorId,
                DoctorName: "Dr. Concurrency Guard",
                PrcLicenseNumber: "0123456",
                PtrNumber: null,
                Diagnosis: "Fit to work",
                ClinicalFindings: "Normal"), CancellationToken.None);
        }));

        medCerts.Select(c => c.CertificateNumber).Distinct().Should().HaveCount(6);
    }
}
