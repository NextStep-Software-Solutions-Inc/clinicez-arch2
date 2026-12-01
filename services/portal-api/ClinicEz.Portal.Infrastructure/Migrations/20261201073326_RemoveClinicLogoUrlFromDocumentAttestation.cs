using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ClinicEz.Portal.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class RemoveClinicLogoUrlFromDocumentAttestation : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "ClinicLogoUrl",
                schema: "public",
                table: "DocumentAttestations");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "ClinicLogoUrl",
                schema: "public",
                table: "DocumentAttestations",
                type: "text",
                nullable: true);
        }
    }
}
