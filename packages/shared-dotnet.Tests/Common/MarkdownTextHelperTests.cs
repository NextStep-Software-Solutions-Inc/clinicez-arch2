using ClinicEz.Shared.Common;
using ClinicEz.Shared.Documents.Common;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;
using Xunit;

namespace ClinicEz.Shared.Tests.Common;

public class MarkdownTextHelperTests
{
    static MarkdownTextHelperTests()
    {
        QuestPDF.Settings.License = LicenseType.Community;
    }

    [Fact]
    public void ToPlainText_StripsMarkdownSyntax_PreservingReadableStructure()
    {
        var md = """
            ### Clinical Impression
            **Acute Viral URI** — *uncomplicated*

            - Rest at home
            - [x] Baseline vitals checked
            - [ ] Follow up in 3 days

            1. **Paracetamol 500mg** q6h PRN
            2. Oral hydration

            > Return immediately if fever persists >72h.
            """;

        var plain = MarkdownTextHelper.ToPlainText(md);

        Assert.DoesNotContain("###", plain);
        Assert.DoesNotContain("**", plain);
        Assert.DoesNotContain("*uncomplicated*", plain);
        Assert.DoesNotContain("> ", plain);
        Assert.Contains("Clinical Impression", plain);
        Assert.Contains("Acute Viral URI — uncomplicated", plain);
        Assert.Contains("• Rest at home", plain);
        Assert.Contains("[x] Baseline vitals checked", plain);
        Assert.Contains("[ ] Follow up in 3 days", plain);
        Assert.Contains("1. Paracetamol 500mg q6h PRN", plain);
        Assert.Contains("Return immediately if fever persists >72h.", plain);
    }

    [Fact]
    public void ToSingleLinePlainText_CollapsesMultilineAndDividersCleanly()
    {
        var md = "## Primary Diagnosis\n**Community-Acquired Pneumonia**\n---\n- Mild";
        var single = MarkdownTextHelper.ToSingleLinePlainText(md);

        Assert.DoesNotContain("\n", single);
        Assert.DoesNotContain("**", single);
        Assert.DoesNotContain("##", single);
        Assert.Contains("Primary Diagnosis", single);
        Assert.Contains("Community-Acquired Pneumonia", single);
        Assert.Contains("• Mild", single);
    }

    [Fact]
    public void ParseInline_PreservesClinicalShorthand_AndNeutralizesUnsafeLinks()
    {
        var shorthand = "WBC_count elevated, abrasion 2*3 cm, give 5mg * 2 daily";
        Assert.Equal(shorthand, MarkdownTextHelper.ToPlainText(shorthand));

        var xss = "See [alert](javascript:alert(1)) and [DOH](https://doh.gov.ph/guide)";
        var html = MarkdownTextHelper.ToSafeHtml(xss);
        Assert.DoesNotContain("javascript:", html);
        Assert.Contains("alert", html);
        Assert.Contains("href=\"https://doh.gov.ph/guide\"", html);
        Assert.Contains("rel=\"noopener noreferrer\"", html);
    }

    [Fact]
    public void ToSafeHtml_EscapesRawScriptTags_AndRendersRichMarkdown()
    {
        var md = "### Impression\n<script>alert('xss')</script>\n- **Normal** cardiac silhouette\n- No *active* infiltrate";
        var html = MarkdownTextHelper.ToSafeHtml(md);

        Assert.DoesNotContain("<script>", html);
        Assert.Contains("&lt;script&gt;", html);
        Assert.Contains("<strong>Normal</strong>", html);
        Assert.Contains("<em>active</em>", html);
        Assert.Contains("<ul", html);
    }

    [Fact]
    public void QuestPdfMarkdownExtensions_GeneratesValidPdfWithFullClinicalMarkdown()
    {
        var md = """
            ### History of Present Illness
            Patient presents with **fever** for *3 days* and `38.6C` peak temp.

            - Intermittent productive cough
              - Clear sputum
            - [x] Vitals recorded
            - [ ] Repeat CBC if fever persists

            1. Paracetamol 500mg PRN
            2. Oral hydration

            > Return immediately for dyspnea or chest pain.

            ---

            | Test | Result | Reference |
            | :--- | :---: | ---: |
            | WBC | **11.2** | 4.5-11.0 |
            | Hgb | 13.8 | 12.0-16.0 |

            ```
            BP: 120/80 -> 118/76
            ```
            """;

        var bytes = Document.Create(doc =>
        {
            doc.Page(page =>
            {
                page.Size(PageSizes.A4);
                page.Margin(24);
                page.Content().Column(col =>
                {
                    col.Markdown(md);
                    col.Item().PaddingTop(8).Text(t =>
                    {
                        t.Span("Diagnosis: ").Bold();
                        t.MarkdownInline("**Acute Viral URI** — *uncomplicated*");
                    });
                });
            });
        }).GeneratePdf();

        Assert.NotNull(bytes);
        Assert.True(bytes.Length > 1000);
        // PDF magic header "%PDF"
        Assert.Equal((byte)'%', bytes[0]);
        Assert.Equal((byte)'P', bytes[1]);
        Assert.Equal((byte)'D', bytes[2]);
        Assert.Equal((byte)'F', bytes[3]);
    }
}
