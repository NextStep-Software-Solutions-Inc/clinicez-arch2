using System;
using System.Collections.Generic;
using ClinicEz.Shared.Common;
using QuestPDF.Fluent;
using QuestPDF.Infrastructure;

namespace ClinicEz.Shared.Documents.Common;

public sealed class MarkdownPdfOptions
{
    public float FontSize { get; init; } = 9.5f;
    public float LineHeight { get; init; } = 1.35f;
    public float BlockSpacing { get; init; } = 4f;
    public string TextColor { get; init; } = "#1E293B";
    public string MutedColor { get; init; } = "#64748B";
    public string AccentColor { get; init; } = "#0D6963";
    public string BorderColor { get; init; } = "#E2E8F0";
    public string SubtleSurfaceColor { get; init; } = "#F8FAFC";
    public string CodeSurfaceColor { get; init; } = "#F1F5F9";
    public bool DefaultBold { get; init; }
}

/// <summary>
/// QuestPDF extension methods for rendering clinical Markdown (headings, bold, italic,
/// strikethrough, inline code, bullet/numbered/checklist lists, blockquotes, dividers,
/// fenced code blocks, and GFM tables) cleanly inside official ClinicEZ PDF documents.
/// </summary>
public static class QuestPdfMarkdownExtensions
{
    /// <summary>
    /// Renders inline Markdown formatting (<c>**bold**</c>, <c>*italic*</c>, <c>~~strike~~</c>,
    /// <c>`code`</c>, safe links) directly into an existing QuestPDF <see cref="TextDescriptor"/>.
    /// </summary>
    public static void MarkdownInline(
        this TextDescriptor text,
        string? rawInput,
        MarkdownPdfOptions? options = null)
    {
        if (string.IsNullOrEmpty(rawInput)) return;
        var opts = options ?? new MarkdownPdfOptions();
        var nodes = MarkdownTextHelper.ParseInline(rawInput);
        RenderInlineNodes(text, nodes, opts, bold: opts.DefaultBold, italic: false, strike: false, colorOverride: null);
    }

    /// <summary>
    /// Renders full multi-block clinical Markdown into a QuestPDF <see cref="ColumnDescriptor"/>.
    /// </summary>
    public static void Markdown(
        this ColumnDescriptor col,
        string? rawInput,
        MarkdownPdfOptions? options = null,
        string? emptyFallback = null)
    {
        var opts = options ?? new MarkdownPdfOptions();
        var blocks = MarkdownTextHelper.ParseBlocks(rawInput);

        if (blocks.Count == 0)
        {
            if (!string.IsNullOrWhiteSpace(emptyFallback))
            {
                col.Item().Text(emptyFallback).FontSize(opts.FontSize).Italic().FontColor(opts.MutedColor);
            }
            return;
        }

        col.Item().Column(inner =>
        {
            inner.Spacing(opts.BlockSpacing);
            RenderBlocks(inner, blocks, opts);
        });
    }

    private static void RenderBlocks(
        ColumnDescriptor col,
        IReadOnlyList<MarkdownBlockNode> blocks,
        MarkdownPdfOptions opts)
    {
        foreach (var block in blocks)
        {
            switch (block.Kind)
            {
                case MarkdownBlockKind.Heading:
                {
                    var headingSize = block.HeadingLevel switch
                    {
                        1 => opts.FontSize + 2.5f,
                        2 => opts.FontSize + 1.5f,
                        3 => opts.FontSize + 0.5f,
                        _ => opts.FontSize
                    };
                    var headingColor = block.HeadingLevel == 3 ? opts.AccentColor : opts.TextColor;
                    var headingOpts = new MarkdownPdfOptions
                    {
                        FontSize = headingSize,
                        LineHeight = opts.LineHeight,
                        TextColor = headingColor,
                        MutedColor = opts.MutedColor,
                        AccentColor = opts.AccentColor,
                        BorderColor = opts.BorderColor,
                        SubtleSurfaceColor = opts.SubtleSurfaceColor,
                        CodeSurfaceColor = opts.CodeSurfaceColor,
                        DefaultBold = true
                    };
                    col.Item().PaddingTop(2).Text(t =>
                    {
                        t.DefaultTextStyle(s => s.FontSize(headingSize).LineHeight(opts.LineHeight).FontColor(headingColor).Bold());
                        RenderInlineNodes(t, block.InlineChildren, headingOpts, bold: true, italic: false, strike: false, colorOverride: headingColor);
                    });
                    break;
                }

                case MarkdownBlockKind.Paragraph:
                    if (block.ParagraphLines is { Count: > 0 })
                    {
                        col.Item().Text(t =>
                        {
                            t.DefaultTextStyle(s => s.FontSize(opts.FontSize).LineHeight(opts.LineHeight).FontColor(opts.TextColor));
                            for (var lineIdx = 0; lineIdx < block.ParagraphLines.Count; lineIdx++)
                            {
                                if (lineIdx > 0) t.Span("\n");
                                RenderInlineNodes(t, block.ParagraphLines[lineIdx], opts, bold: opts.DefaultBold, italic: false, strike: false, colorOverride: null);
                            }
                        });
                    }
                    break;

                case MarkdownBlockKind.List:
                    if (block.ListItems is { Count: > 0 })
                    {
                        col.Item().Column(listCol =>
                        {
                            listCol.Spacing(Math.Max(2f, opts.BlockSpacing * 0.6f));
                            var counter = block.ListStart;
                            foreach (var item in block.ListItems)
                            {
                                var leftPad = item.Indent * 12f;
                                var marker = block.Ordered
                                    ? $"{counter++}."
                                    : item.Checked.HasValue
                                        ? (item.Checked.Value ? "[x]" : "[ ]")
                                        : "•";
                                var markerColor = item.Checked == true ? opts.AccentColor : opts.AccentColor;
                                var isChecked = item.Checked == true;

                                listCol.Item().PaddingLeft(leftPad).Row(row =>
                                {
                                    row.Spacing(4);
                                    row.ConstantItem(block.Ordered || item.Checked.HasValue ? 18 : 10)
                                        .AlignRight()
                                        .Text(marker)
                                        .FontSize(opts.FontSize)
                                        .LineHeight(opts.LineHeight)
                                        .Bold()
                                        .FontColor(markerColor);

                                    row.RelativeItem().Text(t =>
                                    {
                                        var itemColor = isChecked ? opts.MutedColor : opts.TextColor;
                                        t.DefaultTextStyle(s => s.FontSize(opts.FontSize).LineHeight(opts.LineHeight).FontColor(itemColor));
                                        RenderInlineNodes(
                                            t,
                                            item.Children,
                                            opts,
                                            bold: opts.DefaultBold,
                                            italic: false,
                                            strike: isChecked,
                                            colorOverride: isChecked ? opts.MutedColor : null);
                                    });
                                });
                            }
                        });
                    }
                    break;

                case MarkdownBlockKind.Blockquote:
                    if (block.QuoteBlocks is { Count: > 0 })
                    {
                        var quoteOpts = new MarkdownPdfOptions
                        {
                            FontSize = opts.FontSize,
                            LineHeight = opts.LineHeight,
                            BlockSpacing = Math.Max(2f, opts.BlockSpacing * 0.7f),
                            TextColor = opts.MutedColor,
                            MutedColor = opts.MutedColor,
                            AccentColor = opts.AccentColor,
                            BorderColor = opts.BorderColor,
                            SubtleSurfaceColor = opts.SubtleSurfaceColor,
                            CodeSurfaceColor = opts.CodeSurfaceColor,
                            DefaultBold = false
                        };
                        col.Item()
                            .BorderLeft(2.5f)
                            .BorderColor(opts.AccentColor)
                            .Background(opts.SubtleSurfaceColor)
                            .PaddingVertical(4)
                            .PaddingHorizontal(8)
                            .Column(quoteCol =>
                            {
                                quoteCol.Spacing(quoteOpts.BlockSpacing);
                                RenderBlocks(quoteCol, block.QuoteBlocks, quoteOpts);
                            });
                    }
                    break;

                case MarkdownBlockKind.CodeBlock:
                    col.Item()
                        .Background(opts.CodeSurfaceColor)
                        .Border(0.5f)
                        .BorderColor(opts.BorderColor)
                        .PaddingVertical(4)
                        .PaddingHorizontal(6)
                        .Text(block.CodeContent ?? string.Empty)
                        .FontFamily("Courier New")
                        .FontSize(Math.Max(7.5f, opts.FontSize - 1f))
                        .LineHeight(1.3f)
                        .FontColor(opts.TextColor);
                    break;

                case MarkdownBlockKind.HorizontalRule:
                    col.Item().PaddingVertical(2).LineHorizontal(0.75f).LineColor(opts.BorderColor);
                    break;

                case MarkdownBlockKind.Table:
                    if (block.TableHeaders is { Count: > 0 })
                    {
                        var colCount = block.TableHeaders.Count;
                        col.Item().Table(table =>
                        {
                            table.ColumnsDefinition(cols =>
                            {
                                for (var c = 0; c < colCount; c++) cols.RelativeColumn();
                            });

                            table.Header(header =>
                            {
                                for (var c = 0; c < colCount; c++)
                                {
                                    var align = block.TableAlignments != null && c < block.TableAlignments.Count
                                        ? block.TableAlignments[c]
                                        : MarkdownTableAlignment.Left;
                                    var cell = header.Cell()
                                        .Background(opts.SubtleSurfaceColor)
                                        .Border(0.5f)
                                        .BorderColor(opts.BorderColor)
                                        .PaddingVertical(3)
                                        .PaddingHorizontal(5);
                                    ApplyCellAlignment(cell, align).Text(t =>
                                    {
                                        t.DefaultTextStyle(s => s.FontSize(Math.Max(7.5f, opts.FontSize - 1f)).Bold().FontColor(opts.TextColor));
                                        RenderInlineNodes(t, block.TableHeaders[c], opts, bold: true, italic: false, strike: false, colorOverride: opts.TextColor);
                                    });
                                }
                            });

                            if (block.TableRows != null)
                            {
                                for (var r = 0; r < block.TableRows.Count; r++)
                                {
                                    var row = block.TableRows[r];
                                    var rowBg = r % 2 == 1 ? opts.SubtleSurfaceColor : "#FFFFFF";
                                    for (var c = 0; c < colCount; c++)
                                    {
                                        var align = block.TableAlignments != null && c < block.TableAlignments.Count
                                            ? block.TableAlignments[c]
                                            : MarkdownTableAlignment.Left;
                                        var cell = table.Cell()
                                            .Background(rowBg)
                                            .Border(0.5f)
                                            .BorderColor(opts.BorderColor)
                                            .PaddingVertical(3)
                                            .PaddingHorizontal(5);
                                        var cellNodes = c < row.Count ? row[c] : Array.Empty<MarkdownInlineNode>();
                                        ApplyCellAlignment(cell, align).Text(t =>
                                        {
                                            t.DefaultTextStyle(s => s.FontSize(Math.Max(7.5f, opts.FontSize - 1f)).FontColor(opts.TextColor));
                                            RenderInlineNodes(t, cellNodes, opts, bold: false, italic: false, strike: false, colorOverride: null);
                                        });
                                    }
                                }
                            }
                        });
                    }
                    break;
            }
        }
    }

    private static IContainer ApplyCellAlignment(IContainer cell, MarkdownTableAlignment alignment) =>
        alignment switch
        {
            MarkdownTableAlignment.Center => cell.AlignCenter(),
            MarkdownTableAlignment.Right => cell.AlignRight(),
            _ => cell.AlignLeft()
        };

    private static void RenderInlineNodes(
        TextDescriptor text,
        IReadOnlyList<MarkdownInlineNode>? nodes,
        MarkdownPdfOptions opts,
        bool bold,
        bool italic,
        bool strike,
        string? colorOverride)
    {
        if (nodes == null) return;
        foreach (var node in nodes)
        {
            switch (node.Kind)
            {
                case MarkdownInlineKind.Text:
                    ApplySpanStyle(text.Span(node.Text ?? string.Empty), opts, bold, italic, strike, isCode: false, colorOverride);
                    break;

                case MarkdownInlineKind.Bold:
                    RenderInlineNodes(text, node.Children, opts, bold: true, italic, strike, colorOverride);
                    break;

                case MarkdownInlineKind.Italic:
                    RenderInlineNodes(text, node.Children, opts, bold, italic: true, strike, colorOverride);
                    break;

                case MarkdownInlineKind.BoldItalic:
                    RenderInlineNodes(text, node.Children, opts, bold: true, italic: true, strike, colorOverride);
                    break;

                case MarkdownInlineKind.Strikethrough:
                    RenderInlineNodes(text, node.Children, opts, bold, italic, strike: true, colorOverride ?? opts.MutedColor);
                    break;

                case MarkdownInlineKind.Code:
                    ApplySpanStyle(text.Span(node.Text ?? string.Empty), opts, bold: false, italic: false, strike, isCode: true, opts.AccentColor);
                    break;

                case MarkdownInlineKind.Link:
                    if (MarkdownTextHelper.IsSafeUrl(node.Href))
                    {
                        var span = text.Hyperlink(node.Text ?? string.Empty, node.Href!);
                        ApplySpanStyle(span, opts, bold, italic, strike, isCode: false, opts.AccentColor);
                        span.Underline();
                    }
                    else
                    {
                        ApplySpanStyle(text.Span(node.Text ?? string.Empty), opts, bold, italic, strike, isCode: false, colorOverride);
                    }
                    break;
            }
        }
    }

    private static void ApplySpanStyle(
        TextSpanDescriptor span,
        MarkdownPdfOptions opts,
        bool bold,
        bool italic,
        bool strike,
        bool isCode,
        string? colorOverride)
    {
        if (bold) span.Bold();
        if (italic) span.Italic();
        if (strike) span.Strikethrough();
        if (isCode)
        {
            span.FontFamily("Courier New")
                .FontSize(Math.Max(7.5f, opts.FontSize - 0.5f))
                .BackgroundColor(opts.CodeSurfaceColor);
        }
        if (!string.IsNullOrWhiteSpace(colorOverride))
        {
            span.FontColor(colorOverride);
        }
    }
}
