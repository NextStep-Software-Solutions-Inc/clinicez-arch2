using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ClinicEz.Portal.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddIsMembersOnlyToFacilities : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "IsMembersOnly",
                schema: "public",
                table: "Facilities",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.Sql(
                """
                UPDATE public."Facilities"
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
                table: "Facilities");
        }
    }
}
