using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ClinicEz.Clinic.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddBookingLimitsAndChiefComplaint : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "MaxActiveBookingsPerPatient",
                schema: "public",
                table: "Settings",
                type: "integer",
                nullable: false,
                defaultValue: 2);

            migrationBuilder.AddColumn<string>(
                name: "ChiefComplaint",
                schema: "public",
                table: "Appointments",
                type: "character varying(1000)",
                maxLength: 1000,
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "TermsAccepted",
                schema: "public",
                table: "Appointments",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<DateTime>(
                name: "TermsAcceptedAtUtc",
                schema: "public",
                table: "Appointments",
                type: "timestamp with time zone",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "MaxActiveBookingsPerPatient",
                schema: "public",
                table: "Settings");

            migrationBuilder.DropColumn(
                name: "ChiefComplaint",
                schema: "public",
                table: "Appointments");

            migrationBuilder.DropColumn(
                name: "TermsAccepted",
                schema: "public",
                table: "Appointments");

            migrationBuilder.DropColumn(
                name: "TermsAcceptedAtUtc",
                schema: "public",
                table: "Appointments");
        }
    }
}
