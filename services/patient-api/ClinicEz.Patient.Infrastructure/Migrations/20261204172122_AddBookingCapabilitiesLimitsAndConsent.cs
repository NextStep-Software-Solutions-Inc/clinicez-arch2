using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ClinicEz.Patient.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddBookingCapabilitiesLimitsAndConsent : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "deployment_mode",
                table: "clinics",
                type: "character varying(30)",
                maxLength: 30,
                nullable: false,
                defaultValue: "SharedCloud");

            migrationBuilder.AddColumn<bool>(
                name: "is_clinic_online",
                table: "clinics",
                type: "boolean",
                nullable: false,
                defaultValue: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "last_heartbeat_at_utc",
                table: "clinics",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "max_active_bookings_per_patient",
                table: "clinics",
                type: "integer",
                nullable: false,
                defaultValue: 2);

            migrationBuilder.AddColumn<bool>(
                name: "supports_teleconsult",
                table: "clinics",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<string>(
                name: "appointment_type",
                table: "booking_drafts",
                type: "character varying(30)",
                maxLength: 30,
                nullable: false,
                defaultValue: "InPerson");

            migrationBuilder.AddColumn<string>(
                name: "chief_complaint",
                table: "booking_drafts",
                type: "character varying(1000)",
                maxLength: 1000,
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "terms_accepted",
                table: "booking_drafts",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<DateTime>(
                name: "terms_accepted_at_utc",
                table: "booking_drafts",
                type: "timestamp with time zone",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "deployment_mode",
                table: "clinics");

            migrationBuilder.DropColumn(
                name: "is_clinic_online",
                table: "clinics");

            migrationBuilder.DropColumn(
                name: "last_heartbeat_at_utc",
                table: "clinics");

            migrationBuilder.DropColumn(
                name: "max_active_bookings_per_patient",
                table: "clinics");

            migrationBuilder.DropColumn(
                name: "supports_teleconsult",
                table: "clinics");

            migrationBuilder.DropColumn(
                name: "appointment_type",
                table: "booking_drafts");

            migrationBuilder.DropColumn(
                name: "chief_complaint",
                table: "booking_drafts");

            migrationBuilder.DropColumn(
                name: "terms_accepted",
                table: "booking_drafts");

            migrationBuilder.DropColumn(
                name: "terms_accepted_at_utc",
                table: "booking_drafts");
        }
    }
}
