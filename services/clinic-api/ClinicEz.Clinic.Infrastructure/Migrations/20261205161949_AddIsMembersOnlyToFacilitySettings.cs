using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ClinicEz.Clinic.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddIsMembersOnlyToFacilitySettings : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "IsMembersOnly",
                schema: "public",
                table: "Settings",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.Sql(
                """
                UPDATE public."Settings"
                SET "IsMembersOnly" = TRUE
                WHERE "IsJoinEnabled" = TRUE
                  AND "JoinCode" IS NOT NULL
                  AND btrim("JoinCode") <> '';
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "IsMembersOnly",
                schema: "public",
                table: "Settings");
        }
    }
}
