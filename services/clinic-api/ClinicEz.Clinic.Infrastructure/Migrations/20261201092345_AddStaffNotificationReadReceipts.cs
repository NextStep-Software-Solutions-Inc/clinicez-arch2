using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ClinicEz.Clinic.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddStaffNotificationReadReceipts : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "StaffNotificationReadReceipts",
                schema: "public",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    NotificationId = table.Column<Guid>(type: "uuid", nullable: false),
                    StaffId = table.Column<Guid>(type: "uuid", nullable: false),
                    ReadAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    CreatedBy = table.Column<string>(type: "text", nullable: false),
                    UpdatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    UpdatedBy = table.Column<string>(type: "text", nullable: true),
                    IsDeleted = table.Column<bool>(type: "boolean", nullable: false),
                    DeletedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    DeletedBy = table.Column<string>(type: "text", nullable: true),
                    TenantId = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    ClinicId = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StaffNotificationReadReceipts", x => x.Id);
                    table.ForeignKey(
                        name: "FK_StaffNotificationReadReceipts_StaffNotifications_Notificati~",
                        column: x => x.NotificationId,
                        principalSchema: "public",
                        principalTable: "StaffNotifications",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_StaffNotificationReadReceipts_ClinicId_NotificationId_Staff~",
                schema: "public",
                table: "StaffNotificationReadReceipts",
                columns: new[] { "ClinicId", "NotificationId", "StaffId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_StaffNotificationReadReceipts_ClinicId_StaffId",
                schema: "public",
                table: "StaffNotificationReadReceipts",
                columns: new[] { "ClinicId", "StaffId" });

            migrationBuilder.CreateIndex(
                name: "IX_StaffNotificationReadReceipts_NotificationId",
                schema: "public",
                table: "StaffNotificationReadReceipts",
                column: "NotificationId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "StaffNotificationReadReceipts",
                schema: "public");
        }
    }
}
