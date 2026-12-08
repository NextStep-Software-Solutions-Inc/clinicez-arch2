using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ClinicEz.Patient.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddReferralLetters : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "referral_letters",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    patient_id = table.Column<Guid>(type: "uuid", nullable: false),
                    referral_id = table.Column<Guid>(type: "uuid", nullable: false),
                    referral_number = table.Column<string>(type: "character varying(60)", maxLength: 60, nullable: false),
                    issuer_tenant_id = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    issuer_facility_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    issuer_name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    referring_doctor_name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    referring_doctor_prc_license = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                    referred_to_doctor = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    referred_to_facility = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    referred_department = table.Column<string>(type: "character varying(150)", maxLength: 150, nullable: false),
                    urgency = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false),
                    reason_for_referral = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: false),
                    provisional_diagnosis = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: false),
                    clinical_summary = table.Column<string>(type: "character varying(4000)", maxLength: 4000, nullable: false),
                    current_medications = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: true),
                    attached_diagnostics = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: true),
                    referral_date = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    issued_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    verification_token = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    verification_url = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                    updated_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    updated_by = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: true),
                    is_deleted = table.Column<bool>(type: "boolean", nullable: false),
                    deleted_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    deleted_by = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_referral_letters", x => x.id);
                    table.ForeignKey(
                        name: "fk_referral_letters_patients_patient_id",
                        column: x => x.patient_id,
                        principalTable: "patients",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "ix_referral_letters_patient_id_referral_id",
                table: "referral_letters",
                columns: new[] { "patient_id", "referral_id" },
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "referral_letters");
        }
    }
}
