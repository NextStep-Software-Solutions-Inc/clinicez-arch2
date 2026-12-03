using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ClinicEz.Clinic.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddDispensingInterventionResolution : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "InterventionResolutionNotes",
                schema: "public",
                table: "ClinicDispensingLogs",
                type: "character varying(1000)",
                maxLength: 1000,
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "InterventionResolvedAt",
                schema: "public",
                table: "ClinicDispensingLogs",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "InterventionResolvedByName",
                schema: "public",
                table: "ClinicDispensingLogs",
                type: "character varying(150)",
                maxLength: 150,
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "InterventionResolvedByStaffId",
                schema: "public",
                table: "ClinicDispensingLogs",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_ClinicDispensingLogs_ClinicId_RequiresDoctorReview_Interven~",
                schema: "public",
                table: "ClinicDispensingLogs",
                columns: new[] { "ClinicId", "RequiresDoctorReview", "InterventionFlagged", "InterventionResolvedAt" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_ClinicDispensingLogs_ClinicId_RequiresDoctorReview_Interven~",
                schema: "public",
                table: "ClinicDispensingLogs");

            migrationBuilder.DropColumn(
                name: "InterventionResolutionNotes",
                schema: "public",
                table: "ClinicDispensingLogs");

            migrationBuilder.DropColumn(
                name: "InterventionResolvedAt",
                schema: "public",
                table: "ClinicDispensingLogs");

            migrationBuilder.DropColumn(
                name: "InterventionResolvedByName",
                schema: "public",
                table: "ClinicDispensingLogs");

            migrationBuilder.DropColumn(
                name: "InterventionResolvedByStaffId",
                schema: "public",
                table: "ClinicDispensingLogs");
        }
    }
}
