using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ClinicEz.Organization.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddOrganizationFacilityCoordinates : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<double>(
                name: "Latitude",
                schema: "public",
                table: "OrganizationFacilities",
                type: "double precision",
                nullable: true);

            migrationBuilder.AddColumn<double>(
                name: "Longitude",
                schema: "public",
                table: "OrganizationFacilities",
                type: "double precision",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "Latitude",
                schema: "public",
                table: "OrganizationFacilities");

            migrationBuilder.DropColumn(
                name: "Longitude",
                schema: "public",
                table: "OrganizationFacilities");
        }
    }
}
