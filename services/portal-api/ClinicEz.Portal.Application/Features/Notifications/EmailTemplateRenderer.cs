using System.Net;
using System.Net.Mail;
using System.Text;
using System.Text.RegularExpressions;
using ClinicEz.Shared.Interoperability;

namespace ClinicEz.Portal.Application.Features.Notifications;

public static class EmailTemplateKeys
{
    public const string StaffInvitation = "staff.invitation";
    public const string ContactMessage = "contact.message";
    public const string PatientClaimInvitation = "patient.claim.invitation";
    public const string AdminInvitation = "admin.invitation";
    public const string ClinicStaffInvitation = "clinic.staff.invitation";
    public const string ClinicStaffPasswordReset = "clinic.staff.password_reset";
    public const string PortalPasswordReset = "portal.password_reset";
    public const string PractitionerAffiliationConfirmation = "practitioner.affiliation.confirmation";
    public const string AppointmentBookingConfirmation = NotificationEmailTemplates.AppointmentBookingConfirmation;
    public const string ClinicPatientDocuments = NotificationEmailTemplates.ClinicPatientDocuments;
}

/// <param name="ReplyTo">Where a reply should go, when the template knows (for example the visitor of the contact form).</param>
public sealed record RenderedEmail(string Html, string Text, string? ReplyTo = null);

/// <summary>The request cannot be turned into an email (unknown template, missing or invalid value). Retrying will not help.</summary>
public sealed class EmailTemplateException(string message) : Exception(message);

/// <summary>
/// Renders the registered email templates. Every model value is HTML-encoded, links must be absolute http(s) URLs,
/// and a requester can only pick a template, never supply markup of its own.
/// </summary>
public interface IEmailTemplateRenderer
{
    /// <exception cref="EmailTemplateException">Unknown template, or a required value is missing or invalid.</exception>
    RenderedEmail Render(string templateKey, string subject, IReadOnlyDictionary<string, string> model);
}

public sealed partial class EmailTemplateRenderer : IEmailTemplateRenderer
{
    private const int MaxValueLength = 5000;

    public RenderedEmail Render(string templateKey, string subject, IReadOnlyDictionary<string, string> model)
    {
        foreach (var (key, value) in model)
        {
            if (value.Length > MaxValueLength)
            {
                throw new EmailTemplateException($"Template value '{key}' is longer than {MaxValueLength} characters.");
            }
        }

        return templateKey switch
        {
            EmailTemplateKeys.StaffInvitation => RenderStaffInvitation(subject, model),
            EmailTemplateKeys.ContactMessage => RenderContactMessage(subject, model),
            EmailTemplateKeys.PatientClaimInvitation => RenderPatientClaimInvitation(subject, model),
            EmailTemplateKeys.AdminInvitation => RenderAdminInvitation(subject, model),
            EmailTemplateKeys.ClinicStaffInvitation => RenderClinicStaffInvitation(subject, model),
            EmailTemplateKeys.ClinicStaffPasswordReset => RenderClinicStaffPasswordReset(subject, model),
            EmailTemplateKeys.PortalPasswordReset => RenderPortalPasswordReset(subject, model),
            EmailTemplateKeys.PractitionerAffiliationConfirmation => RenderPractitionerAffiliationConfirmation(subject, model),
            EmailTemplateKeys.AppointmentBookingConfirmation => RenderAppointmentBookingConfirmation(subject, model),
            EmailTemplateKeys.ClinicPatientDocuments => RenderClinicPatientDocuments(subject, model),
            _ => throw new EmailTemplateException($"Unknown email template '{templateKey}'.")
        };
    }

    private static RenderedEmail RenderStaffInvitation(string subject, IReadOnlyDictionary<string, string> model)
    {
        var inviteeName = Required(model, "inviteeName");
        var workspaceName = Required(model, "workspaceName");
        var role = Required(model, "role");
        var inviteUrl = RequiredHttpUrl(model, "inviteUrl");
        var facilityName = Optional(model, "facilityName");

        var facilityNote = facilityName is null
            ? string.Empty
            : $"""<p style="margin: 4px 0; color: #475569; font-size: 14px;"><strong>Branch Assignment:</strong> {Encode(facilityName)}</p>""";

        var html = Fill(StaffInvitationHtml, new Dictionary<string, string>
        {
            ["subject"] = Encode(subject),
            ["inviteeName"] = Encode(inviteeName),
            ["workspaceName"] = Encode(workspaceName),
            ["role"] = Encode(role),
            ["facilityNote"] = facilityNote,
            ["inviteUrl"] = Encode(inviteUrl)
        });

        var text = $"""
            Hello {inviteeName},

            You have been invited by {workspaceName} to join their clinical team on Clinic EZ as a {role}.

            Accept your invitation by visiting:
            {inviteUrl}

            This invitation will expire in 7 days.
            """;

        return new RenderedEmail(html, text);
    }

    private static RenderedEmail RenderContactMessage(string subject, IReadOnlyDictionary<string, string> model)
    {
        var name = Required(model, "name");
        var email = Required(model, "email");
        var message = Required(model, "message");

        var html = Fill(ContactMessageHtml, new Dictionary<string, string>
        {
            ["subject"] = Encode(subject),
            ["name"] = Encode(name),
            ["email"] = Encode(email),
            ["message"] = Encode(message).ReplaceLineEndings("<br />")
        });

        var text = $"Name: {name}\nEmail: {email}\nMessage: {message}";

        var replyTo = MailAddress.TryCreate(email, out var parsed) && parsed.Address == email.Trim() ? parsed.Address : null;
        return new RenderedEmail(html, text, replyTo);
    }

    private static RenderedEmail RenderPatientClaimInvitation(string subject, IReadOnlyDictionary<string, string> model)
    {
        var patientName = Required(model, "patientName");
        var facilityName = Required(model, "facilityName");
        var claimUrl = RequiredHttpUrl(model, "claimUrl");
        var ttlHours = Optional(model, "ttlHours") ?? "48";
        var expiresAt = Optional(model, "expiresAt") ?? "in 48 hours";

        var html = Fill(PatientClaimInvitationHtml, new Dictionary<string, string>
        {
            ["subject"] = Encode(subject),
            ["patientName"] = Encode(patientName),
            ["facilityName"] = Encode(facilityName),
            ["claimUrl"] = Encode(claimUrl),
            ["ttlHours"] = Encode(ttlHours),
            ["expiresAt"] = Encode(expiresAt)
        });

        var text = $"""
            Hello {patientName},

            Thank you for registering at {facilityName}.

            You can claim your permanent Clinic EZ Patient Account in 1-click by visiting:
            {claimUrl}

            This link is cryptographically signed and expires {expiresAt} (in {ttlHours} hours).

            Claiming your account allows you to track your queue status in real-time, access digital e-prescriptions and lab results, and check-in instantly at all Clinic EZ facilities.
            """;

        return new RenderedEmail(html, text);
    }

    private static string Required(IReadOnlyDictionary<string, string> model, string key) =>
        Optional(model, key) ?? throw new EmailTemplateException($"Template value '{key}' is required.");

    private static string? Optional(IReadOnlyDictionary<string, string> model, string key) =>
        model.TryGetValue(key, out var value) && !string.IsNullOrWhiteSpace(value) ? value.Trim() : null;

    private static string RequiredHttpUrl(IReadOnlyDictionary<string, string> model, string key)
    {
        var value = Required(model, key);
        if (!Uri.TryCreate(value, UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https"))
        {
            throw new EmailTemplateException($"Template value '{key}' must be an absolute http(s) URL.");
        }

        return uri.AbsoluteUri;
    }

    private static string? OptionalHttpUrl(IReadOnlyDictionary<string, string> model, string key)
    {
        var value = Optional(model, key);
        if (value is null) return null;
        if (!Uri.TryCreate(value, UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https"))
        {
            throw new EmailTemplateException($"Template value '{key}' must be an absolute http(s) URL.");
        }

        return uri.AbsoluteUri;
    }

    private static string Encode(string value) => WebUtility.HtmlEncode(value);

    private const string ResponsiveEmailStyles = """
        <style>
          @media only screen and (max-width: 600px) {
            body.email-body {
              padding: 0 !important;
              margin: 0 !important;
              background-color: #ffffff !important;
            }
            table.email-card {
              width: 100% !important;
              max-width: 100% !important;
              border: 0 !important;
              border-radius: 0 !important;
              box-shadow: none !important;
            }
            td.email-header {
              padding: 20px 16px 16px 16px !important;
            }
            td.email-content {
              padding: 20px 16px !important;
            }
            td.email-footer {
              padding: 16px !important;
            }
            table.email-inner-card {
              padding: 12px 14px !important;
              border-radius: 10px !important;
            }
            a.email-cta-btn {
              display: block !important;
              width: 100% !important;
              box-sizing: border-box !important;
              text-align: center !important;
              padding: 14px 16px !important;
            }
          }
        </style>
        """;

    /// <summary>Single pass, so a value that happens to contain <c>{{token}}</c> is never expanded again.</summary>
    private static string Fill(string template, IReadOnlyDictionary<string, string> values) =>
        PlaceholderPattern().Replace(template, match =>
        {
            var key = match.Groups[1].Value;
            if (key == "responsiveStyles") return ResponsiveEmailStyles;
            return values.TryGetValue(key, out var value) ? value : match.Value;
        });

    [GeneratedRegex(@"\{\{(\w+)\}\}")]
    private static partial Regex PlaceholderPattern();

    private const string StaffInvitationHtml = """
        <!DOCTYPE html>
        <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1.0" />
          <title>{{subject}}</title>
          {{responsiveStyles}}
        </head>
        <body class="email-body" style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 16px; color: #0f172a;">
          <table class="email-card" width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 16px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
            <!-- Header -->
            <tr>
              <td class="email-header" style="padding: 28px 32px 20px 32px; background: linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%); text-align: center;">
                <h1 style="color: #ffffff; margin: 0; font-size: 24px; font-weight: 800; letter-spacing: -0.5px;">Clinic EZ</h1>
                <p style="color: #e0e7ff; margin: 6px 0 0 0; font-size: 13px; font-weight: 500;">Clinical Operations &amp; Healthcare Platform</p>
              </td>
            </tr>

            <!-- Body -->
            <tr>
              <td class="email-content" style="padding: 28px 32px;">
                <h2 style="font-size: 18px; font-weight: 700; color: #1e293b; margin: 0 0 16px 0;">
                  Hello {{inviteeName}},
                </h2>
                <p style="font-size: 15px; line-height: 24px; color: #334155; margin: 0 0 20px 0;">
                  You have been invited by the administration of <strong>{{workspaceName}}</strong> to join their workspace team on Clinic EZ.
                </p>

                <!-- Details Card -->
                <table class="email-inner-card" width="100%" border="0" cellspacing="0" cellpadding="0" style="background: #f1f5f9; border-radius: 12px; padding: 16px; margin-bottom: 24px;">
                  <tr>
                    <td>
                      <p style="margin: 4px 0; color: #475569; font-size: 14px;"><strong>Workspace:</strong> {{workspaceName}}</p>
                      <p style="margin: 4px 0; color: #475569; font-size: 14px;"><strong>Assigned Role:</strong> {{role}}</p>
                      {{facilityNote}}
                    </td>
                  </tr>
                </table>

                <p style="font-size: 14px; line-height: 22px; color: #475569; margin: 0 0 28px 0;">
                  Click the button below to review and accept your invitation. You can sign in using your existing account or create a new one in seconds.
                </p>

                <!-- CTA Button -->
                <table width="100%" border="0" cellspacing="0" cellpadding="0">
                  <tr>
                    <td align="center">
                      <a class="email-cta-btn" href="{{inviteUrl}}" target="_blank" style="display: inline-block; background-color: #4f46e5; color: #ffffff; text-decoration: none; font-size: 15px; font-weight: 700; padding: 14px 32px; border-radius: 10px; box-shadow: 0 2px 4px rgba(79, 70, 229, 0.3);">
                        Accept &amp; Join Workspace &rarr;
                      </a>
                    </td>
                  </tr>
                </table>

                <!-- Link Fallback -->
                <p style="font-size: 12px; color: #94a3b8; line-height: 18px; margin: 32px 0 0 0; word-break: break-all;">
                  Or copy and paste this link into your browser:<br />
                  <a href="{{inviteUrl}}" style="color: #4f46e5; text-decoration: underline;">{{inviteUrl}}</a>
                </p>
              </td>
            </tr>

            <!-- Footer -->
            <tr>
              <td class="email-footer" style="padding: 20px 32px; background: #f8fafc; border-top: 1px solid #e2e8f0; text-align: center;">
                <p style="font-size: 12px; color: #64748b; margin: 0 0 4px 0;">
                  This invitation expires in <strong>7 days</strong>.
                </p>
                <p style="font-size: 11px; color: #94a3b8; margin: 0;">
                  If you did not expect this invitation, you can safely ignore this email.
                </p>
              </td>
            </tr>
          </table>
        </body>
        </html>
        """;

    private const string ContactMessageHtml = """
        <!DOCTYPE html>
        <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1.0" />
          <title>{{subject}}</title>
          {{responsiveStyles}}
        </head>
        <body class="email-body" style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 16px; color: #0f172a;">
          <table class="email-card" width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 16px; border: 1px solid #e2e8f0; overflow: hidden;">
            <tr>
              <td class="email-content" style="padding: 24px 32px;">
                <p style="margin: 0 0 8px 0; font-size: 14px;"><strong>Name:</strong> {{name}}</p>
                <p style="margin: 0 0 8px 0; font-size: 14px;"><strong>Email:</strong> {{email}}</p>
                <p style="margin: 0; font-size: 14px; line-height: 22px;"><strong>Message:</strong><br />{{message}}</p>
              </td>
            </tr>
          </table>
        </body>
        </html>
        """;

    private const string PatientClaimInvitationHtml = """
        <!DOCTYPE html>
        <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1.0" />
          <title>{{subject}}</title>
          {{responsiveStyles}}
        </head>
        <body class="email-body" style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 16px; color: #0f172a;">
          <table class="email-card" width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 16px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
            <!-- Teal Header -->
            <tr>
              <td class="email-header" style="padding: 28px 32px 20px 32px; background: linear-gradient(135deg, #0D6963 0%, #084c47 100%); text-align: center;">
                <h1 style="color: #ffffff; margin: 0; font-size: 24px; font-weight: 800; letter-spacing: -0.5px;">Clinic EZ</h1>
                <p style="color: #ccfbf1; margin: 6px 0 0 0; font-size: 13px; font-weight: 500;">Patient Health Records &amp; Clinic Portal</p>
              </td>
            </tr>

            <!-- Content Body -->
            <tr>
              <td class="email-content" style="padding: 28px 32px;">
                <h2 style="font-size: 18px; font-weight: 700; color: #1e293b; margin: 0 0 16px 0;">Hello {{patientName}},</h2>
                <p style="font-size: 15px; line-height: 24px; color: #334155; margin: 0 0 20px 0;">
                  Your intake registration at <strong>{{facilityName}}</strong> was received. You can now claim your permanent Clinic EZ Patient Account to access test results, e-prescriptions, and fast-track future check-ins.
                </p>

                <!-- CTA -->
                <table width="100%" border="0" cellspacing="0" cellpadding="0" style="margin: 28px 0;">
                  <tr>
                    <td align="center">
                      <a class="email-cta-btn" href="{{claimUrl}}" target="_blank" style="display: inline-block; background-color: #0D6963; color: #ffffff; text-decoration: none; font-size: 15px; font-weight: 700; padding: 14px 32px; border-radius: 10px; box-shadow: 0 2px 4px rgba(13, 105, 99, 0.3);">
                        Claim My Patient Account &rarr;
                      </a>
                    </td>
                  </tr>
                </table>

                <!-- Link Fallback -->
                <p style="font-size: 12px; color: #94a3b8; line-height: 18px; margin: 24px 0 0 0; word-break: break-all;">
                  Or copy and paste this link into your browser:<br />
                  <a href="{{claimUrl}}" style="color: #0D6963; text-decoration: underline;">{{claimUrl}}</a>
                </p>

                <!-- Notice -->
                <p style="font-size: 12px; color: #64748b; line-height: 18px; margin: 24px 0 0 0; text-align: center;">
                  This secure claim link expires in <strong>{{ttlHours}} hours</strong> ({{expiresAt}}).
                </p>
              </td>
            </tr>

            <!-- Footer -->
            <tr>
              <td class="email-footer" style="padding: 20px 32px; background: #f8fafc; border-top: 1px solid #e2e8f0; text-align: center;">
                <p style="font-size: 11px; color: #94a3b8; margin: 0;">
                  If you did not register at {{facilityName}}, you can safely ignore this email.
                </p>
              </td>
            </tr>
          </table>
        </body>
        </html>
        """;

    private static RenderedEmail RenderAdminInvitation(string subject, IReadOnlyDictionary<string, string> model)
    {
        var inviteeName = Required(model, "inviteeName");
        var role = Required(model, "role");
        var inviteUrl = RequiredHttpUrl(model, "inviteUrl");
        var inviterName = Optional(model, "inviterName");

        var inviterNote = inviterName is null
            ? "The platform administration"
            : Encode(inviterName);

        var html = Fill(AdminInvitationHtml, new Dictionary<string, string>
        {
            ["subject"] = Encode(subject),
            ["inviteeName"] = Encode(inviteeName),
            ["role"] = Encode(role),
            ["inviterNote"] = inviterNote,
            ["inviteUrl"] = Encode(inviteUrl)
        });

        var text = $"""
            Hello {inviteeName},

            You have been invited by {inviterNote} to join the Clinic EZ Platform Administration as {role}.

            Accept your invitation by visiting:
            {inviteUrl}

            This invitation will expire in 7 days.
            """;

        return new RenderedEmail(html, text);
    }

    private const string AdminInvitationHtml = """
        <!DOCTYPE html>
        <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1.0" />
          <title>{{subject}}</title>
          {{responsiveStyles}}
        </head>
        <body class="email-body" style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 16px; color: #0f172a;">
          <table class="email-card" width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 16px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
            <!-- Teal Header -->
            <tr>
              <td class="email-header" style="padding: 28px 32px 20px 32px; background: linear-gradient(135deg, #0D6963 0%, #084c47 100%); text-align: center;">
                <h1 style="color: #ffffff; margin: 0; font-size: 24px; font-weight: 800; letter-spacing: -0.5px;">Clinic EZ</h1>
                <p style="color: #ccfbf1; margin: 6px 0 0 0; font-size: 13px; font-weight: 500;">Platform Administration &amp; Governance</p>
              </td>
            </tr>

            <!-- Content Body -->
            <tr>
              <td class="email-content" style="padding: 28px 32px;">
                <h2 style="font-size: 18px; font-weight: 700; color: #1e293b; margin: 0 0 16px 0;">
                  Hello {{inviteeName}},
                </h2>
                <p style="font-size: 15px; line-height: 24px; color: #334155; margin: 0 0 20px 0;">
                  You have been invited by {{inviterNote}} to join the <strong>Clinic EZ Platform Administration</strong> team.
                </p>

                <!-- Details Card -->
                <table class="email-inner-card" width="100%" border="0" cellspacing="0" cellpadding="0" style="background: #f1f5f9; border-radius: 12px; padding: 16px; margin-bottom: 24px;">
                  <tr>
                    <td>
                      <p style="margin: 4px 0; color: #475569; font-size: 14px;"><strong>Target Domain:</strong> Clinic EZ Main Portal</p>
                      <p style="margin: 4px 0; color: #475569; font-size: 14px;"><strong>Administrative Role:</strong> {{role}}</p>
                    </td>
                  </tr>
                </table>

                <p style="font-size: 14px; line-height: 22px; color: #475569; margin: 0 0 28px 0;">
                  Click the button below to accept your invitation and activate your administrative console access. You can sign in with your existing account or create a new one.
                </p>

                <!-- CTA Button -->
                <table width="100%" border="0" cellspacing="0" cellpadding="0">
                  <tr>
                    <td align="center">
                      <a class="email-cta-btn" href="{{inviteUrl}}" target="_blank" style="display: inline-block; background-color: #0D6963; color: #ffffff; text-decoration: none; font-size: 15px; font-weight: 700; padding: 14px 32px; border-radius: 10px; box-shadow: 0 2px 4px rgba(13, 105, 99, 0.3);">
                        Accept Admin Invitation &rarr;
                      </a>
                    </td>
                  </tr>
                </table>

                <!-- Link Fallback -->
                <p style="font-size: 12px; color: #94a3b8; line-height: 18px; margin: 32px 0 0 0; word-break: break-all;">
                  Or copy and paste this link into your browser:<br />
                  <a href="{{inviteUrl}}" style="color: #0D6963; text-decoration: underline;">{{inviteUrl}}</a>
                </p>
              </td>
            </tr>

            <!-- Footer -->
            <tr>
              <td class="email-footer" style="padding: 20px 32px; background: #f8fafc; border-top: 1px solid #e2e8f0; text-align: center;">
                <p style="font-size: 12px; color: #64748b; margin: 0 0 4px 0;">
                  This invitation expires in <strong>7 days</strong>.
                </p>
                <p style="font-size: 11px; color: #94a3b8; margin: 0;">
                  If you did not expect this invitation, you can safely ignore this email.
                </p>
              </td>
            </tr>
          </table>
        </body>
        </html>
        """;

    private static RenderedEmail RenderClinicStaffInvitation(string subject, IReadOnlyDictionary<string, string> model)
    {
        var inviteeName = Required(model, "inviteeName");
        var clinicName = Optional(model, "clinicName") ?? Optional(model, "workspaceName") ?? Optional(model, "facilityName") ?? "Clinic EZ";
        var role = Required(model, "role");
        var inviteUrl = RequiredHttpUrl(model, "inviteUrl");

        var html = Fill(ClinicStaffInvitationHtml, new Dictionary<string, string>
        {
            ["subject"] = Encode(subject),
            ["inviteeName"] = Encode(inviteeName),
            ["clinicName"] = Encode(clinicName),
            ["role"] = Encode(role),
            ["inviteUrl"] = Encode(inviteUrl)
        });

        var text = $"""
            Hello {inviteeName},

            You have been invited by {clinicName} to join their clinical team on Clinic EZ as {role}.

            Accept your invitation and set up your workstation password by visiting:
            {inviteUrl}

            This invitation will expire in 7 days.
            """;

        return new RenderedEmail(html, text);
    }

    private const string ClinicStaffInvitationHtml = """
        <!DOCTYPE html>
        <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1.0" />
          <title>{{subject}}</title>
          {{responsiveStyles}}
        </head>
        <body class="email-body" style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 16px; color: #0f172a;">
          <table class="email-card" width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 16px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
            <!-- Teal Header -->
            <tr>
              <td class="email-header" style="padding: 28px 32px 20px 32px; background: linear-gradient(135deg, #0D6963 0%, #084c47 100%); text-align: center;">
                <h1 style="color: #ffffff; margin: 0; font-size: 24px; font-weight: 800; letter-spacing: -0.5px;">Clinic EZ</h1>
                <p style="color: #ccfbf1; margin: 6px 0 0 0; font-size: 13px; font-weight: 500;">Clinical Operations &amp; Practice Management</p>
              </td>
            </tr>

            <!-- Content Body -->
            <tr>
              <td class="email-content" style="padding: 28px 32px;">
                <h2 style="font-size: 18px; font-weight: 700; color: #1e293b; margin: 0 0 16px 0;">
                  Hello {{inviteeName}},
                </h2>
                <p style="font-size: 15px; line-height: 24px; color: #334155; margin: 0 0 20px 0;">
                  You have been invited by <strong>{{clinicName}}</strong> to join their clinical team on Clinic EZ as a <strong>{{role}}</strong>.
                </p>

                <!-- Details Card -->
                <table class="email-inner-card" width="100%" border="0" cellspacing="0" cellpadding="0" style="background: #f1f5f9; border-radius: 12px; padding: 16px; margin-bottom: 24px;">
                  <tr>
                    <td>
                      <p style="margin: 4px 0; color: #475569; font-size: 14px;"><strong>Clinic / Healthcare Facility:</strong> {{clinicName}}</p>
                      <p style="margin: 4px 0; color: #475569; font-size: 14px;"><strong>Assigned Role:</strong> {{role}}</p>
                    </td>
                  </tr>
                </table>

                <p style="font-size: 14px; line-height: 22px; color: #475569; margin: 0 0 28px 0;">
                  Click the button below to accept your invitation, review your facility details, and create your workstation password.
                </p>

                <!-- CTA Button -->
                <table width="100%" border="0" cellspacing="0" cellpadding="0">
                  <tr>
                    <td align="center">
                      <a class="email-cta-btn" href="{{inviteUrl}}" target="_blank" style="display: inline-block; background-color: #0D6963; color: #ffffff; text-decoration: none; font-size: 15px; font-weight: 700; padding: 14px 32px; border-radius: 10px; box-shadow: 0 2px 4px rgba(13, 105, 99, 0.3);">
                        Accept Invitation &amp; Set Password &rarr;
                      </a>
                    </td>
                  </tr>
                </table>

                <!-- Link Fallback -->
                <p style="font-size: 12px; color: #94a3b8; line-height: 18px; margin: 32px 0 0 0; word-break: break-all;">
                  Or copy and paste this link into your browser:<br />
                  <a href="{{inviteUrl}}" style="color: #0D6963; text-decoration: underline;">{{inviteUrl}}</a>
                </p>
              </td>
            </tr>

            <!-- Footer -->
            <tr>
              <td class="email-footer" style="padding: 20px 32px; background: #f8fafc; border-top: 1px solid #e2e8f0; text-align: center;">
                <p style="font-size: 12px; color: #64748b; margin: 0 0 4px 0;">
                  This invitation expires in <strong>7 days</strong>.
                </p>
                <p style="font-size: 11px; color: #94a3b8; margin: 0;">
                  If you did not expect this invitation, you can safely ignore this email.
                </p>
              </td>
            </tr>
          </table>
        </body>
        </html>
        """;

    private static RenderedEmail RenderClinicStaffPasswordReset(string subject, IReadOnlyDictionary<string, string> model)
    {
        var staffName = Optional(model, "staffName") ?? Required(model, "inviteeName");
        var clinicName = Optional(model, "clinicName") ?? Optional(model, "workspaceName") ?? Optional(model, "facilityName") ?? "Clinic EZ";
        var role = Optional(model, "role") ?? "Staff Member";
        var resetUrlKey = model.ContainsKey("resetUrl") ? "resetUrl" : "inviteUrl";
        var resetUrl = RequiredHttpUrl(model, resetUrlKey);

        var html = Fill(ClinicStaffPasswordResetHtml, new Dictionary<string, string>
        {
            ["subject"] = Encode(subject),
            ["staffName"] = Encode(staffName),
            ["clinicName"] = Encode(clinicName),
            ["role"] = Encode(role),
            ["resetUrl"] = Encode(resetUrl)
        });

        var text = $"""
            Hello {staffName},

            An administrator at {clinicName} has initiated a password reset for your Clinic EZ workstation account ({role}).

            Set your new workstation password by visiting:
            {resetUrl}

            This password reset link will expire in 7 days.
            """;

        return new RenderedEmail(html, text);
    }

    private const string ClinicStaffPasswordResetHtml = """
        <!DOCTYPE html>
        <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1.0" />
          <title>{{subject}}</title>
          {{responsiveStyles}}
        </head>
        <body class="email-body" style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 16px; color: #0f172a;">
          <table class="email-card" width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 16px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
            <!-- Teal Header -->
            <tr>
              <td class="email-header" style="padding: 28px 32px 20px 32px; background: linear-gradient(135deg, #0D6963 0%, #084c47 100%); text-align: center;">
                <h1 style="color: #ffffff; margin: 0; font-size: 24px; font-weight: 800; letter-spacing: -0.5px;">Clinic EZ</h1>
                <p style="color: #ccfbf1; margin: 6px 0 0 0; font-size: 13px; font-weight: 500;">Clinical Operations &amp; Practice Management</p>
              </td>
            </tr>

            <!-- Content Body -->
            <tr>
              <td class="email-content" style="padding: 28px 32px;">
                <h2 style="font-size: 18px; font-weight: 700; color: #1e293b; margin: 0 0 16px 0;">
                  Hello {{staffName}},
                </h2>
                <p style="font-size: 15px; line-height: 24px; color: #334155; margin: 0 0 20px 0;">
                  An administrator at <strong>{{clinicName}}</strong> has initiated a password reset for your Clinic EZ workstation account.
                </p>

                <!-- Details Card -->
                <table class="email-inner-card" width="100%" border="0" cellspacing="0" cellpadding="0" style="background: #f1f5f9; border-radius: 12px; padding: 16px; margin-bottom: 24px;">
                  <tr>
                    <td>
                      <p style="margin: 4px 0; color: #475569; font-size: 14px;"><strong>Clinic / Healthcare Facility:</strong> {{clinicName}}</p>
                      <p style="margin: 4px 0; color: #475569; font-size: 14px;"><strong>Assigned Role:</strong> {{role}}</p>
                    </td>
                  </tr>
                </table>

                <p style="font-size: 14px; line-height: 22px; color: #475569; margin: 0 0 28px 0;">
                  Click the button below to create a new workstation password and sign in.
                </p>

                <!-- CTA Button -->
                <table width="100%" border="0" cellspacing="0" cellpadding="0">
                  <tr>
                    <td align="center">
                      <a class="email-cta-btn" href="{{resetUrl}}" target="_blank" style="display: inline-block; background-color: #0D6963; color: #ffffff; text-decoration: none; font-size: 15px; font-weight: 700; padding: 14px 32px; border-radius: 10px; box-shadow: 0 2px 4px rgba(13, 105, 99, 0.3);">
                        Set New Workstation Password &rarr;
                      </a>
                    </td>
                  </tr>
                </table>

                <!-- Link Fallback -->
                <p style="font-size: 12px; color: #94a3b8; line-height: 18px; margin: 32px 0 0 0; word-break: break-all;">
                  Or copy and paste this link into your browser:<br />
                  <a href="{{resetUrl}}" style="color: #0D6963; text-decoration: underline;">{{resetUrl}}</a>
                </p>
              </td>
            </tr>

            <!-- Footer -->
            <tr>
              <td class="email-footer" style="padding: 20px 32px; background: #f8fafc; border-top: 1px solid #e2e8f0; text-align: center;">
                <p style="font-size: 12px; color: #64748b; margin: 0 0 4px 0;">
                  This password reset link expires in <strong>7 days</strong>.
                </p>
                <p style="font-size: 11px; color: #94a3b8; margin: 0;">
                  If you did not request or expect this password reset, please contact your clinic administrator.
                </p>
              </td>
            </tr>
          </table>
        </body>
        </html>
        """;

    private static RenderedEmail RenderPortalPasswordReset(string subject, IReadOnlyDictionary<string, string> model)
    {
        var recipientName = Optional(model, "recipientName") ?? Optional(model, "staffName") ?? Required(model, "inviteeName");
        var scopeName = Optional(model, "scopeName") ?? Optional(model, "workspaceName") ?? "Clinic EZ Portal";
        var role = Optional(model, "role") ?? "Member";
        var resetUrlKey = model.ContainsKey("resetUrl") ? "resetUrl" : "inviteUrl";
        var resetUrl = RequiredHttpUrl(model, resetUrlKey);

        var html = Fill(PortalPasswordResetHtml, new Dictionary<string, string>
        {
            ["subject"] = Encode(subject),
            ["recipientName"] = Encode(recipientName),
            ["scopeName"] = Encode(scopeName),
            ["role"] = Encode(role),
            ["resetUrl"] = Encode(resetUrl)
        });

        var text = $"""
            Hello {recipientName},

            An administrator at {scopeName} has initiated a password reset for your Clinic EZ account ({role}).

            Set your new password by visiting:
            {resetUrl}

            This password reset link will expire in 7 days.
            """;

        return new RenderedEmail(html, text);
    }

    private static RenderedEmail RenderPractitionerAffiliationConfirmation(string subject, IReadOnlyDictionary<string, string> model)
    {
        var practitionerName = Required(model, "practitionerName");
        var facilityName = Required(model, "facilityName");
        var professionKind = Optional(model, "professionKind") ?? "Practitioner";
        var confirmUrl = RequiredHttpUrl(model, "confirmUrl");
        var otpCode = Optional(model, "otpCode");

        var otpBlock = otpCode is null
            ? string.Empty
            : $"""<p style="margin: 12px 0 0 0; color: #0f172a; font-size: 14px;"><strong>Verification code:</strong> <code style="font-size: 16px; letter-spacing: 2px;">{Encode(otpCode)}</code></p>""";

        var html = $"""
            <!DOCTYPE html>
            <html lang="en">
            <head>
              <meta charset="utf-8" />
              <meta name="viewport" content="width=device-width, initial-scale=1.0" />
              <title>{Encode(subject)}</title>
              {ResponsiveEmailStyles}
            </head>
            <body class="email-body" style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 16px; color: #0f172a;">
              <table class="email-card" width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 12px; border: 1px solid #e2e8f0; overflow: hidden;">
                <tr>
                  <td class="email-header" style="padding: 24px 32px; background-color: #0D6963;">
                    <h1 style="color: #ffffff; margin: 0; font-size: 20px;">Clinic EZ Directory Verification</h1>
                  </td>
                </tr>
                <tr>
                  <td class="email-content" style="padding: 28px 32px;">
                    <p style="font-size: 15px; line-height: 22px; margin: 0 0 16px 0;">Hello {Encode(practitionerName)},</p>
                    <p style="font-size: 14px; line-height: 22px; color: #334155; margin: 0 0 16px 0;">
                      <strong>{Encode(facilityName)}</strong> requested to list your verified {Encode(professionKind)} credentials under their clinic directory on Clinic EZ.
                    </p>
                    {otpBlock}
                    <p style="margin: 24px 0;">
                      <a class="email-cta-btn" href="{Encode(confirmUrl)}" target="_blank" style="display: inline-block; background-color: #0D6963; color: #ffffff; text-decoration: none; font-size: 14px; font-weight: 600; padding: 12px 24px; border-radius: 8px;">Confirm Clinic Affiliation</a>
                    </p>
                    <p style="font-size: 12px; color: #64748b; word-break: break-all;">Link: <a href="{Encode(confirmUrl)}">{Encode(confirmUrl)}</a></p>
                  </td>
                </tr>
              </table>
            </body>
            </html>
            """;

        var text = $"""
            Hello {practitionerName},

            {facilityName} requested to list your verified {professionKind} credentials under their clinic directory on Clinic EZ.
            {(otpCode is null ? string.Empty : $"\nVerification code: {otpCode}\n")}
            Confirm your clinic affiliation by visiting:
            {confirmUrl}

            If you did not authorize this listing, do not confirm it.
            """;

        return new RenderedEmail(html, text);
    }

    private static RenderedEmail RenderAppointmentBookingConfirmation(string subject, IReadOnlyDictionary<string, string> model)
    {
        var patientName = Required(model, "patientName");
        var bookingReference = Required(model, "bookingReference").TrimStart('#');
        if (string.IsNullOrWhiteSpace(bookingReference))
        {
            throw new EmailTemplateException("Template value 'bookingReference' is required.");
        }

        var clinicName = Required(model, "clinicName");
        var scheduledDate = Required(model, "scheduledDate");
        var scheduledTime = Required(model, "scheduledTime");
        var doctorName = Optional(model, "doctorName") ?? "To be assigned";
        var consultationMode = Optional(model, "consultationMode") ?? "In-Person Visit";
        var clinicAddress = Optional(model, "clinicAddress");
        var reason = Optional(model, "reason");
        var appointmentsUrl = OptionalHttpUrl(model, "appointmentsUrl");

        var addressRow = clinicAddress is null
            ? string.Empty
            : $"""<p style="margin: 6px 0; color: #475569; font-size: 14px;"><strong>Location:</strong> {Encode(clinicAddress)}</p>""";

        var reasonRow = reason is null
            ? string.Empty
            : $"""<p style="margin: 6px 0; color: #475569; font-size: 14px;"><strong>Reason for Visit:</strong> {Encode(reason)}</p>""";

        var ctaBlock = appointmentsUrl is null
            ? string.Empty
            : $"""
                <!-- CTA Button -->
                <table width="100%" border="0" cellspacing="0" cellpadding="0" style="margin: 28px 0 0 0;">
                  <tr>
                    <td align="center">
                      <a class="email-cta-btn" href="{Encode(appointmentsUrl)}" target="_blank" style="display: inline-block; background-color: #0D6963; color: #ffffff; text-decoration: none; font-size: 15px; font-weight: 700; padding: 14px 32px; border-radius: 10px; box-shadow: 0 2px 4px rgba(13, 105, 99, 0.3);">
                        View in My Appointments &rarr;
                      </a>
                    </td>
                  </tr>
                </table>
                <p style="font-size: 12px; color: #94a3b8; line-height: 18px; margin: 20px 0 0 0; word-break: break-all;">
                  Or open in your browser:<br />
                  <a href="{Encode(appointmentsUrl)}" style="color: #0D6963; text-decoration: underline;">{Encode(appointmentsUrl)}</a>
                </p>
                """;

        var html = Fill(AppointmentBookingConfirmationHtml, new Dictionary<string, string>
        {
            ["subject"] = Encode(subject),
            ["patientName"] = Encode(patientName),
            ["bookingReference"] = Encode(bookingReference),
            ["clinicName"] = Encode(clinicName),
            ["doctorName"] = Encode(doctorName),
            ["scheduledDate"] = Encode(scheduledDate),
            ["scheduledTime"] = Encode(scheduledTime),
            ["consultationMode"] = Encode(consultationMode),
            ["addressRow"] = addressRow,
            ["reasonRow"] = reasonRow,
            ["ctaBlock"] = ctaBlock
        });

        var textBuilder = new StringBuilder();
        textBuilder.AppendLine($"Hello {patientName},");
        textBuilder.AppendLine();
        textBuilder.AppendLine($"Your appointment request at {clinicName} has been sent to the clinic for confirmation.");
        textBuilder.AppendLine();
        textBuilder.AppendLine($"Booking Ref: #{bookingReference}");
        textBuilder.AppendLine($"Clinic: {clinicName}");
        if (clinicAddress is not null)
        {
            textBuilder.AppendLine($"Location: {clinicAddress}");
        }
        textBuilder.AppendLine($"Doctor: {doctorName}");
        textBuilder.AppendLine($"Date: {scheduledDate}");
        textBuilder.AppendLine($"Time: {scheduledTime}");
        textBuilder.AppendLine($"Consultation Mode: {consultationMode}");
        if (reason is not null)
        {
            textBuilder.AppendLine($"Reason for Visit: {reason}");
        }
        if (appointmentsUrl is not null)
        {
            textBuilder.AppendLine();
            textBuilder.AppendLine($"View your appointment details at: {appointmentsUrl}");
        }
        textBuilder.AppendLine();
        textBuilder.Append("We'll notify you once the clinic confirms your appointment. You can track, reschedule, or cancel your request anytime in Clinic EZ.");

        return new RenderedEmail(html, textBuilder.ToString());
    }

    private static RenderedEmail RenderClinicPatientDocuments(string subject, IReadOnlyDictionary<string, string> model)
    {
        var patientName = Required(model, "patientName");
        var clinicName = Required(model, "clinicName");
        var documentDate = Required(model, "documentDate");
        var documentListRaw = Required(model, "documentList");
        var clinicContact = Optional(model, "clinicContact");
        var noticeNote = Optional(model, "noticeNote");

        var documentLines = documentListRaw
            .Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Where(line => !string.IsNullOrWhiteSpace(line))
            .ToArray();

        if (documentLines.Length == 0)
        {
            throw new EmailTemplateException("Template value 'documentList' must contain at least one document item.");
        }

        var listItemsHtml = new StringBuilder();
        foreach (var line in documentLines)
        {
            listItemsHtml.Append($"""<li style="margin: 6px 0; color: #334155; font-size: 14px; line-height: 20px;">{Encode(line)}</li>""");
        }

        var contactRowHtml = clinicContact is null
            ? string.Empty
            : $"""<p style="margin: 6px 0 0 0; color: #475569; font-size: 13px;"><strong>Clinic Contact:</strong> {Encode(clinicContact)}</p>""";

        var noticeBlockHtml = noticeNote is null
            ? string.Empty
            : $"""
                <table class="email-inner-card" width="100%" border="0" cellspacing="0" cellpadding="0" style="background: #fffbeb; border: 1px solid #fde68a; border-radius: 10px; padding: 12px 16px; margin-bottom: 20px;">
                  <tr>
                    <td>
                      <p style="margin: 0; color: #92400e; font-size: 13px; line-height: 19px;"><strong>Important Notice:</strong> {Encode(noticeNote)}</p>
                    </td>
                  </tr>
                </table>
                """;

        var html = Fill(ClinicPatientDocumentsHtml, new Dictionary<string, string>
        {
            ["subject"] = Encode(subject),
            ["patientName"] = Encode(patientName),
            ["clinicName"] = Encode(clinicName),
            ["documentDate"] = Encode(documentDate),
            ["documentItems"] = listItemsHtml.ToString(),
            ["contactRow"] = contactRowHtml,
            ["noticeBlock"] = noticeBlockHtml
        });

        var textBuilder = new StringBuilder();
        textBuilder.AppendLine($"Hello {patientName},");
        textBuilder.AppendLine();
        textBuilder.AppendLine($"Please find attached your official signed clinical document copy(ies) from {clinicName} ({documentDate}).");
        textBuilder.AppendLine();
        textBuilder.AppendLine("Attached Documents:");
        foreach (var line in documentLines)
        {
            textBuilder.AppendLine($"- {line}");
        }
        if (noticeNote is not null)
        {
            textBuilder.AppendLine();
            textBuilder.AppendLine($"Important Notice: {noticeNote}");
        }
        if (clinicContact is not null)
        {
            textBuilder.AppendLine();
            textBuilder.AppendLine($"Clinic Contact: {clinicContact}");
        }
        textBuilder.AppendLine();
        textBuilder.Append("CONFIDENTIALITY NOTICE: This email and its attached medical documents contain sensitive personal health information protected under the Philippine Data Privacy Act of 2012 (RA 10173). If you received this message in error, please delete it immediately and notify the issuing clinic.");

        return new RenderedEmail(html, textBuilder.ToString());
    }

    private const string ClinicPatientDocumentsHtml = """
        <!DOCTYPE html>
        <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1.0" />
          <title>{{subject}}</title>
          {{responsiveStyles}}
        </head>
        <body class="email-body" style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 16px; color: #0f172a;">
          <table class="email-card" width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 16px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
            <!-- Teal Header -->
            <tr>
              <td class="email-header" style="padding: 28px 32px 20px 32px; background: linear-gradient(135deg, #0D6963 0%, #084c47 100%); text-align: center;">
                <h1 style="color: #ffffff; margin: 0; font-size: 24px; font-weight: 800; letter-spacing: -0.5px;">{{clinicName}}</h1>
                <p style="color: #ccfbf1; margin: 6px 0 0 0; font-size: 13px; font-weight: 500;">Official Signed Clinical Documents &bull; Powered by Clinic EZ</p>
              </td>
            </tr>

            <!-- Content Body -->
            <tr>
              <td class="email-content" style="padding: 28px 32px;">
                <h2 style="font-size: 18px; font-weight: 700; color: #0f172a; margin: 0 0 12px 0;">
                  Hello {{patientName}},
                </h2>
                <p style="font-size: 15px; line-height: 24px; color: #334155; margin: 0 0 20px 0;">
                  Please find attached your official signed clinical document copy(ies) issued by <strong>{{clinicName}}</strong> on <strong>{{documentDate}}</strong>.
                </p>

                <!-- Attached Document Summary Card -->
                <table class="email-inner-card" width="100%" border="0" cellspacing="0" cellpadding="0" style="background: #f1f5f9; border-radius: 12px; padding: 16px 20px; margin-bottom: 20px;">
                  <tr>
                    <td>
                      <p style="margin: 0 0 8px 0; color: #0f172a; font-size: 13px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.4px;">Attached Documents</p>
                      <ul style="margin: 0; padding-left: 18px;">
                        {{documentItems}}
                      </ul>
                      {{contactRow}}
                    </td>
                  </tr>
                </table>

                {{noticeBlock}}

                <p style="font-size: 13px; line-height: 20px; color: #475569; margin: 0;">
                  For your privacy, clinical details are contained strictly within the attached official PDF documents. You may download, print, or present these documents as needed.
                </p>
              </td>
            </tr>

            <!-- Confidentiality Footer -->
            <tr>
              <td class="email-footer" style="padding: 20px 32px; background: #f8fafc; border-top: 1px solid #e2e8f0; text-align: center;">
                <p style="font-size: 11px; color: #64748b; line-height: 17px; margin: 0;">
                  <strong>Confidentiality Notice (RA 10173):</strong> This email and its attached documents contain sensitive personal health information intended solely for the named patient. If you received this in error, please delete it immediately and notify {{clinicName}}.
                </p>
              </td>
            </tr>
          </table>
        </body>
        </html>
        """;

    private const string AppointmentBookingConfirmationHtml = """
        <!DOCTYPE html>
        <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1.0" />
          <title>{{subject}}</title>
          {{responsiveStyles}}
        </head>
        <body class="email-body" style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 16px; color: #0f172a;">
          <table class="email-card" width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 16px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
            <!-- Teal Header -->
            <tr>
              <td class="email-header" style="padding: 28px 32px 20px 32px; background: linear-gradient(135deg, #0D6963 0%, #084c47 100%); text-align: center;">
                <h1 style="color: #ffffff; margin: 0; font-size: 24px; font-weight: 800; letter-spacing: -0.5px;">Clinic EZ</h1>
                <p style="color: #ccfbf1; margin: 6px 0 0 0; font-size: 13px; font-weight: 500;">Appointment Booking Summary</p>
              </td>
            </tr>

            <!-- Content Body -->
            <tr>
              <td class="email-content" style="padding: 28px 32px;">
                <h2 style="font-size: 20px; font-weight: 700; color: #0f172a; margin: 0 0 8px 0;">
                  Appointment Request Received!
                </h2>
                <p style="font-size: 15px; line-height: 24px; color: #334155; margin: 0 0 20px 0;">
                  Hello {{patientName}}, we've received your appointment request for <strong>{{clinicName}}</strong> and sent it to the clinic for confirmation.
                </p>

                <!-- Booking Reference Pill -->
                <table class="email-inner-card" width="100%" border="0" cellspacing="0" cellpadding="0" style="background: #f0fdfa; border: 1px solid #99f6e4; border-radius: 12px; padding: 14px 16px; margin-bottom: 20px;">
                  <tr>
                    <td align="center">
                      <span style="font-size: 12px; font-weight: 700; letter-spacing: 0.6px; text-transform: uppercase; color: #0f766e;">Booking Reference</span><br />
                      <span style="font-size: 20px; font-weight: 800; color: #0D6963; letter-spacing: 0.5px;">#{{bookingReference}}</span>
                    </td>
                  </tr>
                </table>

                <!-- Details Card -->
                <table class="email-inner-card" width="100%" border="0" cellspacing="0" cellpadding="0" style="background: #f1f5f9; border-radius: 12px; padding: 16px; margin-bottom: 20px;">
                  <tr>
                    <td>
                      <p style="margin: 6px 0; color: #475569; font-size: 14px;"><strong>Clinic:</strong> {{clinicName}}</p>
                      {{addressRow}}
                      <p style="margin: 6px 0; color: #475569; font-size: 14px;"><strong>Doctor:</strong> {{doctorName}}</p>
                      <p style="margin: 6px 0; color: #475569; font-size: 14px;"><strong>Date:</strong> {{scheduledDate}}</p>
                      <p style="margin: 6px 0; color: #475569; font-size: 14px;"><strong>Time:</strong> {{scheduledTime}}</p>
                      <p style="margin: 6px 0; color: #475569; font-size: 14px;"><strong>Mode:</strong> {{consultationMode}}</p>
                      {{reasonRow}}
                    </td>
                  </tr>
                </table>

                <p style="font-size: 13px; line-height: 20px; color: #475569; margin: 0;">
                  We'll notify you once the clinic confirms your appointment. You can view, reschedule, or cancel this request anytime in your Clinic EZ Patient Portal.
                </p>

                {{ctaBlock}}
              </td>
            </tr>

            <!-- Footer -->
            <tr>
              <td class="email-footer" style="padding: 20px 32px; background: #f8fafc; border-top: 1px solid #e2e8f0; text-align: center;">
                <p style="font-size: 11px; color: #94a3b8; margin: 0;">
                  This is an automated booking summary for your appointment request at {{clinicName}}. If you did not make this request, please contact the clinic directly.
                </p>
              </td>
            </tr>
          </table>
        </body>
        </html>
        """;

    private const string PortalPasswordResetHtml = """
        <!DOCTYPE html>
        <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1.0" />
          <title>{{subject}}</title>
          {{responsiveStyles}}
        </head>
        <body class="email-body" style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 16px; color: #0f172a;">
          <table class="email-card" width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 16px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
            <!-- Teal Header -->
            <tr>
              <td class="email-header" style="padding: 28px 32px 20px 32px; background: linear-gradient(135deg, #0D6963 0%, #084c47 100%); text-align: center;">
                <h1 style="color: #ffffff; margin: 0; font-size: 24px; font-weight: 800; letter-spacing: -0.5px;">Clinic EZ</h1>
                <p style="color: #ccfbf1; margin: 6px 0 0 0; font-size: 13px; font-weight: 500;">Healthcare Operations &amp; Workspace Portal</p>
              </td>
            </tr>

            <!-- Content Body -->
            <tr>
              <td class="email-content" style="padding: 28px 32px;">
                <h2 style="font-size: 18px; font-weight: 700; color: #1e293b; margin: 0 0 16px 0;">
                  Hello {{recipientName}},
                </h2>
                <p style="font-size: 15px; line-height: 24px; color: #334155; margin: 0 0 20px 0;">
                  An administrator at <strong>{{scopeName}}</strong> has initiated a password reset for your Clinic EZ account.
                </p>

                <!-- Details Card -->
                <table class="email-inner-card" width="100%" border="0" cellspacing="0" cellpadding="0" style="background: #f1f5f9; border-radius: 12px; padding: 16px; margin-bottom: 24px;">
                  <tr>
                    <td>
                      <p style="margin: 4px 0; color: #475569; font-size: 14px;"><strong>Organization / Scope:</strong> {{scopeName}}</p>
                      <p style="margin: 4px 0; color: #475569; font-size: 14px;"><strong>Role:</strong> {{role}}</p>
                    </td>
                  </tr>
                </table>

                <p style="font-size: 14px; line-height: 22px; color: #475569; margin: 0 0 28px 0;">
                  Click the button below to create a new password for your account.
                </p>

                <!-- CTA Button -->
                <table width="100%" border="0" cellspacing="0" cellpadding="0">
                  <tr>
                    <td align="center">
                      <a class="email-cta-btn" href="{{resetUrl}}" target="_blank" style="display: inline-block; background-color: #0D6963; color: #ffffff; text-decoration: none; font-size: 15px; font-weight: 700; padding: 14px 32px; border-radius: 10px; box-shadow: 0 2px 4px rgba(13, 105, 99, 0.3);">
                        Set New Password &rarr;
                      </a>
                    </td>
                  </tr>
                </table>

                <!-- Link Fallback -->
                <p style="font-size: 12px; color: #94a3b8; line-height: 18px; margin: 32px 0 0 0; word-break: break-all;">
                  Or copy and paste this link into your browser:<br />
                  <a href="{{resetUrl}}" style="color: #0D6963; text-decoration: underline;">{{resetUrl}}</a>
                </p>
              </td>
            </tr>

            <!-- Footer -->
            <tr>
              <td class="email-footer" style="padding: 20px 32px; background: #f8fafc; border-top: 1px solid #e2e8f0; text-align: center;">
                <p style="font-size: 12px; color: #64748b; margin: 0 0 4px 0;">
                  This password reset link expires in <strong>7 days</strong>.
                </p>
                <p style="font-size: 11px; color: #94a3b8; margin: 0;">
                  If you did not request or expect this password reset, please contact your administrator.
                </p>
              </td>
            </tr>
          </table>
        </body>
        </html>
        """;
}
