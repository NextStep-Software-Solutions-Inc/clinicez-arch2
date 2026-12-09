using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ClinicEz.Patient.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddGovernmentIdMetadataAndClinicSlug : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "disability_type",
                table: "patient_government_ids",
                type: "character varying(150)",
                maxLength: 150,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "hmo_plan_type",
                table: "patient_government_ids",
                type: "character varying(100)",
                maxLength: 100,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "hmo_provider",
                table: "patient_government_ids",
                type: "character varying(150)",
                maxLength: 150,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "slug",
                table: "clinics",
                type: "text",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "disability_type",
                table: "patient_government_ids");

            migrationBuilder.DropColumn(
                name: "hmo_plan_type",
                table: "patient_government_ids");

            migrationBuilder.DropColumn(
                name: "hmo_provider",
                table: "patient_government_ids");

            migrationBuilder.DropColumn(
                name: "slug",
                table: "clinics");
        }
    }
}
