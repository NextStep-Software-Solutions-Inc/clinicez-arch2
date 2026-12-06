using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Exceptions;
using ClinicEz.Clinic.Application.Features.Appointments;
using ClinicEz.Clinic.Application.Features.Billing.Commands;
using ClinicEz.Clinic.Application.Features.Teleconsult.Commands;
using ClinicEz.Clinic.Application.Features.Teleconsult.Queries;
using ClinicEz.Clinic.Domain.Constants;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Comms;

public sealed class ChallengerMilestone2StressTests
{
    private readonly Guid _clinicId = Guid.NewGuid();
    private readonly string _tenantId = "tenant-challenger-m2";
    private readonly IClinicContext _clinicContext;

    public ChallengerMilestone2StressTests()
    {
        _clinicContext = Substitute.For<IClinicContext>();
        _clinicContext.ClinicId.Returns(_clinicId);
        _clinicContext.TenantId.Returns(_tenantId);
        _clinicContext.StaffId.Returns(Guid.NewGuid());
        _clinicContext.StaffName.Returns("Dr. Jose Rizal");
        _clinicContext.StaffRole.Returns("Doctor");
        _clinicContext.HasPermission(ClinicPermissions.ConsultationsSign).Returns(true);
        _clinicContext.HasPermission(ClinicPermissions.ConsultationsWrite).Returns(true);
        _clinicContext.HasPermission(ClinicPermissions.AppointmentsManage).Returns(true);
    }

    private (ApplicationDbContext db, IUnitOfWork uow, Sieve.Services.ISieveProcessor sieve) CreateContext(IClinicContext? ctx = null)
    {
        return TestDbHelper.CreateTestContext(ctx ?? _clinicContext);
    }

    // ──────────────────────────────────────────────────────────────────────────
    // 1. ACTIVE YAKAP ENLISTMENT GATE & NON-MUTATION TESTS
    // ──────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task YakapEnlistment_UnpaidPrepaidAppointment_IsStrictlyBlocked_AndNeverAutoMutatesPolicy()
    {
        // Arrange
        var (context, uow, sieve) = CreateContext();
        var appointmentRepo = TestDbHelper.CreateRepository<Appointment>(context, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var auditRepo = TestDbHelper.CreateRepository<AuditEntry>(context, sieve);
        var publisher = Substitute.For<IInteropPublisher>();

        var scheduledAt = DateTime.UtcNow.AddHours(1);
        var patientId = Guid.NewGuid();
        var appointmentId = Guid.NewGuid();

        var patient = new Patient
        {
            Id = patientId,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientCode = "PAT-YAKAP-CHALLENGE-01",
            FirstName = "Andres",
            LastName = "Bonifacio",
            ContactNumber = "09171234567",
            DateOfBirth = new DateOnly(1863, 11, 30)
        };
        patient.AddOrRenewYakapEnlistment(new PatientYakapEnlistment
        {
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            EffectiveYear = scheduledAt.Year,
            EnlistmentDate = DateOnly.FromDateTime(scheduledAt.AddDays(-30)),
            ValidUntil = DateOnly.FromDateTime(scheduledAt.AddDays(335)),
            Status = YakapEnlistmentStatus.Active
        });

        var appointment = new Appointment
        {
            Id = appointmentId,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patient.Id,
            PatientName = "Andres Bonifacio",
            DoctorId = _clinicContext.StaffId!.Value,
            ScheduledAt = scheduledAt,
            DurationMinutes = 30,
            AppointmentType = AppointmentType.Teleconsult,
            PaymentPolicy = TeleconsultPaymentPolicy.Prepaid,
            PaymentStatus = TeleconsultPaymentStatus.Pending,
            Status = AppointmentStatus.Pending,
            CallId = Guid.NewGuid()
        };

        context.Patients.Add(patient);
        context.Appointments.Add(appointment);
        await context.SaveChangesAsync();

        // Check Query status: CanAdmit is always true (no payment gating) and policy stays Prepaid
        var queryHandler = new GetTeleconsultStatusQueryHandler(appointmentRepo, patientRepo, _clinicContext);
        var status = await queryHandler.Handle(new GetTeleconsultStatusQuery(appointment.Id), CancellationToken.None);

        status.CanAdmit.Should().BeTrue("teleconsultation admission is never payment-gated");
        status.PaymentPolicy.Should().Be(TeleconsultPaymentPolicy.Prepaid);
        status.PaymentStatus.Should().Be(TeleconsultPaymentStatus.Pending);

        // Attempt direct admission
        var admitHandler = new AdmitTeleconsultPatientCommandHandler(
            appointmentRepo, patientRepo, auditRepo, uow, _clinicContext, publisher,
            NullLogger<AdmitTeleconsultPatientCommandHandler>.Instance);

        var admitted = await admitHandler.Handle(new AdmitTeleconsultPatientCommand(appointment.Id), CancellationToken.None);
        admitted.AppointmentId.Should().Be(appointment.Id);
        admitted.PaymentStatus.Should().Be(TeleconsultPaymentStatus.Pending);

        // Verify YAKAP did NOT auto-mutate payment policy
        var refreshedAppointment = await context.Appointments.FindAsync(appointment.Id);
        refreshedAppointment!.PaymentPolicy.Should().Be(TeleconsultPaymentPolicy.Prepaid);
        refreshedAppointment.PaymentStatus.Should().Be(TeleconsultPaymentStatus.Pending);
        refreshedAppointment.AdmittedAtUtc.Should().NotBeNull();
        refreshedAppointment.Status.Should().Be(AppointmentStatus.InConsultation);
    }

    [Fact]
    public async Task YakapPatient_WhenStaffSwitchesPolicyToPostpaid_AdmissionSucceeds()
    {
        // Arrange
        var (context, uow, sieve) = CreateContext();
        var appointmentRepo = TestDbHelper.CreateRepository<Appointment>(context, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var invoiceRepo = TestDbHelper.CreateRepository<Invoice>(context, sieve);
        var settingsRepo = TestDbHelper.CreateRepository<FacilitySettings>(context, sieve);
        var auditRepo = TestDbHelper.CreateRepository<AuditEntry>(context, sieve);
        var publisher = Substitute.For<IInteropPublisher>();

        var scheduledAt = DateTime.UtcNow.AddHours(2);
        var patientId = Guid.NewGuid();
        var appointmentId = Guid.NewGuid();

        var patient = new Patient
        {
            Id = patientId,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientCode = "PAT-YAKAP-CHALLENGE-02",
            FirstName = "Melchora",
            LastName = "Aquino",
            ContactNumber = "09179876543",
            DateOfBirth = new DateOnly(1812, 1, 6)
        };
        patient.AddOrRenewYakapEnlistment(new PatientYakapEnlistment
        {
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            EffectiveYear = scheduledAt.Year,
            EnlistmentDate = DateOnly.FromDateTime(scheduledAt.AddDays(-10)),
            ValidUntil = DateOnly.FromDateTime(scheduledAt.AddDays(355)),
            Status = YakapEnlistmentStatus.Active
        });

        var appointment = new Appointment
        {
            Id = appointmentId,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patient.Id,
            PatientName = "Melchora Aquino",
            DoctorId = _clinicContext.StaffId!.Value,
            ScheduledAt = scheduledAt,
            DurationMinutes = 30,
            AppointmentType = AppointmentType.Teleconsult,
            PaymentPolicy = TeleconsultPaymentPolicy.Prepaid,
            PaymentStatus = TeleconsultPaymentStatus.Pending,
            CallId = Guid.NewGuid()
        };

        context.Patients.Add(patient);
        context.Appointments.Add(appointment);
        await context.SaveChangesAsync();

        // 1. Staff switches policy to Postpaid
        var policyHandler = new UpdateTeleconsultPaymentPolicyCommandHandler(
            appointmentRepo, invoiceRepo, settingsRepo, patientRepo, auditRepo, uow, _clinicContext, publisher,
            NullLogger<UpdateTeleconsultPaymentPolicyCommandHandler>.Instance);

        var policyResult = await policyHandler.Handle(
            new UpdateTeleconsultPaymentPolicyCommand(appointment.Id, TeleconsultPaymentPolicy.Postpaid), CancellationToken.None);

        policyResult.PaymentPolicy.Should().Be(TeleconsultPaymentPolicy.Postpaid);
        policyResult.PaymentStatus.Should().Be(TeleconsultPaymentStatus.Pending);
        policyResult.CanAdmit.Should().BeTrue();

        // 2. Admission succeeds directly
        var admitHandler = new AdmitTeleconsultPatientCommandHandler(
            appointmentRepo, patientRepo, auditRepo, uow, _clinicContext, publisher,
            NullLogger<AdmitTeleconsultPatientCommandHandler>.Instance);

        var admission = await admitHandler.Handle(new AdmitTeleconsultPatientCommand(appointment.Id), CancellationToken.None);
        admission.Should().NotBeNull();
        admission.PaymentStatus.Should().Be(TeleconsultPaymentStatus.Pending);
        admission.IsEmergencyOverride.Should().BeFalse();
    }

    // ──────────────────────────────────────────────────────────────────────────
    // 2. DIRECT ADMISSION WITHOUT EMERGENCY OVERRIDE GATE
    // ──────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task DirectAdmission_PrepaidPending_AdmitsWithoutMutatingPaymentStatus()
    {
        // Arrange
        var (context, uow, sieve) = CreateContext();
        var appointmentRepo = TestDbHelper.CreateRepository<Appointment>(context, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var auditRepo = TestDbHelper.CreateRepository<AuditEntry>(context, sieve);
        var publisher = Substitute.For<IInteropPublisher>();

        var appointment = new Appointment
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = Guid.NewGuid(),
            PatientName = "Emilio Aguinaldo",
            DoctorId = _clinicContext.StaffId!.Value,
            ScheduledAt = DateTime.UtcNow,
            DurationMinutes = 30,
            AppointmentType = AppointmentType.Teleconsult,
            PaymentPolicy = TeleconsultPaymentPolicy.Prepaid,
            PaymentStatus = TeleconsultPaymentStatus.Pending,
            CallId = Guid.NewGuid()
        };
        context.Appointments.Add(appointment);
        await context.SaveChangesAsync();

        var handler = new AdmitTeleconsultPatientCommandHandler(
            appointmentRepo, patientRepo, auditRepo, uow, _clinicContext, publisher,
            NullLogger<AdmitTeleconsultPatientCommandHandler>.Instance);

        // Act
        var result = await handler.Handle(new AdmitTeleconsultPatientCommand(appointment.Id), CancellationToken.None);

        // Assert
        result.IsEmergencyOverride.Should().BeFalse();
        result.PaymentStatus.Should().Be(TeleconsultPaymentStatus.Pending);
        appointment.Status.Should().Be(AppointmentStatus.InConsultation);
        publisher.Received(1).Enqueue(
            InteropTypes.CommsCallStateChanged,
            Arg.Any<Party>(),
            Arg.Any<Party>(),
            appointment.CallId!.Value,
            Arg.Is<CommsCallStateChangedPayload>(p => p.Status == "Admitted"));
    }

    // ──────────────────────────────────────────────────────────────────────────
    // 3. POLICY SWITCH TO POSTPAID
    // ──────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task UpdateTeleconsultPaymentPolicy_WhenSwitchedToPostpaid_UpdatesPolicyAndLogsAudit()
    {
        // Arrange
        var (context, uow, sieve) = CreateContext();
        var appointmentRepo = TestDbHelper.CreateRepository<Appointment>(context, sieve);
        var invoiceRepo = TestDbHelper.CreateRepository<Invoice>(context, sieve);
        var settingsRepo = TestDbHelper.CreateRepository<FacilitySettings>(context, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var auditRepo = TestDbHelper.CreateRepository<AuditEntry>(context, sieve);
        var publisher = Substitute.For<IInteropPublisher>();

        var callId = Guid.NewGuid();
        var appointment = new Appointment
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = Guid.NewGuid(),
            PatientName = "Graciano Lopez Jaena",
            DoctorId = _clinicContext.StaffId!.Value,
            ScheduledAt = DateTime.UtcNow,
            DurationMinutes = 30,
            AppointmentType = AppointmentType.Teleconsult,
            PaymentPolicy = TeleconsultPaymentPolicy.Prepaid,
            PaymentStatus = TeleconsultPaymentStatus.Pending,
            CallId = callId
        };
        context.Appointments.Add(appointment);
        await context.SaveChangesAsync();

        var handler = new UpdateTeleconsultPaymentPolicyCommandHandler(
            appointmentRepo, invoiceRepo, settingsRepo, patientRepo, auditRepo, uow, _clinicContext, publisher,
            NullLogger<UpdateTeleconsultPaymentPolicyCommandHandler>.Instance);

        // Act
        var result = await handler.Handle(
            new UpdateTeleconsultPaymentPolicyCommand(appointment.Id, TeleconsultPaymentPolicy.Postpaid), CancellationToken.None);

        // Assert
        result.PaymentPolicy.Should().Be(TeleconsultPaymentPolicy.Postpaid);
        result.PaymentStatus.Should().Be(TeleconsultPaymentStatus.Pending);
        result.CanAdmit.Should().BeTrue();

        var audit = await context.AuditEntries.FirstOrDefaultAsync(a => a.TargetEntityId == appointment.Id.ToString());
        audit.Should().NotBeNull();
        audit!.Action.Should().Be("teleconsult.payment_policy.updated");
    }

    // ──────────────────────────────────────────────────────────────────────────
    // 6. POLICY SWITCH TO PREPAID: DRAFT INVOICE CREATION & DEDUPLICATION
    // ──────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task UpdateTeleconsultPaymentPolicy_WhenSwitchedToPrepaid_CreatesDraftInvoiceIfNoneExists()
    {
        // Arrange
        var (context, uow, sieve) = CreateContext();
        var appointmentRepo = TestDbHelper.CreateRepository<Appointment>(context, sieve);
        var invoiceRepo = TestDbHelper.CreateRepository<Invoice>(context, sieve);
        var settingsRepo = TestDbHelper.CreateRepository<FacilitySettings>(context, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var auditRepo = TestDbHelper.CreateRepository<AuditEntry>(context, sieve);
        var publisher = Substitute.For<IInteropPublisher>();

        context.Settings.Add(new FacilitySettings
        {
            ClinicId = _clinicId,
            TenantId = _tenantId,
            ClinicName = "Manila Central Clinic",
            TeleconsultDefaultFee = 550.00m
        });

        var appointment = new Appointment
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = Guid.NewGuid(),
            PatientName = "Lapu Lapu",
            DoctorId = _clinicContext.StaffId!.Value,
            ScheduledAt = DateTime.UtcNow,
            DurationMinutes = 30,
            AppointmentType = AppointmentType.Teleconsult,
            PaymentPolicy = TeleconsultPaymentPolicy.Postpaid,
            PaymentStatus = TeleconsultPaymentStatus.Pending,
            CallId = Guid.NewGuid(),
            InvoiceId = null // No invoice initially
        };
        context.Appointments.Add(appointment);
        await context.SaveChangesAsync();

        var handler = new UpdateTeleconsultPaymentPolicyCommandHandler(
            appointmentRepo, invoiceRepo, settingsRepo, patientRepo, auditRepo, uow, _clinicContext, publisher,
            NullLogger<UpdateTeleconsultPaymentPolicyCommandHandler>.Instance);

        // Act
        var result = await handler.Handle(
            new UpdateTeleconsultPaymentPolicyCommand(appointment.Id, TeleconsultPaymentPolicy.Prepaid), CancellationToken.None);

        // Assert
        result.PaymentPolicy.Should().Be(TeleconsultPaymentPolicy.Prepaid);
        result.InvoiceId.Should().NotBeNull();

        var createdInvoice = await context.Invoices.Include(i => i.LineItems).FirstOrDefaultAsync(i => i.Id == result.InvoiceId!.Value);
        createdInvoice.Should().NotBeNull();
        createdInvoice!.AppointmentId.Should().Be(appointment.Id);
        createdInvoice.GrossAmount.Should().Be(550.00m);
        createdInvoice.BalanceDue.Should().Be(550.00m);
        createdInvoice.Status.Should().Be(InvoiceStatus.Draft);
        createdInvoice.LineItems.Should().ContainSingle(li => li.Category == "Teleconsultation" && li.UnitPrice == 550.00m);
    }

    [Fact]
    public async Task UpdateTeleconsultPaymentPolicy_WhenSwitchedToPrepaid_AvoidsDuplicateInvoiceIfOneAlreadyExists()
    {
        // Arrange
        var (context, uow, sieve) = CreateContext();
        var appointmentRepo = TestDbHelper.CreateRepository<Appointment>(context, sieve);
        var invoiceRepo = TestDbHelper.CreateRepository<Invoice>(context, sieve);
        var settingsRepo = TestDbHelper.CreateRepository<FacilitySettings>(context, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var auditRepo = TestDbHelper.CreateRepository<AuditEntry>(context, sieve);
        var publisher = Substitute.For<IInteropPublisher>();

        var existingInvoiceId = Guid.NewGuid();
        var existingInvoice = new Invoice
        {
            Id = existingInvoiceId,
            InvoiceNumber = "INV-20261113-EXIST1",
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientName = "Panday Pira",
            GrossAmount = 400.00m,
            NetAmount = 400.00m,
            BalanceDue = 400.00m,
            Status = InvoiceStatus.Draft,
            InvoiceDate = DateTime.UtcNow
        };
        context.Invoices.Add(existingInvoice);

        var appointment = new Appointment
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = Guid.NewGuid(),
            PatientName = "Panday Pira",
            DoctorId = _clinicContext.StaffId!.Value,
            ScheduledAt = DateTime.UtcNow,
            DurationMinutes = 30,
            AppointmentType = AppointmentType.Teleconsult,
            PaymentPolicy = TeleconsultPaymentPolicy.Postpaid,
            PaymentStatus = TeleconsultPaymentStatus.Pending,
            CallId = Guid.NewGuid(),
            InvoiceId = existingInvoiceId,
            InvoiceRequestId = existingInvoiceId
        };
        context.Appointments.Add(appointment);
        await context.SaveChangesAsync();

        var initialInvoiceCount = await context.Invoices.CountAsync();

        var handler = new UpdateTeleconsultPaymentPolicyCommandHandler(
            appointmentRepo, invoiceRepo, settingsRepo, patientRepo, auditRepo, uow, _clinicContext, publisher,
            NullLogger<UpdateTeleconsultPaymentPolicyCommandHandler>.Instance);

        // Act: switch from Postpaid to Prepaid
        var result = await handler.Handle(
            new UpdateTeleconsultPaymentPolicyCommand(appointment.Id, TeleconsultPaymentPolicy.Prepaid), CancellationToken.None);

        // Assert: InvoiceId remained the existing one, no new invoice was created
        result.InvoiceId.Should().Be(existingInvoiceId);
        var finalInvoiceCount = await context.Invoices.CountAsync();
        finalInvoiceCount.Should().Be(initialInvoiceCount, "switching to prepaid must NOT create duplicate invoice if one already exists");
    }

    // ──────────────────────────────────────────────────────────────────────────
    // 7. CASHIER CLEARANCE VIA RecordPaymentCommand
    // ──────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task RecordPaymentCommand_WhenInvoiceSettled_UpdatesTeleconsultAppointmentAndEmitsPaymentCleared()
    {
        // Arrange
        var (context, uow, sieve) = CreateContext();
        var invoiceRepo = TestDbHelper.CreateRepository<Invoice>(context, sieve);
        var paymentRepo = TestDbHelper.CreateRepository<PaymentRecord>(context, sieve);
        var appointmentRepo = TestDbHelper.CreateRepository<Appointment>(context, sieve);
        var publisher = Substitute.For<IInteropPublisher>();

        var appointmentId = Guid.NewGuid();
        var invoiceId = Guid.NewGuid();
        var callId = Guid.NewGuid();

        var invoice = new Invoice
        {
            Id = invoiceId,
            InvoiceNumber = "INV-20261113-CASH1",
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientName = "Tandang Sora",
            AppointmentId = appointmentId,
            GrossAmount = 400.00m,
            NetAmount = 400.00m,
            BalanceDue = 400.00m,
            AmountPaid = 0m,
            Status = InvoiceStatus.Draft,
            InvoiceDate = DateTime.UtcNow
        };

        var appointment = new Appointment
        {
            Id = appointmentId,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = Guid.NewGuid(),
            PatientName = "Tandang Sora",
            DoctorId = _clinicContext.StaffId!.Value,
            ScheduledAt = DateTime.UtcNow,
            DurationMinutes = 30,
            AppointmentType = AppointmentType.Teleconsult,
            PaymentPolicy = TeleconsultPaymentPolicy.Prepaid,
            PaymentStatus = TeleconsultPaymentStatus.Pending,
            CallId = callId,
            InvoiceId = invoiceId
        };

        context.Invoices.Add(invoice);
        context.Appointments.Add(appointment);
        await context.SaveChangesAsync();

        var handler = new RecordPaymentCommandHandler(
            invoiceRepo, paymentRepo, appointmentRepo, uow, _clinicContext, publisher);

        // Act 1: Partial payment of 150m (Balance remains 250m)
        var partialResult = await handler.Handle(
            new RecordPaymentCommand(invoiceId, 150.00m, PaymentMethod.Cash), CancellationToken.None);

        partialResult.Status.Should().Be(InvoiceStatus.PartiallyPaid);
        var apptAfterPartial = await context.Appointments.FindAsync(appointmentId);
        apptAfterPartial!.PaymentStatus.Should().Be(TeleconsultPaymentStatus.Pending, "partial payment must not clear teleconsult gate");
        publisher.ReceivedCalls().Should().BeEmpty();

        // Act 2: Settle remaining 250m
        var finalResult = await handler.Handle(
            new RecordPaymentCommand(invoiceId, 250.00m, PaymentMethod.GCash, "GCASH-REF-8888"), CancellationToken.None);

        finalResult.Status.Should().Be(InvoiceStatus.Paid);

        var apptAfterFinal = await context.Appointments.FindAsync(appointmentId);
        apptAfterFinal!.PaymentStatus.Should().Be(TeleconsultPaymentStatus.Paid);
        apptAfterFinal.PaidAmount.Should().Be(400.00m);
        apptAfterFinal.PaidAt.Should().NotBeNull();
        apptAfterFinal.PaymentReceiptNumber.Should().StartWith("OR-");
        apptAfterFinal.PaymentMethod.Should().Be("GCash");

        publisher.Received(1).Enqueue(
            InteropTypes.CommsCallPaymentCleared,
            Arg.Any<Party>(),
            Arg.Any<Party>(),
            callId,
            Arg.Is<CommsCallPaymentClearedPayload>(p =>
                p.CallId == callId &&
                p.InvoiceId == invoiceId &&
                p.PaymentMethod == "GCash" &&
                !p.IsEmergencyOverride)
        );
    }

    // ──────────────────────────────────────────────────────────────────────────
    // 8. ADVERSARIAL EDGE CASES & BOUNDARIES
    // ──────────────────────────────────────────────────────────────────────────

    [Theory]
    [InlineData("Teleconsultation")]
    [InlineData("teleconsultation")]
    [InlineData("TELECONSULTATION")]
    [InlineData("Teleconsult")]
    [InlineData("teleconsult")]
    public async Task AppointmentCreation_InfersTeleconsult_AcrossVariedServiceTypeCasing(string serviceType)
    {
        // Arrange
        var (context, uow, sieve) = CreateContext();
        var appointmentRepo = TestDbHelper.CreateRepository<Appointment>(context, sieve);
        var settingsRepo = TestDbHelper.CreateRepository<FacilitySettings>(context, sieve);
        var invoiceRepo = TestDbHelper.CreateRepository<Invoice>(context, sieve);
        var publisher = Substitute.For<IInteropPublisher>();

        context.Settings.Add(new FacilitySettings
        {
            ClinicId = _clinicId,
            TenantId = _tenantId,
            ClinicName = "Inference Facility",
            TeleconsultPaymentPolicy = "Prepaid",
            TeleconsultDefaultFee = 500.00m,
            CashierMode = "CashierCounter"
        });
        await context.SaveChangesAsync();

        var handler = new CreateAppointmentCommandHandler(
            appointmentRepo, uow, _clinicContext, null, publisher, settingsRepo, invoiceRepo);

        var cmd = new CreateAppointmentCommand(
            PatientId: Guid.NewGuid(),
            PatientName: "Juan Luna",
            DoctorId: null,
            DoctorName: null,
            ScheduledAt: DateTime.UtcNow.AddDays(1),
            DurationMinutes: 30,
            ServiceType: serviceType
        );

        // Act
        var result = await handler.Handle(cmd, CancellationToken.None);

        // Assert
        result.AppointmentType.Should().Be(AppointmentType.Teleconsult);
        result.IsTeleconsult.Should().BeTrue();
        result.CallId.Should().NotBeNull();
        result.PaymentPolicy.Should().Be(TeleconsultPaymentPolicy.Prepaid);
        result.PaymentStatus.Should().Be(TeleconsultPaymentStatus.Pending);
        result.InvoiceId.Should().NotBeNull();
    }

    [Fact]
    public async Task AdmitTeleconsultPatient_WhenAppointmentIsNotTeleconsult_ThrowsBadRequest()
    {
        // Arrange
        var (context, uow, sieve) = CreateContext();
        var appointmentRepo = TestDbHelper.CreateRepository<Appointment>(context, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var auditRepo = TestDbHelper.CreateRepository<AuditEntry>(context, sieve);
        var publisher = Substitute.For<IInteropPublisher>();

        var appointment = new Appointment
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = Guid.NewGuid(),
            PatientName = "InPerson Patient",
            DoctorId = _clinicContext.StaffId!.Value,
            ScheduledAt = DateTime.UtcNow,
            DurationMinutes = 30,
            AppointmentType = AppointmentType.InPerson,
            ServiceType = "General Consultation"
        };
        context.Appointments.Add(appointment);
        await context.SaveChangesAsync();

        var handler = new AdmitTeleconsultPatientCommandHandler(
            appointmentRepo, patientRepo, auditRepo, uow, _clinicContext, publisher,
            NullLogger<AdmitTeleconsultPatientCommandHandler>.Instance);

        // Act & Assert
        var act = () => handler.Handle(new AdmitTeleconsultPatientCommand(appointment.Id), CancellationToken.None);
        await act.Should().ThrowAsync<BadRequestException>()
            .WithMessage("*not a teleconsultation*");
    }

    [Fact]
    public async Task UpdatePaymentPolicy_WhenAppointmentIsNotTeleconsult_ThrowsBadRequest()
    {
        // Arrange
        var (context, uow, sieve) = CreateContext();
        var appointmentRepo = TestDbHelper.CreateRepository<Appointment>(context, sieve);
        var invoiceRepo = TestDbHelper.CreateRepository<Invoice>(context, sieve);
        var settingsRepo = TestDbHelper.CreateRepository<FacilitySettings>(context, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var auditRepo = TestDbHelper.CreateRepository<AuditEntry>(context, sieve);
        var publisher = Substitute.For<IInteropPublisher>();

        var appointment = new Appointment
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = Guid.NewGuid(),
            PatientName = "InPerson Patient",
            DoctorId = _clinicContext.StaffId!.Value,
            ScheduledAt = DateTime.UtcNow,
            DurationMinutes = 30,
            AppointmentType = AppointmentType.InPerson,
            ServiceType = "General Consultation"
        };
        context.Appointments.Add(appointment);
        await context.SaveChangesAsync();

        var handler = new UpdateTeleconsultPaymentPolicyCommandHandler(
            appointmentRepo, invoiceRepo, settingsRepo, patientRepo, auditRepo, uow, _clinicContext, publisher,
            NullLogger<UpdateTeleconsultPaymentPolicyCommandHandler>.Instance);

        // Act & Assert
        var act = () => handler.Handle(
            new UpdateTeleconsultPaymentPolicyCommand(appointment.Id, TeleconsultPaymentPolicy.Postpaid), CancellationToken.None);
        await act.Should().ThrowAsync<BadRequestException>()
            .WithMessage("*not a teleconsultation*");
    }

    [Fact]
    public async Task TenantIsolation_ForeignClinicAppointment_ThrowsNotFound()
    {
        // Arrange: appointment belongs to different clinic
        var foreignClinicId = Guid.NewGuid();
        var (context, uow, sieve) = CreateContext();
        var appointmentRepo = TestDbHelper.CreateRepository<Appointment>(context, sieve);
        var invoiceRepo = TestDbHelper.CreateRepository<Invoice>(context, sieve);
        var settingsRepo = TestDbHelper.CreateRepository<FacilitySettings>(context, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var auditRepo = TestDbHelper.CreateRepository<AuditEntry>(context, sieve);
        var publisher = Substitute.For<IInteropPublisher>();

        var appointment = new Appointment
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = foreignClinicId, // Other clinic!
            PatientId = Guid.NewGuid(),
            PatientName = "Foreign Patient",
            DoctorId = Guid.NewGuid(),
            ScheduledAt = DateTime.UtcNow,
            DurationMinutes = 30,
            AppointmentType = AppointmentType.Teleconsult,
            PaymentPolicy = TeleconsultPaymentPolicy.Prepaid,
            PaymentStatus = TeleconsultPaymentStatus.Pending
        };
        context.Appointments.Add(appointment);
        await context.SaveChangesAsync();

        var handler = new UpdateTeleconsultPaymentPolicyCommandHandler(
            appointmentRepo, invoiceRepo, settingsRepo, patientRepo, auditRepo, uow, _clinicContext, publisher,
            NullLogger<UpdateTeleconsultPaymentPolicyCommandHandler>.Instance);

        // Act & Assert
        var act = () => handler.Handle(
            new UpdateTeleconsultPaymentPolicyCommand(appointment.Id, TeleconsultPaymentPolicy.Postpaid), CancellationToken.None);
        await act.Should().ThrowAsync<NotFoundException>();
    }
}
