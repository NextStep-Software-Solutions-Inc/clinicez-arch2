using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ClinicEz.Clinic.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddPatientDocumentSyncedAt : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTime>(
                name: "PatientDocumentSyncedAt",
                schema: "public",
                table: "ReferralLetters",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "PatientDocumentSyncedAt",
                schema: "public",
                table: "MedicalCertificates",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "PatientDocumentSyncedAt",
                schema: "public",
                table: "LabOrders",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "PatientDocumentSyncedAt",
                schema: "public",
                table: "Consultations",
                type: "timestamp with time zone",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "PatientDocumentSyncedAt",
                schema: "public",
                table: "ReferralLetters");

            migrationBuilder.DropColumn(
                name: "PatientDocumentSyncedAt",
                schema: "public",
                table: "MedicalCertificates");

            migrationBuilder.DropColumn(
                name: "PatientDocumentSyncedAt",
                schema: "public",
                table: "LabOrders");

            migrationBuilder.DropColumn(
                name: "PatientDocumentSyncedAt",
                schema: "public",
                table: "Consultations");
        }
    }
}
