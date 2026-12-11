using System;
using ClinicEz.Shared.Auditing;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ClinicEz.Clinic.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddForensicAuditChainAndCorrelation : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "CorrelationId",
                schema: "public",
                table: "AuditEntries",
                type: "character varying(100)",
                maxLength: 100,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "EntryHash",
                schema: "public",
                table: "AuditEntries",
                type: "character varying(64)",
                maxLength: 64,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "PreviousHash",
                schema: "public",
                table: "AuditEntries",
                type: "character varying(64)",
                maxLength: 64,
                nullable: true);

            migrationBuilder.AddColumn<long>(
                name: "SequenceNumber",
                schema: "public",
                table: "AuditEntries",
                type: "bigint",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "TraceId",
                schema: "public",
                table: "AuditEntries",
                type: "character varying(100)",
                maxLength: 100,
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_AuditEntries_ClinicId_CorrelationId",
                schema: "public",
                table: "AuditEntries",
                columns: new[] { "ClinicId", "CorrelationId" });

            migrationBuilder.CreateIndex(
                name: "IX_AuditEntries_ClinicId_Outcome_Timestamp",
                schema: "public",
                table: "AuditEntries",
                columns: new[] { "ClinicId", "Outcome", "Timestamp" });

            migrationBuilder.CreateIndex(
                name: "IX_AuditEntries_ClinicId_SequenceNumber",
                schema: "public",
                table: "AuditEntries",
                columns: new[] { "ClinicId", "SequenceNumber" });

            if (migrationBuilder.ActiveProvider != null &&
                migrationBuilder.ActiveProvider.Contains("Npgsql", StringComparison.OrdinalIgnoreCase))
            {
                migrationBuilder.Sql(WormAuditDbGuard.BuildPostgresWormTriggerSql("public", "AuditEntries"));
            }
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            if (migrationBuilder.ActiveProvider != null &&
                migrationBuilder.ActiveProvider.Contains("Npgsql", StringComparison.OrdinalIgnoreCase))
            {
                migrationBuilder.Sql(WormAuditDbGuard.BuildDropPostgresWormTriggerSql("public", "AuditEntries"));
            }

            migrationBuilder.DropIndex(
                name: "IX_AuditEntries_ClinicId_CorrelationId",
                schema: "public",
                table: "AuditEntries");

            migrationBuilder.DropIndex(
                name: "IX_AuditEntries_ClinicId_Outcome_Timestamp",
                schema: "public",
                table: "AuditEntries");

            migrationBuilder.DropIndex(
                name: "IX_AuditEntries_ClinicId_SequenceNumber",
                schema: "public",
                table: "AuditEntries");

            migrationBuilder.DropColumn(
                name: "CorrelationId",
                schema: "public",
                table: "AuditEntries");

            migrationBuilder.DropColumn(
                name: "EntryHash",
                schema: "public",
                table: "AuditEntries");

            migrationBuilder.DropColumn(
                name: "PreviousHash",
                schema: "public",
                table: "AuditEntries");

            migrationBuilder.DropColumn(
                name: "SequenceNumber",
                schema: "public",
                table: "AuditEntries");

            migrationBuilder.DropColumn(
                name: "TraceId",
                schema: "public",
                table: "AuditEntries");
        }
    }
}
