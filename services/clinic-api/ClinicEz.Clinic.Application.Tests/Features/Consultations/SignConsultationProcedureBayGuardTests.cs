using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Consultations.Commands;
using ClinicEz.Clinic.Application.Tests;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Exceptions;
using FluentAssertions;
using NSubstitute;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Features.Consultations;

public class SignConsultationProcedureBayGuardTests
{
    [Fact]
    public async Task SignConsultation_WhenQueueStatusIsPendingProcedure_ThrowsBadRequestException()
    {
        // Arrange
        var clinicId = Guid.NewGuid();
        var tenantId = "tenant_test";
        var encounterId = Guid.NewGuid();
        var doctorId = Guid.NewGuid();
        var patientId = Guid.NewGuid();
        var queueItemId = Guid.NewGuid();

        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.ClinicId.Returns(clinicId);
        clinicContext.TenantId.Returns(tenantId);

        var (context, uow, sieve) = TestDbHelper.CreateTestContext(clinicContext);
        var consultationRepo = TestDbHelper.CreateRepository<ConsultationEncounter>(context, sieve);
        var staffRepo = TestDbHelper.CreateRepository<StaffMember>(context, sieve);
        var queueRepo = TestDbHelper.CreateRepository<QueueItem>(context, sieve);
        var apptRepo = TestDbHelper.CreateRepository<Appointment>(context, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var procRepo = TestDbHelper.CreateRepository<Procedure>(context, sieve);

        var doctor = new StaffMember
        {
            Id = doctorId,
            TenantId = tenantId,
            ClinicId = clinicId,
            FirstName = "Justine",
            LastName = "Tabasan",
            Role = StaffRole.Doctor,
            PrcLicenseNumber = "PRC-12345",
            Specialty = "General Practice"
        };
        await context.StaffMembers.AddAsync(doctor);

        var queueItem = new QueueItem
        {
            Id = queueItemId,
            TenantId = tenantId,
            ClinicId = clinicId,
            QueueNumber = "DV-001",
            PatientId = patientId,
            PatientName = "Clarisse Alvarado",
            Status = QueueStatus.PendingProcedure // In procedure bay!
        };
        await context.QueueItems.AddAsync(queueItem);

        var encounter = new ConsultationEncounter
        {
            Id = encounterId,
            TenantId = tenantId,
            ClinicId = clinicId,
            QueueItemId = queueItemId,
            PatientId = patientId,
            PatientName = "Clarisse Alvarado",
            DoctorId = doctorId,
            DoctorName = "Dr. Justine Tabasan",
            IsSigned = false
        };
        await context.Consultations.AddAsync(encounter);
        await context.SaveChangesAsync();

        var handler = new SignConsultationCommandHandler(
            consultationRepo, staffRepo, queueRepo, apptRepo, patientRepo, uow, clinicContext,
            Substitute.For<IClinicIdentityProvider>(), Substitute.For<IPatientAppointmentPublisher>(),
            Substitute.For<IPrescriptionPublisher>(), Phase3TestKit.Claims(), Phase3TestKit.Documents(context),
            procedureRepository: procRepo);

        // Act & Assert
        var act = async () => await handler.Handle(new SignConsultationCommand(encounterId), CancellationToken.None);
        await act.Should().ThrowAsync<BadRequestException>()
            .WithMessage("*Procedure Bay (Pending Procedure)*");
    }

    [Fact]
    public async Task SignConsultation_WhenActiveProceduresExistForEncounter_ThrowsBadRequestException()
    {
        // Arrange
        var clinicId = Guid.NewGuid();
        var tenantId = "tenant_test";
        var encounterId = Guid.NewGuid();
        var doctorId = Guid.NewGuid();
        var patientId = Guid.NewGuid();
        var queueItemId = Guid.NewGuid();

        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.ClinicId.Returns(clinicId);
        clinicContext.TenantId.Returns(tenantId);

        var (context, uow, sieve) = TestDbHelper.CreateTestContext(clinicContext);
        var consultationRepo = TestDbHelper.CreateRepository<ConsultationEncounter>(context, sieve);
        var staffRepo = TestDbHelper.CreateRepository<StaffMember>(context, sieve);
        var queueRepo = TestDbHelper.CreateRepository<QueueItem>(context, sieve);
        var apptRepo = TestDbHelper.CreateRepository<Appointment>(context, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var procRepo = TestDbHelper.CreateRepository<Procedure>(context, sieve);

        var doctor = new StaffMember
        {
            Id = doctorId,
            TenantId = tenantId,
            ClinicId = clinicId,
            FirstName = "Wave",
            LastName = "Ambray",
            Role = StaffRole.Doctor,
            PrcLicenseNumber = "PRC-12345",
            Specialty = "General Practice"
        };
        await context.StaffMembers.AddAsync(doctor);

        var queueItem = new QueueItem
        {
            Id = queueItemId,
            TenantId = tenantId,
            ClinicId = clinicId,
            QueueNumber = "DV-001",
            PatientId = patientId,
            PatientName = "Clarisse Alvarado",
            Status = QueueStatus.InConsultation
        };
        await context.QueueItems.AddAsync(queueItem);

        var encounter = new ConsultationEncounter
        {
            Id = encounterId,
            TenantId = tenantId,
            ClinicId = clinicId,
            QueueItemId = queueItemId,
            PatientId = patientId,
            PatientName = "Clarisse Alvarado",
            DoctorId = doctorId,
            DoctorName = "Dr. Wave Ambray",
            IsSigned = false
        };
        await context.Consultations.AddAsync(encounter);

        // Add an active/ordered procedure
        var proc = new Procedure
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            ClinicId = clinicId,
            PatientId = patientId,
            PatientName = "Clarisse Alvarado",
            QueueItemId = queueItemId,
            ConsultationId = encounterId,
            ProcedureCode = "PROC-NEB",
            ProcedureName = "Nebulization Therapy",
            Category = "Procedure",
            Status = ProcedureStatus.Ordered, // Pending execution!
            ScheduledAt = DateTime.UtcNow
        };
        await context.Procedures.AddAsync(proc);
        await context.SaveChangesAsync();

        var handler = new SignConsultationCommandHandler(
            consultationRepo, staffRepo, queueRepo, apptRepo, patientRepo, uow, clinicContext,
            Substitute.For<IClinicIdentityProvider>(), Substitute.For<IPatientAppointmentPublisher>(),
            Substitute.For<IPrescriptionPublisher>(), Phase3TestKit.Claims(), Phase3TestKit.Documents(context),
            procedureRepository: procRepo);

        // Act & Assert
        var act = async () => await handler.Handle(new SignConsultationCommand(encounterId), CancellationToken.None);
        await act.Should().ThrowAsync<BadRequestException>()
            .WithMessage("*in-clinic procedures are still pending in the Procedure Bay*");
    }

    [Fact]
    public async Task SignConsultation_WhenProceduresAreCompletedAndReEvaluated_SignsSuccessfully()
    {
        // Arrange
        var clinicId = Guid.NewGuid();
        var tenantId = "tenant_test";
        var encounterId = Guid.NewGuid();
        var doctorId = Guid.NewGuid();
        var patientId = Guid.NewGuid();
        var queueItemId = Guid.NewGuid();

        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.ClinicId.Returns(clinicId);
        clinicContext.TenantId.Returns(tenantId);

        var (context, uow, sieve) = TestDbHelper.CreateTestContext(clinicContext);
        var consultationRepo = TestDbHelper.CreateRepository<ConsultationEncounter>(context, sieve);
        var staffRepo = TestDbHelper.CreateRepository<StaffMember>(context, sieve);
        var queueRepo = TestDbHelper.CreateRepository<QueueItem>(context, sieve);
        var apptRepo = TestDbHelper.CreateRepository<Appointment>(context, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var procRepo = TestDbHelper.CreateRepository<Procedure>(context, sieve);

        var doctor = new StaffMember
        {
            Id = doctorId,
            TenantId = tenantId,
            ClinicId = clinicId,
            FirstName = "Wave",
            LastName = "Ambray",
            Role = StaffRole.Doctor,
            PrcLicenseNumber = "PRC-12345",
            Specialty = "General Practice"
        };
        await context.StaffMembers.AddAsync(doctor);

        var queueItem = new QueueItem
        {
            Id = queueItemId,
            TenantId = tenantId,
            ClinicId = clinicId,
            QueueNumber = "DV-001",
            PatientId = patientId,
            PatientName = "Clarisse Alvarado",
            Status = QueueStatus.ReEvaluation // Returned from treatment room!
        };
        await context.QueueItems.AddAsync(queueItem);

        var encounter = new ConsultationEncounter
        {
            Id = encounterId,
            TenantId = tenantId,
            ClinicId = clinicId,
            QueueItemId = queueItemId,
            PatientId = patientId,
            PatientName = "Clarisse Alvarado",
            DoctorId = doctorId,
            DoctorName = "Dr. Wave Ambray",
            IsSigned = false
        };
        await context.Consultations.AddAsync(encounter);

        // Add a completed procedure
        var proc = new Procedure
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            ClinicId = clinicId,
            PatientId = patientId,
            PatientName = "Clarisse Alvarado",
            QueueItemId = queueItemId,
            ConsultationId = encounterId,
            ProcedureCode = "PROC-NEB",
            ProcedureName = "Nebulization Therapy",
            Category = "Procedure",
            Status = ProcedureStatus.Completed, // Completed!
            PerformedAt = DateTime.UtcNow
        };
        await context.Procedures.AddAsync(proc);
        await context.SaveChangesAsync();

        var handler = new SignConsultationCommandHandler(
            consultationRepo, staffRepo, queueRepo, apptRepo, patientRepo, uow, clinicContext,
            Substitute.For<IClinicIdentityProvider>(), Substitute.For<IPatientAppointmentPublisher>(),
            Substitute.For<IPrescriptionPublisher>(), Phase3TestKit.Claims(), Phase3TestKit.Documents(context),
            procedureRepository: procRepo);

        // Act
        var result = await handler.Handle(new SignConsultationCommand(encounterId), CancellationToken.None);

        // Assert
        result.IsSigned.Should().BeTrue();
        result.SignedAt.Should().NotBeNull();
        queueItem.Status.Should().Be(QueueStatus.Completed);
    }

    [Fact]
    public async Task SignConsultation_WhenProceduresAreCancelled_SignsSuccessfully()
    {
        // Arrange
        var clinicId = Guid.NewGuid();
        var tenantId = "tenant_test";
        var encounterId = Guid.NewGuid();
        var doctorId = Guid.NewGuid();
        var patientId = Guid.NewGuid();
        var queueItemId = Guid.NewGuid();

        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.ClinicId.Returns(clinicId);
        clinicContext.TenantId.Returns(tenantId);

        var (context, uow, sieve) = TestDbHelper.CreateTestContext(clinicContext);
        var consultationRepo = TestDbHelper.CreateRepository<ConsultationEncounter>(context, sieve);
        var staffRepo = TestDbHelper.CreateRepository<StaffMember>(context, sieve);
        var queueRepo = TestDbHelper.CreateRepository<QueueItem>(context, sieve);
        var apptRepo = TestDbHelper.CreateRepository<Appointment>(context, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var procRepo = TestDbHelper.CreateRepository<Procedure>(context, sieve);

        var doctor = new StaffMember
        {
            Id = doctorId,
            TenantId = tenantId,
            ClinicId = clinicId,
            FirstName = "Wave",
            LastName = "Ambray",
            Role = StaffRole.Doctor,
            PrcLicenseNumber = "PRC-12345",
            Specialty = "General Practice"
        };
        await context.StaffMembers.AddAsync(doctor);

        var queueItem = new QueueItem
        {
            Id = queueItemId,
            TenantId = tenantId,
            ClinicId = clinicId,
            QueueNumber = "DV-001",
            PatientId = patientId,
            PatientName = "Clarisse Alvarado",
            Status = QueueStatus.InConsultation // Reverted after procedure cancellation!
        };
        await context.QueueItems.AddAsync(queueItem);

        var encounter = new ConsultationEncounter
        {
            Id = encounterId,
            TenantId = tenantId,
            ClinicId = clinicId,
            QueueItemId = queueItemId,
            PatientId = patientId,
            PatientName = "Clarisse Alvarado",
            DoctorId = doctorId,
            DoctorName = "Dr. Wave Ambray",
            IsSigned = false
        };
        await context.Consultations.AddAsync(encounter);

        // Add a cancelled procedure
        var proc = new Procedure
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            ClinicId = clinicId,
            PatientId = patientId,
            PatientName = "Clarisse Alvarado",
            QueueItemId = queueItemId,
            ConsultationId = encounterId,
            ProcedureCode = "PROC-NEB",
            ProcedureName = "Nebulization Therapy",
            Category = "Procedure",
            Status = ProcedureStatus.Cancelled, // Cancelled!
            ClinicalNotes = "Cancelled: Patient requested to postpone"
        };
        await context.Procedures.AddAsync(proc);
        await context.SaveChangesAsync();

        var handler = new SignConsultationCommandHandler(
            consultationRepo, staffRepo, queueRepo, apptRepo, patientRepo, uow, clinicContext,
            Substitute.For<IClinicIdentityProvider>(), Substitute.For<IPatientAppointmentPublisher>(),
            Substitute.For<IPrescriptionPublisher>(), Phase3TestKit.Claims(), Phase3TestKit.Documents(context),
            procedureRepository: procRepo);

        // Act
        var result = await handler.Handle(new SignConsultationCommand(encounterId), CancellationToken.None);

        // Assert
        result.IsSigned.Should().BeTrue();
        result.SignedAt.Should().NotBeNull();
        queueItem.Status.Should().Be(QueueStatus.Completed);
    }

    [Fact]
    public async Task SignConsultation_OnMigratedDispensedDraft_PreservesSerialNumberDispenseStatusAndTimestamp()
    {
        // Arrange
        var clinicId = Guid.NewGuid();
        var tenantId = "tenant_test";
        var encounterId = Guid.NewGuid();
        var doctorId = Guid.NewGuid();
        var patientId = Guid.NewGuid();
        var queueItemId = Guid.NewGuid();
        var rxId = Guid.NewGuid();
        var originalDispensedAt = new DateTime(2026, 9, 21, 9, 0, 0, DateTimeKind.Utc);

        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.ClinicId.Returns(clinicId);
        clinicContext.TenantId.Returns(tenantId);

        var (context, uow, sieve) = TestDbHelper.CreateTestContext(clinicContext);
        var consultationRepo = TestDbHelper.CreateRepository<ConsultationEncounter>(context, sieve);
        var staffRepo = TestDbHelper.CreateRepository<StaffMember>(context, sieve);
        var queueRepo = TestDbHelper.CreateRepository<QueueItem>(context, sieve);
        var apptRepo = TestDbHelper.CreateRepository<Appointment>(context, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var dispRepo = TestDbHelper.CreateRepository<ClinicDispensingLog>(context, sieve);

        await context.QueueItems.AddAsync(new QueueItem
        {
            Id = queueItemId,
            TenantId = tenantId,
            ClinicId = clinicId,
            QueueNumber = "V1-C53968",
            QueueDate = new DateOnly(2026, 2, 2),
            PatientId = patientId,
            PatientName = "Z, Clinic",
            Status = QueueStatus.Completed
        });

        var encounter = new ConsultationEncounter
        {
            Id = encounterId,
            TenantId = tenantId,
            ClinicId = clinicId,
            QueueItemId = queueItemId,
            PatientId = patientId,
            PatientName = "Z, Clinic",
            DoctorId = doctorId,
            DoctorName = "Dr. Legacy",
            EncounterDate = new DateTime(2026, 2, 2, 10, 0, 0, DateTimeKind.Utc),
            PrescriptionNumber = "EZDN83DH1",
            RxDispenseStatus = PrescriptionDispenseStatus.DispensedExternally,
            RxDispensedAt = originalDispensedAt,
            IsSigned = false
        };
        encounter.Prescriptions.Add(new PrescriptionItem
        {
            Id = rxId,
            TenantId = tenantId,
            ClinicId = clinicId,
            ConsultationEncounterId = encounterId,
            GenericName = "PARACETAMOL",
            Dosage = "250 mg",
            Form = "SUPPOSITORY",
            Sig = "250 mg q6h PRN",
            Quantity = 4,
            UniquePrescriptionSecurityCode = "EZDN83DH1",
            IsDispensed = true,
            IsClinicDispensed = true,
            ClinicDispensedQuantity = 4,
            ClinicDispensedAt = originalDispensedAt,
            ClinicDispensedBy = "RPh Legacy"
        });
        await context.Consultations.AddAsync(encounter);
        await context.ClinicDispensingLogs.AddAsync(new ClinicDispensingLog
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            ClinicId = clinicId,
            PatientId = patientId,
            PatientName = "Z, Clinic",
            QueueItemId = queueItemId,
            ConsultationEncounterId = encounterId,
            PrescriptionItemId = rxId,
            ItemName = "PARACETAMOL",
            QuantityDispensed = 4,
            DispensedByStaffName = "RPh Legacy",
            DispensedByRole = "ClinicStaff",
            DispensedAt = originalDispensedAt
        });
        await context.SaveChangesAsync();

        var handler = new SignConsultationCommandHandler(
            consultationRepo, staffRepo, queueRepo, apptRepo, patientRepo, uow, clinicContext,
            Substitute.For<IClinicIdentityProvider>(), Substitute.For<IPatientAppointmentPublisher>(),
            Substitute.For<IPrescriptionPublisher>(), Phase3TestKit.Claims(), Phase3TestKit.Documents(context),
            dispensingLogRepository: dispRepo);

        // Act
        var result = await handler.Handle(
            new SignConsultationCommand(encounterId, PrcLicenseNumber: "PRC-V2-999"),
            CancellationToken.None);

        // Assert
        result.IsSigned.Should().BeTrue();
        encounter.PrescriptionNumber.Should().Be("EZDN83DH1");
        encounter.RxDispenseStatus.Should().Be(PrescriptionDispenseStatus.DispensedExternally);
        var rx = encounter.Prescriptions.Single();
        rx.ClinicDispensedAt.Should().Be(originalDispensedAt);
        rx.ClinicDispensedBy.Should().Be("RPh Legacy");
        context.ClinicDispensingLogs.Count(d => d.PrescriptionItemId == rxId).Should().Be(1);
    }
}
