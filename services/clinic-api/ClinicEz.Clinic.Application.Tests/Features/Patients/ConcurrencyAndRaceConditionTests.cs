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
using ClinicEz.Shared.Documents.Security;
using ClinicEz.Shared.Exceptions;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using NSubstitute;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Features.Patients;

public sealed class ConcurrencyAndRaceConditionTests
{
    private (ApplicationDbContext Context, IUnitOfWork Uow, Sieve.Services.ISieveProcessor Sieve) CreateScopedContext(
        string sharedDbName,
        IClinicContext clinicContext)
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new[] { new KeyValuePair<string, string?>("DbSchema", "public") })
            .Build();

        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase(sharedDbName)
            .Options;

        var context = new ApplicationDbContext(options, config, clinicContext);
        var sieve = Substitute.For<Sieve.Services.ISieveProcessor>();
        var productRepo = Substitute.For<IProductRepository>();
        var uow = new UnitOfWork(context, sieve, productRepo);
        return (context, uow, sieve);
    }

    private static IClinicContext CreateClinicContext(Guid clinicId, string tenantId = "tenant_race_test")
    {
        var ctx = Substitute.For<IClinicContext>();
        ctx.ClinicId.Returns(clinicId);
        ctx.TenantId.Returns(tenantId);
        ctx.StaffId.Returns(Guid.NewGuid());
        ctx.StaffName.Returns("Nurse Race Tester");
        return ctx;
    }

    [Fact]
    public async Task UpdatePatient_StaleExpectedUpdatedAt_ThrowsConcurrencyConflict()
    {
        var dbName = $"Race_StaleUpdate_{Guid.NewGuid():N}";
        var clinicCtx = CreateClinicContext(Guid.NewGuid());

        var (ctx0, uow0, sieve0) = CreateScopedContext(dbName, clinicCtx);
        var regHandler = new RegisterClinicPatientCommandHandler(
            TestDbHelper.CreateRepository<Patient>(ctx0, sieve0), uow0, clinicCtx);

        var registered = await regHandler.Handle(new RegisterClinicPatientCommand(
            FirstName: "Elena",
            LastName: "Vargas",
            MiddleName: null,
            Suffix: null,
            DateOfBirth: new DateOnly(1990, 5, 12),
            Sex: "Female",
            CivilStatus: "Single",
            ContactNumber: "09171234567",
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
            Alerts: null), CancellationToken.None);

        var initialVersion = registered.UpdatedAt;
        initialVersion.Should().NotBeNull();

        // First update succeeds with initialVersion
        var (ctx1, uow1, sieve1) = CreateScopedContext(dbName, clinicCtx);
        var update1 = new UpdateClinicPatientCommandHandler(
            TestDbHelper.CreateRepository<Patient>(ctx1, sieve1), uow1, clinicContext: clinicCtx);
        var firstSaved = await update1.Handle(new UpdateClinicPatientCommand(
            Id: registered.Id,
            FirstName: "Elena",
            LastName: "Vargas-Updated",
            MiddleName: null,
            Suffix: null,
            DateOfBirth: new DateOnly(1990, 5, 12),
            Sex: "Female",
            CivilStatus: "Married",
            ContactNumber: "09171234567",
            Email: null,
            ExpectedUpdatedAt: initialVersion), CancellationToken.None);

        firstSaved.UpdatedAt.Should().BeAfter(initialVersion!.Value);

        // Second update using stale initialVersion must throw 409 ConcurrencyConflictException
        var (ctx2, uow2, sieve2) = CreateScopedContext(dbName, clinicCtx);
        var update2 = new UpdateClinicPatientCommandHandler(
            TestDbHelper.CreateRepository<Patient>(ctx2, sieve2), uow2, clinicContext: clinicCtx);

        Func<Task> staleAct = () => update2.Handle(new UpdateClinicPatientCommand(
            Id: registered.Id,
            FirstName: "Elena",
            LastName: "Vargas-Stale",
            MiddleName: null,
            Suffix: null,
            DateOfBirth: new DateOnly(1990, 5, 12),
            Sex: "Female",
            CivilStatus: "Single",
            ContactNumber: "09171234567",
            Email: null,
            ExpectedUpdatedAt: initialVersion), CancellationToken.None);

        var ex = await staleAct.Should().ThrowAsync<ConcurrencyConflictException>();
        ex.Which.EntityType.Should().Be("Patient");
        ex.Which.EntityId.Should().Be(registered.Id);
    }

    [Fact]
    public async Task UpdatePatient_ConcurrentParallelUpdatesWithSameExpectedUpdatedAt_ExactlyOneSucceedsAndOthersThrow409()
    {
        var dbName = $"Race_ParallelUpdate_{Guid.NewGuid():N}";
        var clinicCtx = CreateClinicContext(Guid.NewGuid());

        var (ctx0, uow0, sieve0) = CreateScopedContext(dbName, clinicCtx);
        var regHandler = new RegisterClinicPatientCommandHandler(
            TestDbHelper.CreateRepository<Patient>(ctx0, sieve0), uow0, clinicCtx);

        var registered = await regHandler.Handle(new RegisterClinicPatientCommand(
            FirstName: "Marco",
            LastName: "Reyes",
            MiddleName: null,
            Suffix: null,
            DateOfBirth: new DateOnly(1988, 3, 20),
            Sex: "Male",
            CivilStatus: "Single",
            ContactNumber: "09175551111",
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
            BloodType: "A+",
            Allergies: null,
            ChronicConditions: null,
            Alerts: null), CancellationToken.None);

        var sharedVersion = registered.UpdatedAt;
        const int workers = 6;
        var successes = new ConcurrentBag<string>();
        var conflicts = new ConcurrentBag<ConcurrencyConflictException>();

        await Task.WhenAll(Enumerable.Range(1, workers).Select(async i =>
        {
            var (ctx, uow, sieve) = CreateScopedContext(dbName, clinicCtx);
            var handler = new UpdateClinicPatientCommandHandler(
                TestDbHelper.CreateRepository<Patient>(ctx, sieve), uow, clinicContext: clinicCtx);
            try
            {
                var updated = await handler.Handle(new UpdateClinicPatientCommand(
                    Id: registered.Id,
                    FirstName: "Marco",
                    LastName: $"Reyes-Worker{i}",
                    MiddleName: null,
                    Suffix: null,
                    DateOfBirth: new DateOnly(1988, 3, 20),
                    Sex: "Male",
                    CivilStatus: "Single",
                    ContactNumber: "09175551111",
                    Email: null,
                    ExpectedUpdatedAt: sharedVersion), CancellationToken.None);
                successes.Add(updated.LastName);
            }
            catch (ConcurrencyConflictException conflictEx)
            {
                conflicts.Add(conflictEx);
            }
        }));

        successes.Should().HaveCount(1, "only one concurrent edit with the same ExpectedUpdatedAt may succeed");
        conflicts.Should().HaveCount(workers - 1, "all other concurrent edits must receive 409 CONCURRENCY_CONFLICT");
    }

    [Fact]
    public async Task RegisterPatientAndSendToTriage_ConcurrentBurst_GeneratesStrictlyUniqueQueueTickets()
    {
        var dbName = $"Race_RegisterQueue_{Guid.NewGuid():N}";
        var clinicCtx = CreateClinicContext(Guid.NewGuid());
        const int workers = 8;

        var results = await Task.WhenAll(Enumerable.Range(1, workers).Select(async i =>
        {
            var (ctx, uow, sieve) = CreateScopedContext(dbName, clinicCtx);
            var handler = new RegisterClinicPatientCommandHandler(
                TestDbHelper.CreateRepository<Patient>(ctx, sieve),
                uow,
                clinicCtx,
                queueRepo: TestDbHelper.CreateRepository<QueueItem>(ctx, sieve));

            return await handler.Handle(new RegisterClinicPatientCommand(
                FirstName: $"Burst{i}",
                LastName: "Concurrency",
                MiddleName: null,
                Suffix: null,
                DateOfBirth: new DateOnly(1992, 1, Math.Min(28, i)),
                Sex: "Male",
                CivilStatus: "Single",
                ContactNumber: $"0917000{i:D4}",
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
                SendToTriage: true,
                Priority: "Routine",
                ChiefComplaint: "Routine Checkup"), CancellationToken.None);
        }));

        var tickets = results.Select(r => r.ActiveQueueTicket).ToList();
        tickets.Should().OnlyContain(t => !string.IsNullOrWhiteSpace(t));
        tickets.Distinct().Should().HaveCount(workers, "every concurrent Register & Queue must receive a strictly unique queue number");
    }

    [Fact]
    public async Task CheckInPatient_ConcurrentSamePatient_ExactlyOneSucceedsAndOthersThrowActiveConflict()
    {
        var dbName = $"Race_SamePatientCheckIn_{Guid.NewGuid():N}";
        var clinicCtx = CreateClinicContext(Guid.NewGuid());
        var patientId = Guid.NewGuid();
        var identity = Substitute.For<IClinicIdentityProvider>();
        var appointmentPub = Substitute.For<IPatientAppointmentPublisher>();
        var queueDate = new DateOnly(2026, 11, 28);

        const int workers = 6;
        var issuedTickets = new ConcurrentBag<string>();
        var conflicts = new ConcurrentBag<ActiveQueueTicketConflictException>();

        await Task.WhenAll(Enumerable.Range(1, workers).Select(async _ =>
        {
            var (ctx, uow, sieve) = CreateScopedContext(dbName, clinicCtx);
            var handler = new CheckInPatientCommandHandler(
                TestDbHelper.CreateRepository<QueueItem>(ctx, sieve),
                TestDbHelper.CreateRepository<Appointment>(ctx, sieve),
                uow,
                clinicCtx,
                identity,
                appointmentPub);

            try
            {
                var dto = await handler.Handle(new CheckInPatientCommand(
                    PatientId: patientId,
                    PatientName: "Maria Santos",
                    QueueDate: queueDate,
                    VisitType: VisitType.RoutineCheckup), CancellationToken.None);
                issuedTickets.Add(dto.QueueNumber);
            }
            catch (ActiveQueueTicketConflictException ex)
            {
                conflicts.Add(ex);
            }
        }));

        issuedTickets.Should().HaveCount(1);
        conflicts.Should().HaveCount(workers - 1);
    }

    [Fact]
    public async Task CheckInPatient_ConcurrentDifferentPatients_GeneratesStrictlyUniqueSequentialTickets()
    {
        var dbName = $"Race_MultiPatientCheckIn_{Guid.NewGuid():N}";
        var clinicCtx = CreateClinicContext(Guid.NewGuid());
        var identity = Substitute.For<IClinicIdentityProvider>();
        var appointmentPub = Substitute.For<IPatientAppointmentPublisher>();
        var queueDate = new DateOnly(2026, 11, 28);
        const int workers = 10;

        var results = await Task.WhenAll(Enumerable.Range(1, workers).Select(async i =>
        {
            var (ctx, uow, sieve) = CreateScopedContext(dbName, clinicCtx);
            var handler = new CheckInPatientCommandHandler(
                TestDbHelper.CreateRepository<QueueItem>(ctx, sieve),
                TestDbHelper.CreateRepository<Appointment>(ctx, sieve),
                uow,
                clinicCtx,
                identity,
                appointmentPub);

            return await handler.Handle(new CheckInPatientCommand(
                PatientId: Guid.NewGuid(),
                PatientName: $"Patient {i}",
                QueueDate: queueDate,
                VisitType: VisitType.RoutineCheckup), CancellationToken.None);
        }));

        results.Select(r => r.QueueNumber).Distinct().Should().HaveCount(workers);
        results.Select(r => r.SequenceNumber).OrderBy(x => x).Should().Equal(Enumerable.Range(1, workers));
    }

    [Fact]
    public async Task EnsureDirectVisit_ConcurrentSamePatient_ReusesSingleDirectVisitTicket()
    {
        var dbName = $"Race_DirectVisit_{Guid.NewGuid():N}";
        var clinicCtx = CreateClinicContext(Guid.NewGuid());
        var patientId = Guid.NewGuid();
        var queueDate = new DateOnly(2026, 11, 28);
        const int workers = 6;

        var results = await Task.WhenAll(Enumerable.Range(1, workers).Select(async _ =>
        {
            var (ctx, uow, sieve) = CreateScopedContext(dbName, clinicCtx);
            var handler = new EnsureDirectVisitCommandHandler(
                TestDbHelper.CreateRepository<QueueItem>(ctx, sieve),
                uow,
                clinicCtx);

            return await handler.Handle(new EnsureDirectVisitCommand(
                PatientId: patientId,
                PatientName: "Direct Visit Patient",
                QueueDate: queueDate,
                VisitType: VisitType.RoutineCheckup), CancellationToken.None);
        }));

        results.Select(r => r.Id).Distinct().Should().HaveCount(1, "concurrent direct-visit calls for the same patient must reuse the same single DV ticket");
        results.Select(r => r.QueueNumber).Distinct().Should().Equal("DV-001");
    }

    [Fact]
    public async Task CreateAppointment_ConcurrentSameDoctorAndSlot_ExactlyOneSucceedsAndOthersThrowConflict()
    {
        var dbName = $"Race_AppointmentSlot_{Guid.NewGuid():N}";
        var clinicCtx = CreateClinicContext(Guid.NewGuid());
        var doctorId = Guid.NewGuid();
        var targetSlot = DateTime.UtcNow.Date.AddDays(3).AddHours(10);
        const int workers = 6;

        var booked = new ConcurrentBag<Guid>();
        var conflicts = new ConcurrentBag<ConflictException>();

        await Task.WhenAll(Enumerable.Range(1, workers).Select(async i =>
        {
            var (ctx, uow, sieve) = CreateScopedContext(dbName, clinicCtx);
            var handler = new CreateAppointmentCommandHandler(
                TestDbHelper.CreateRepository<Appointment>(ctx, sieve),
                uow,
                clinicCtx);

            try
            {
                var dto = await handler.Handle(new CreateAppointmentCommand(
                    PatientId: Guid.NewGuid(),
                    PatientName: $"Patient {i}",
                    DoctorId: doctorId,
                    DoctorName: "Dr. Race Guard",
                    ScheduledAt: targetSlot,
                    DurationMinutes: 30,
                    ServiceType: "Routine Checkup"), CancellationToken.None);
                booked.Add(dto.Id);
            }
            catch (ConflictException ex)
            {
                conflicts.Add(ex);
            }
        }));

        booked.Should().HaveCount(1, "only one patient may book a doctor's time slot concurrently");
        conflicts.Should().HaveCount(workers - 1);
    }

    [Fact]
    public async Task RecordPayment_ConcurrentFullPaymentsOnSameInvoice_ExactlyOneSucceedsAndNeverDoubleCharges()
    {
        var dbName = $"Race_RecordPayment_{Guid.NewGuid():N}";
        var clinicId = Guid.NewGuid();
        var clinicCtx = CreateClinicContext(clinicId);
        var billingPub = Substitute.For<IBillingRequestPublisher>();

        var (ctx0, uow0, sieve0) = CreateScopedContext(dbName, clinicCtx);
        var invoiceHandler = new CreateInvoiceCommandHandler(
            TestDbHelper.CreateRepository<Invoice>(ctx0, sieve0),
            TestDbHelper.CreateRepository<Patient>(ctx0, sieve0),
            TestDbHelper.CreateRepository<ConsultationEncounter>(ctx0, sieve0),
            uow0,
            clinicCtx,
            billingPub);

        var createdInvoice = await invoiceHandler.Handle(new CreateInvoiceCommand(
            patientId: Guid.NewGuid(),
            patientName: "Billing Race Patient"), CancellationToken.None);

        const int workers = 5;
        var paidReceipts = new ConcurrentBag<string>();
        var rejections = new ConcurrentBag<BadRequestException>();

        await Task.WhenAll(Enumerable.Range(1, workers).Select(async _ =>
        {
            var (ctx, uow, sieve) = CreateScopedContext(dbName, clinicCtx);
            var payHandler = new RecordPaymentCommandHandler(
                TestDbHelper.CreateRepository<Invoice>(ctx, sieve),
                TestDbHelper.CreateRepository<PaymentRecord>(ctx, sieve),
                uow,
                clinicCtx);

            try
            {
                var dto = await payHandler.Handle(new RecordPaymentCommand(
                    InvoiceId: createdInvoice.Id,
                    Amount: createdInvoice.NetAmount,
                    Method: PaymentMethod.Cash), CancellationToken.None);
                paidReceipts.Add(dto.Payments.Last().PaymentNumber);
            }
            catch (BadRequestException ex)
            {
                rejections.Add(ex);
            }
        }));

        paidReceipts.Should().HaveCount(1, "an invoice must never be double-charged under concurrent cashier clicks");
        rejections.Should().HaveCount(workers - 1);
    }

    [Fact]
    public async Task CreateInvoice_ConcurrentDifferentPatients_GeneratesStrictlyUniqueInvoiceNumbers()
    {
        var dbName = $"Race_CreateInvoice_{Guid.NewGuid():N}";
        var clinicCtx = CreateClinicContext(Guid.NewGuid());
        var billingPub = Substitute.For<IBillingRequestPublisher>();
        const int workers = 8;

        var invoices = await Task.WhenAll(Enumerable.Range(1, workers).Select(async i =>
        {
            var (ctx, uow, sieve) = CreateScopedContext(dbName, clinicCtx);
            var handler = new CreateInvoiceCommandHandler(
                TestDbHelper.CreateRepository<Invoice>(ctx, sieve),
                TestDbHelper.CreateRepository<Patient>(ctx, sieve),
                TestDbHelper.CreateRepository<ConsultationEncounter>(ctx, sieve),
                uow,
                clinicCtx,
                billingPub);

            return await handler.Handle(new CreateInvoiceCommand(
                patientId: Guid.NewGuid(),
                patientName: $"Walk-in {i}"), CancellationToken.None);
        }));

        invoices.Select(i => i.InvoiceNumber).Distinct().Should().HaveCount(workers);
    }

    [Fact]
    public async Task IssueMedicalCertificate_ConcurrentBurst_GeneratesStrictlyUniqueCertificateNumbers()
    {
        var dbName = $"Race_MedCert_{Guid.NewGuid():N}";
        var clinicCtx = CreateClinicContext(Guid.NewGuid());
        var identity = Substitute.For<IClinicIdentityProvider>();
        var docPub = Substitute.For<IPatientDocumentPublisher>();
        var security = new DocumentSecurityService();
        var config = new ConfigurationBuilder().Build();
        const int workers = 6;

        var certs = await Task.WhenAll(Enumerable.Range(1, workers).Select(async i =>
        {
            var (ctx, uow, sieve) = CreateScopedContext(dbName, clinicCtx);
            var handler = new IssueMedicalCertificateCommandHandler(
                TestDbHelper.CreateRepository<MedicalCertificate>(ctx, sieve),
                uow,
                clinicCtx,
                identity,
                docPub,
                security,
                config);

            return await handler.Handle(new IssueMedicalCertificateCommand(
                PatientId: Guid.NewGuid(),
                PatientName: $"Cert Patient {i}",
                ConsultationId: null,
                DoctorId: Guid.NewGuid(),
                DoctorName: "Dr. Juan Dela Cruz",
                PrcLicenseNumber: "0123456",
                PtrNumber: null,
                Diagnosis: "Fit to return to work",
                ClinicalFindings: "Normal physical exam"), CancellationToken.None);
        }));

        certs.Select(c => c.CertificateNumber).Distinct().Should().HaveCount(workers);
    }
}
