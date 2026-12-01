using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ClinicEz.Clinic.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddDocumentPortalAttestedAt : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTime>(
                name: "PortalAttestedAt",
                schema: "public",
                table: "ReferralLetters",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "PortalAttestedAt",
                schema: "public",
                table: "MedicalCertificates",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "PortalAttestedAt",
                schema: "public",
                table: "LabOrders",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "PortalAttestedAt",
                schema: "public",
                table: "Invoices",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "PortalAttestedAt",
                schema: "public",
                table: "Consultations",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_ReferralLetters_ClinicId_Id_Unattested",
                schema: "public",
                table: "ReferralLetters",
                columns: new[] { "ClinicId", "Id" },
                filter: "\"IsDeleted\" = false AND \"IsSigned\" = true AND \"PortalAttestedAt\" IS NULL");

            migrationBuilder.CreateIndex(
                name: "IX_MedicalCertificates_ClinicId_Id_Unattested",
                schema: "public",
                table: "MedicalCertificates",
                columns: new[] { "ClinicId", "Id" },
                filter: "\"IsDeleted\" = false AND \"IsSigned\" = true AND \"PortalAttestedAt\" IS NULL");

            migrationBuilder.CreateIndex(
                name: "IX_LabOrders_ClinicId_Id_Unattested",
                schema: "public",
                table: "LabOrders",
                columns: new[] { "ClinicId", "Id" },
                filter: "\"IsDeleted\" = false AND \"IsSigned\" = true AND \"PortalAttestedAt\" IS NULL");

            migrationBuilder.CreateIndex(
                name: "IX_Invoices_ClinicId_Id_Unattested",
                schema: "public",
                table: "Invoices",
                columns: new[] { "ClinicId", "Id" },
                filter: "\"IsDeleted\" = false AND \"PortalAttestedAt\" IS NULL");

            migrationBuilder.CreateIndex(
                name: "IX_Consultations_ClinicId_Id_Unattested",
                schema: "public",
                table: "Consultations",
                columns: new[] { "ClinicId", "Id" },
                filter: "\"IsDeleted\" = false AND \"IsSigned\" = true AND \"PortalAttestedAt\" IS NULL");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_ReferralLetters_ClinicId_Id_Unattested",
                schema: "public",
                table: "ReferralLetters");

            migrationBuilder.DropIndex(
                name: "IX_MedicalCertificates_ClinicId_Id_Unattested",
                schema: "public",
                table: "MedicalCertificates");

            migrationBuilder.DropIndex(
                name: "IX_LabOrders_ClinicId_Id_Unattested",
                schema: "public",
                table: "LabOrders");

            migrationBuilder.DropIndex(
                name: "IX_Invoices_ClinicId_Id_Unattested",
                schema: "public",
                table: "Invoices");

            migrationBuilder.DropIndex(
                name: "IX_Consultations_ClinicId_Id_Unattested",
                schema: "public",
                table: "Consultations");

            migrationBuilder.DropColumn(
                name: "PortalAttestedAt",
                schema: "public",
                table: "ReferralLetters");

            migrationBuilder.DropColumn(
                name: "PortalAttestedAt",
                schema: "public",
                table: "MedicalCertificates");

            migrationBuilder.DropColumn(
                name: "PortalAttestedAt",
                schema: "public",
                table: "LabOrders");

            migrationBuilder.DropColumn(
                name: "PortalAttestedAt",
                schema: "public",
                table: "Invoices");

            migrationBuilder.DropColumn(
                name: "PortalAttestedAt",
                schema: "public",
                table: "Consultations");
        }
    }
}
