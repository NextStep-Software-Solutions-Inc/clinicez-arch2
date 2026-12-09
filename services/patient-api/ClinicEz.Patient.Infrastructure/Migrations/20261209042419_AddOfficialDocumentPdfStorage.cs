using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ClinicEz.Patient.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddOfficialDocumentPdfStorage : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "encrypted_hash",
                table: "referral_letters",
                type: "character varying(200)",
                maxLength: 200,
                nullable: true);

            migrationBuilder.AddColumn<long>(
                name: "encrypted_size_bytes",
                table: "referral_letters",
                type: "bigint",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "encryption_algorithm",
                table: "referral_letters",
                type: "character varying(50)",
                maxLength: 50,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "encryption_iv_base64",
                table: "referral_letters",
                type: "character varying(100)",
                maxLength: 100,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "encryption_tag_base64",
                table: "referral_letters",
                type: "character varying(100)",
                maxLength: 100,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "file_content_type",
                table: "referral_letters",
                type: "character varying(100)",
                maxLength: 100,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "file_name",
                table: "referral_letters",
                type: "character varying(260)",
                maxLength: 260,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "file_storage_key",
                table: "referral_letters",
                type: "character varying(500)",
                maxLength: 500,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "wrapped_key_json",
                table: "referral_letters",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "encrypted_hash",
                table: "prescription_documents",
                type: "character varying(200)",
                maxLength: 200,
                nullable: true);

            migrationBuilder.AddColumn<long>(
                name: "encrypted_size_bytes",
                table: "prescription_documents",
                type: "bigint",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "encryption_algorithm",
                table: "prescription_documents",
                type: "character varying(50)",
                maxLength: 50,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "encryption_iv_base64",
                table: "prescription_documents",
                type: "character varying(100)",
                maxLength: 100,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "encryption_tag_base64",
                table: "prescription_documents",
                type: "character varying(100)",
                maxLength: 100,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "file_content_type",
                table: "prescription_documents",
                type: "character varying(100)",
                maxLength: 100,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "file_name",
                table: "prescription_documents",
                type: "character varying(260)",
                maxLength: 260,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "file_storage_key",
                table: "prescription_documents",
                type: "character varying(500)",
                maxLength: 500,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "wrapped_key_json",
                table: "prescription_documents",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "encrypted_hash",
                table: "medical_certificates",
                type: "character varying(200)",
                maxLength: 200,
                nullable: true);

            migrationBuilder.AddColumn<long>(
                name: "encrypted_size_bytes",
                table: "medical_certificates",
                type: "bigint",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "encryption_algorithm",
                table: "medical_certificates",
                type: "character varying(50)",
                maxLength: 50,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "encryption_iv_base64",
                table: "medical_certificates",
                type: "character varying(100)",
                maxLength: 100,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "encryption_tag_base64",
                table: "medical_certificates",
                type: "character varying(100)",
                maxLength: 100,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "file_content_type",
                table: "medical_certificates",
                type: "character varying(100)",
                maxLength: 100,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "file_name",
                table: "medical_certificates",
                type: "character varying(260)",
                maxLength: 260,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "file_storage_key",
                table: "medical_certificates",
                type: "character varying(500)",
                maxLength: 500,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "wrapped_key_json",
                table: "medical_certificates",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "encrypted_hash",
                table: "lab_request_slips",
                type: "character varying(200)",
                maxLength: 200,
                nullable: true);

            migrationBuilder.AddColumn<long>(
                name: "encrypted_size_bytes",
                table: "lab_request_slips",
                type: "bigint",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "encryption_algorithm",
                table: "lab_request_slips",
                type: "character varying(50)",
                maxLength: 50,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "encryption_iv_base64",
                table: "lab_request_slips",
                type: "character varying(100)",
                maxLength: 100,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "encryption_tag_base64",
                table: "lab_request_slips",
                type: "character varying(100)",
                maxLength: 100,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "file_content_type",
                table: "lab_request_slips",
                type: "character varying(100)",
                maxLength: 100,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "file_name",
                table: "lab_request_slips",
                type: "character varying(260)",
                maxLength: 260,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "file_storage_key",
                table: "lab_request_slips",
                type: "character varying(500)",
                maxLength: 500,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "wrapped_key_json",
                table: "lab_request_slips",
                type: "text",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "encrypted_hash",
                table: "referral_letters");

            migrationBuilder.DropColumn(
                name: "encrypted_size_bytes",
                table: "referral_letters");

            migrationBuilder.DropColumn(
                name: "encryption_algorithm",
                table: "referral_letters");

            migrationBuilder.DropColumn(
                name: "encryption_iv_base64",
                table: "referral_letters");

            migrationBuilder.DropColumn(
                name: "encryption_tag_base64",
                table: "referral_letters");

            migrationBuilder.DropColumn(
                name: "file_content_type",
                table: "referral_letters");

            migrationBuilder.DropColumn(
                name: "file_name",
                table: "referral_letters");

            migrationBuilder.DropColumn(
                name: "file_storage_key",
                table: "referral_letters");

            migrationBuilder.DropColumn(
                name: "wrapped_key_json",
                table: "referral_letters");

            migrationBuilder.DropColumn(
                name: "encrypted_hash",
                table: "prescription_documents");

            migrationBuilder.DropColumn(
                name: "encrypted_size_bytes",
                table: "prescription_documents");

            migrationBuilder.DropColumn(
                name: "encryption_algorithm",
                table: "prescription_documents");

            migrationBuilder.DropColumn(
                name: "encryption_iv_base64",
                table: "prescription_documents");

            migrationBuilder.DropColumn(
                name: "encryption_tag_base64",
                table: "prescription_documents");

            migrationBuilder.DropColumn(
                name: "file_content_type",
                table: "prescription_documents");

            migrationBuilder.DropColumn(
                name: "file_name",
                table: "prescription_documents");

            migrationBuilder.DropColumn(
                name: "file_storage_key",
                table: "prescription_documents");

            migrationBuilder.DropColumn(
                name: "wrapped_key_json",
                table: "prescription_documents");

            migrationBuilder.DropColumn(
                name: "encrypted_hash",
                table: "medical_certificates");

            migrationBuilder.DropColumn(
                name: "encrypted_size_bytes",
                table: "medical_certificates");

            migrationBuilder.DropColumn(
                name: "encryption_algorithm",
                table: "medical_certificates");

            migrationBuilder.DropColumn(
                name: "encryption_iv_base64",
                table: "medical_certificates");

            migrationBuilder.DropColumn(
                name: "encryption_tag_base64",
                table: "medical_certificates");

            migrationBuilder.DropColumn(
                name: "file_content_type",
                table: "medical_certificates");

            migrationBuilder.DropColumn(
                name: "file_name",
                table: "medical_certificates");

            migrationBuilder.DropColumn(
                name: "file_storage_key",
                table: "medical_certificates");

            migrationBuilder.DropColumn(
                name: "wrapped_key_json",
                table: "medical_certificates");

            migrationBuilder.DropColumn(
                name: "encrypted_hash",
                table: "lab_request_slips");

            migrationBuilder.DropColumn(
                name: "encrypted_size_bytes",
                table: "lab_request_slips");

            migrationBuilder.DropColumn(
                name: "encryption_algorithm",
                table: "lab_request_slips");

            migrationBuilder.DropColumn(
                name: "encryption_iv_base64",
                table: "lab_request_slips");

            migrationBuilder.DropColumn(
                name: "encryption_tag_base64",
                table: "lab_request_slips");

            migrationBuilder.DropColumn(
                name: "file_content_type",
                table: "lab_request_slips");

            migrationBuilder.DropColumn(
                name: "file_name",
                table: "lab_request_slips");

            migrationBuilder.DropColumn(
                name: "file_storage_key",
                table: "lab_request_slips");

            migrationBuilder.DropColumn(
                name: "wrapped_key_json",
                table: "lab_request_slips");
        }
    }
}
