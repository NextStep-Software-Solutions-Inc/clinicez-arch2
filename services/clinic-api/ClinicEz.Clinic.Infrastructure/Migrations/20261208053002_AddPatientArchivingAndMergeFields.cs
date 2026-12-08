using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ClinicEz.Clinic.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddPatientArchivingAndMergeFields : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "ArchiveReason",
                schema: "public",
                table: "Patients",
                type: "character varying(200)",
                maxLength: 200,
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "ArchivedAt",
                schema: "public",
                table: "Patients",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "ArchivedByStaffId",
                schema: "public",
                table: "Patients",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "ArchivedByStaffName",
                schema: "public",
                table: "Patients",
                type: "character varying(200)",
                maxLength: 200,
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "IsArchived",
                schema: "public",
                table: "Patients",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<Guid>(
                name: "MergedIntoPatientId",
                schema: "public",
                table: "Patients",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_Patients_ClinicId_IsArchived",
                schema: "public",
                table: "Patients",
                columns: new[] { "ClinicId", "IsArchived" },
                filter: "\"IsDeleted\" = false");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_Patients_ClinicId_IsArchived",
                schema: "public",
                table: "Patients");

            migrationBuilder.DropColumn(
                name: "ArchiveReason",
                schema: "public",
                table: "Patients");

            migrationBuilder.DropColumn(
                name: "ArchivedAt",
                schema: "public",
                table: "Patients");

            migrationBuilder.DropColumn(
                name: "ArchivedByStaffId",
                schema: "public",
                table: "Patients");

            migrationBuilder.DropColumn(
                name: "ArchivedByStaffName",
                schema: "public",
                table: "Patients");

            migrationBuilder.DropColumn(
                name: "IsArchived",
                schema: "public",
                table: "Patients");

            migrationBuilder.DropColumn(
                name: "MergedIntoPatientId",
                schema: "public",
                table: "Patients");
        }
    }
}
