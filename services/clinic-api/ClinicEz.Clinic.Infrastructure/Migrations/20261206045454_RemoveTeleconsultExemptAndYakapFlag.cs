using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ClinicEz.Clinic.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class RemoveTeleconsultExemptAndYakapFlag : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "TeleconsultAutoExemptYakap",
                schema: "public",
                table: "Settings");

            migrationBuilder.Sql("""
                UPDATE public."Appointments"
                SET "PaymentPolicy" = 'Postpaid'
                WHERE lower("PaymentPolicy") = 'exempt';

                UPDATE public."Appointments"
                SET "PaymentStatus" = 'Pending'
                WHERE lower("PaymentStatus") = 'exempt';

                UPDATE public."Settings"
                SET "TeleconsultPaymentPolicy" = 'Postpaid'
                WHERE lower("TeleconsultPaymentPolicy") = 'exempt';
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "TeleconsultAutoExemptYakap",
                schema: "public",
                table: "Settings",
                type: "boolean",
                nullable: false,
                defaultValue: false);
        }
    }
}
