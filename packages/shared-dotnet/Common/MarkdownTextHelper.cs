using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;

namespace ClinicEz.Shared.Common;

public enum MarkdownInlineKind
{
    Text,
    Bold,
    Italic,
    BoldItalic,
    Strikethrough,
    Code,
    Link
}

public sealed record MarkdownInlineNode(
    MarkdownInlineKind Kind,
    string? Text = null,
    string? Href = null,
    IReadOnlyList<MarkdownInlineNode>? Children = null);

public sealed record MarkdownListItemNode(
    int Indent,
    bool? Checked,
    IReadOnlyList<MarkdownInlineNode> Children);

public enum MarkdownTableAlignment
{
    Left,
    Center,
    Right
}

public enum MarkdownBlockKind
{
    Heading,
    Paragraph,
    List,
    Blockquote,
    CodeBlock,
    HorizontalRule,
    Table
}

public sealed record MarkdownBlockNode(
    MarkdownBlockKind Kind,
    int HeadingLevel = 0,
    IReadOnlyList<MarkdownInlineNode>? InlineChildren = null,
    IReadOnlyList<IReadOnlyList<MarkdownInlineNode>>? ParagraphLines = null,
    bool Ordered = false,
    int ListStart = 1,
    IReadOnlyList<MarkdownListItemNode>? ListItems = null,
    IReadOnlyList<MarkdownBlockNode>? QuoteBlocks = null,
    string? CodeLanguage = null,
    string? CodeContent = null,
    IReadOnlyList<IReadOnlyList<MarkdownInlineNode>>? TableHeaders = null,
    IReadOnlyList<MarkdownTableAlignment>? TableAlignments = null,
    IReadOnlyList<IReadOnlyList<IReadOnlyList<MarkdownInlineNode>>>? TableRows = null);

/// <summary>
/// Clinical-safe Markdown parser, plain-text stripper, and safe HTML serializer shared across
/// ClinicEZ backend services (QuestPDF documents, Excel exports, PhilHealth YAKAP wire builders,
/// search snippets, interop payloads, and HTML diagnostic reports).
///
/// Mirrors <c>apps/clinic-app/utils/markdown.ts</c>:
/// - Never executes or emits raw HTML (only <c>http:</c>, <c>https:</c>, <c>mailto:</c> links)
/// - Normalizes legacy V1 <c>&lt;br&gt;</c> tags into newlines
/// - Preserves single line breaks inside paragraphs
/// - Protects medical shorthand (<c>WBC_count</c>, <c>2*3 cm</c>, <c>5mg * 2</c>) from accidental formatting
/// </summary>
public static partial class MarkdownTextHelper
{
    private static readonly Regex HeadingRegex = new(@"^ {0,3}(#{1,4})\s+(.+?)\s*#*$", RegexOptions.Compiled);
    private static readonly Regex HorizontalRuleRegex = new(@"^ {0,3}(?:---+|\*\*\*+|___+)\s*$", RegexOptions.Compiled);
    private static readonly Regex FenceRegex = new(@"^ {0,3}(```|~~~)\s*([a-zA-Z0-9_-]*)\s*$", RegexOptions.Compiled);
    private static readonly Regex BlockquoteRegex = new(@"^ {0,3}>\s?(.*)$", RegexOptions.Compiled);
    private static readonly Regex UnorderedListRegex = new(@"^(\s*)([-*+])\s+(.*)$", RegexOptions.Compiled);
    private static readonly Regex OrderedListRegex = new(@"^(\s*)(\d+)[.)]\s+(.*)$", RegexOptions.Compiled);
    private static readonly Regex TaskPrefixRegex = new(@"^\[( |x|X)\]\s+(.*)$", RegexOptions.Compiled);
    private static readonly Regex TableSeparatorRegex = new(@"^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$", RegexOptions.Compiled);
    private static readonly Regex BrTagRegex = new(@"<br\s*/?>", RegexOptions.Compiled | RegexOptions.IgnoreCase);
    private static readonly Regex UrlSchemeRegex = new(@"^([a-zA-Z][a-zA-Z0-9+.-]*):", RegexOptions.Compiled);
    private static readonly Regex MultiWhitespaceRegex = new(@"\s+", RegexOptions.Compiled);

    private static readonly HashSet<string> SafeProtocols = new(StringComparer.OrdinalIgnoreCase)
    {
        "http:",
        "https:",
        "mailto:"
    };

    private const string EscapableChars = @"\`*_{}[]()#+-.!~|";

    public static bool IsSafeUrl(string? rawUrl)
    {
        if (string.IsNullOrWhiteSpace(rawUrl)) return false;
        var trimmed = rawUrl.Trim();
        foreach (var ch in trimmed)
        {
            if (ch < 0x20 || ch == 0x7F) return false;
        }
        var match = UrlSchemeRegex.Match(trimmed);
        return match.Success && SafeProtocols.Contains($"{match.Groups[1].Value}:");
    }

    private static string NormalizeSource(string input)
    {
        var normalized = input.Replace("\r\n", "\n").Replace('\r', '\n');
        return BrTagRegex.Replace(normalized, "\n");
    }

    private static bool IsWordChar(string text, int index)
    {
        if (index < 0 || index >= text.Length) return false;
        var ch = text[index];
        return char.IsLetterOrDigit(ch);
    }

    private static int FindClosingDelimiter(
        string text,
        int fromIndex,
        string delimiter,
        bool requireWordBoundaryAfter)
    {
        var cursor = fromIndex;
        while (cursor < text.Length)
        {
            var idx = text.IndexOf(delimiter, cursor, StringComparison.Ordinal);
            if (idx < 0) return -1;

            var backslashes = 0;
            for (var k = idx - 1; k >= 0 && text[k] == '\\'; k--)
            {
                backslashes++;
            }
            if (backslashes % 2 == 1)
            {
                cursor = idx + delimiter.Length;
                continue;
            }

            if (idx > 0 && !char.IsWhiteSpace(text[idx - 1]))
            {
                if (!requireWordBoundaryAfter || !IsWordChar(text, idx + delimiter.Length))
                {
                    return idx;
                }
            }

            cursor = idx + delimiter.Length;
        }
        return -1;
    }

    private static void PushText(List<MarkdownInlineNode> nodes, string chunk)
    {
        if (string.IsNullOrEmpty(chunk)) return;
        if (nodes.Count > 0 && nodes[^1].Kind == MarkdownInlineKind.Text)
        {
            nodes[^1] = nodes[^1] with { Text = (nodes[^1].Text ?? string.Empty) + chunk };
        }
        else
        {
            nodes.Add(new MarkdownInlineNode(MarkdownInlineKind.Text, Text: chunk));
        }
    }

    public static IReadOnlyList<MarkdownInlineNode> ParseInline(string? input, int depth = 0)
    {
        if (string.IsNullOrEmpty(input)) return Array.Empty<MarkdownInlineNode>();
        if (depth > 4) return new[] { new MarkdownInlineNode(MarkdownInlineKind.Text, Text: input) };

        var nodes = new List<MarkdownInlineNode>();
        var i = 0;
        var len = input.Length;

        while (i < len)
        {
            var ch = input[i];

            // Backslash escape
            if (ch == '\\' && i + 1 < len && EscapableChars.Contains(input[i + 1]))
            {
                PushText(nodes, input[i + 1].ToString());
                i += 2;
                continue;
            }

            // Inline code: `code`
            if (ch == '`')
            {
                var end = input.IndexOf('`', i + 1);
                if (end > i + 1)
                {
                    nodes.Add(new MarkdownInlineNode(MarkdownInlineKind.Code, Text: input.Substring(i + 1, end - i - 1)));
                    i = end + 1;
                    continue;
                }
            }

            // Link: [label](href) with balanced parentheses inside href
            if (ch == '[')
            {
                var closeBracket = input.IndexOf(']', i + 1);
                if (closeBracket > i + 1 && closeBracket + 1 < len && input[closeBracket + 1] == '(')
                {
                    var parenDepth = 1;
                    var closeParen = -1;
                    for (var p = closeBracket + 2; p < len; p++)
                    {
                        if (input[p] == '\\' && p + 1 < len)
                        {
                            p++;
                            continue;
                        }
                        if (input[p] == '(') parenDepth++;
                        else if (input[p] == ')')
                        {
                            parenDepth--;
                            if (parenDepth == 0)
                            {
                                closeParen = p;
                                break;
                            }
                        }
                    }

                    if (closeParen > closeBracket + 2)
                    {
                        var label = input.Substring(i + 1, closeBracket - i - 1);
                        var href = input.Substring(closeBracket + 2, closeParen - closeBracket - 2).Trim();
                        if (IsSafeUrl(href))
                        {
                            nodes.Add(new MarkdownInlineNode(MarkdownInlineKind.Link, Text: label, Href: href));
                        }
                        else
                        {
                            PushText(nodes, label);
                        }
                        i = closeParen + 1;
                        continue;
                    }
                }
            }

            // Bold + Italic: ***text*** or ___text___
            if (i + 3 < len && !char.IsWhiteSpace(input[i + 3]))
            {
                var isTripleStar = input.AsSpan(i, 3).SequenceEqual("***");
                var isTripleUnder = !isTripleStar && input.AsSpan(i, 3).SequenceEqual("___") && !IsWordChar(input, i - 1);
                if (isTripleStar || isTripleUnder)
                {
                    var delim = isTripleStar ? "***" : "___";
                    var end = FindClosingDelimiter(input, i + 3, delim, isTripleUnder);
                    if (end > i + 3)
                    {
                        nodes.Add(new MarkdownInlineNode(
                            MarkdownInlineKind.BoldItalic,
                            Children: ParseInline(input.Substring(i + 3, end - i - 3), depth + 1)));
                        i = end + 3;
                        continue;
                    }
                }
            }

            // Bold: **text** or __text__
            if (i + 2 < len && !char.IsWhiteSpace(input[i + 2]))
            {
                var isDoubleStar = input.AsSpan(i, 2).SequenceEqual("**");
                var isDoubleUnder = !isDoubleStar && input.AsSpan(i, 2).SequenceEqual("__") && !IsWordChar(input, i - 1);
                if (isDoubleStar || isDoubleUnder)
                {
                    var delim = isDoubleStar ? "**" : "__";
                    var end = FindClosingDelimiter(input, i + 2, delim, isDoubleUnder);
                    if (end > i + 2)
                    {
                        nodes.Add(new MarkdownInlineNode(
                            MarkdownInlineKind.Bold,
                            Children: ParseInline(input.Substring(i + 2, end - i - 2), depth + 1)));
                        i = end + 2;
                        continue;
                    }
                }
            }

            // Strikethrough: ~~text~~
            if (i + 2 < len && input.AsSpan(i, 2).SequenceEqual("~~") && !char.IsWhiteSpace(input[i + 2]))
            {
                var end = FindClosingDelimiter(input, i + 2, "~~", false);
                if (end > i + 2)
                {
                    nodes.Add(new MarkdownInlineNode(
                        MarkdownInlineKind.Strikethrough,
                        Children: ParseInline(input.Substring(i + 2, end - i - 2), depth + 1)));
                    i = end + 2;
                    continue;
                }
            }

            // Italic: *text* or _text_
            if ((ch == '*' || ch == '_') && i + 1 < len && !char.IsWhiteSpace(input[i + 1]))
            {
                var isUnderscore = ch == '_';
                var next = input[i + 1];
                var blockedByBoundary = isUnderscore
                    ? IsWordChar(input, i - 1)
                    : (i > 0 && char.IsDigit(input[i - 1]) && char.IsDigit(next));

                if (!blockedByBoundary && next != ch)
                {
                    var end = FindClosingDelimiter(input, i + 1, ch.ToString(), isUnderscore);
                    if (end > i + 1)
                    {
                        nodes.Add(new MarkdownInlineNode(
                            MarkdownInlineKind.Italic,
                            Children: ParseInline(input.Substring(i + 1, end - i - 1), depth + 1)));
                        i = end + 1;
                        continue;
                    }
                }
            }

            PushText(nodes, ch.ToString());
            i++;
        }

        return nodes;
    }

    private static List<string> SplitTableRow(string line)
    {
        var trimmed = line.Trim();
        if (trimmed.StartsWith('|')) trimmed = trimmed[1..];
        if (trimmed.EndsWith('|')) trimmed = trimmed[..^1];

        var cells = new List<string>();
        var current = new StringBuilder();
        for (var i = 0; i < trimmed.Length; i++)
        {
            if (trimmed[i] == '\\' && i + 1 < trimmed.Length && trimmed[i + 1] == '|')
            {
                current.Append('|');
                i++;
                continue;
            }
            if (trimmed[i] == '|')
            {
                cells.Add(current.ToString().Trim());
                current.Clear();
                continue;
            }
            current.Append(trimmed[i]);
        }
        cells.Add(current.ToString().Trim());
        return cells;
    }

    private static IReadOnlyList<MarkdownTableAlignment> ParseTableAlignments(string separatorLine)
    {
        return SplitTableRow(separatorLine)
            .Select(cell =>
            {
                var startsColon = cell.StartsWith(':');
                var endsColon = cell.EndsWith(':');
                if (startsColon && endsColon) return MarkdownTableAlignment.Center;
                if (endsColon) return MarkdownTableAlignment.Right;
                return MarkdownTableAlignment.Left;
            })
            .ToList();
    }

    private static bool IsTableStart(string[] lines, int index)
    {
        if (index + 1 >= lines.Length) return false;
        var headerLine = lines[index];
        var sepLine = lines[index + 1];
        if (!headerLine.Contains('|') || !sepLine.Contains('-')) return false;
        if (!TableSeparatorRegex.IsMatch(sepLine)) return false;
        var headerCells = SplitTableRow(headerLine);
        var sepCells = SplitTableRow(sepLine);
        return headerCells.Count >= 2 && sepCells.Count == headerCells.Count;
    }

    private static bool IsBlockStarter(string[] lines, int index)
    {
        var line = lines[index];
        if (string.IsNullOrWhiteSpace(line)) return true;
        if (HeadingRegex.IsMatch(line)) return true;
        if (HorizontalRuleRegex.IsMatch(line)) return true;
        if (FenceRegex.IsMatch(line)) return true;
        if (BlockquoteRegex.IsMatch(line)) return true;
        if (UnorderedListRegex.IsMatch(line)) return true;
        if (OrderedListRegex.IsMatch(line)) return true;
        if (IsTableStart(lines, index)) return true;
        return false;
    }

    public static IReadOnlyList<MarkdownBlockNode> ParseBlocks(string? rawInput)
    {
        if (string.IsNullOrWhiteSpace(rawInput)) return Array.Empty<MarkdownBlockNode>();
        var normalized = NormalizeSource(rawInput);
        if (string.IsNullOrWhiteSpace(normalized)) return Array.Empty<MarkdownBlockNode>();

        var lines = normalized.Split('\n');
        var blocks = new List<MarkdownBlockNode>();
        var i = 0;

        while (i < lines.Length)
        {
            var line = lines[i];
            if (string.IsNullOrWhiteSpace(line))
            {
                i++;
                continue;
            }

            // Fenced code block
            var fenceMatch = FenceRegex.Match(line);
            if (fenceMatch.Success)
            {
                var fenceToken = fenceMatch.Groups[1].Value;
                var language = string.IsNullOrWhiteSpace(fenceMatch.Groups[2].Value) ? null : fenceMatch.Groups[2].Value;
                var codeLines = new List<string>();
                i++;
                while (i < lines.Length && !lines[i].Trim().StartsWith(fenceToken, StringComparison.Ordinal))
                {
                    codeLines.Add(lines[i]);
                    i++;
                }
                if (i < lines.Length) i++;
                blocks.Add(new MarkdownBlockNode(
                    MarkdownBlockKind.CodeBlock,
                    CodeLanguage: language,
                    CodeContent: string.Join('\n', codeLines)));
                continue;
            }

            // Heading
            var headingMatch = HeadingRegex.Match(line);
            if (headingMatch.Success)
            {
                var level = Math.Clamp(headingMatch.Groups[1].Value.Length, 1, 4);
                blocks.Add(new MarkdownBlockNode(
                    MarkdownBlockKind.Heading,
                    HeadingLevel: level,
                    InlineChildren: ParseInline(headingMatch.Groups[2].Value.Trim())));
                i++;
                continue;
            }

            // Horizontal rule
            if (HorizontalRuleRegex.IsMatch(line))
            {
                blocks.Add(new MarkdownBlockNode(MarkdownBlockKind.HorizontalRule));
                i++;
                continue;
            }

            // GFM Table
            if (IsTableStart(lines, i))
            {
                var headerCells = SplitTableRow(lines[i]);
                var alignments = ParseTableAlignments(lines[i + 1]);
                i += 2;
                var rows = new List<IReadOnlyList<IReadOnlyList<MarkdownInlineNode>>>();
                while (i < lines.Length && !string.IsNullOrWhiteSpace(lines[i]) && lines[i].Contains('|'))
                {
                    var rawCells = SplitTableRow(lines[i]);
                    var row = new List<IReadOnlyList<MarkdownInlineNode>>(headerCells.Count);
                    for (var c = 0; c < headerCells.Count; c++)
                    {
                        row.Add(ParseInline(c < rawCells.Count ? rawCells[c] : string.Empty));
                    }
                    rows.Add(row);
                    i++;
                }
                blocks.Add(new MarkdownBlockNode(
                    MarkdownBlockKind.Table,
                    TableHeaders: headerCells.Select(c => ParseInline(c)).ToList(),
                    TableAlignments: alignments,
                    TableRows: rows));
                continue;
            }

            // Blockquote
            if (BlockquoteRegex.IsMatch(line))
            {
                var quoteLines = new List<string>();
                while (i < lines.Length)
                {
                    var qm = BlockquoteRegex.Match(lines[i]);
                    if (!qm.Success) break;
                    quoteLines.Add(qm.Groups[1].Value);
                    i++;
                }
                var innerBlocks = ParseBlocks(string.Join('\n', quoteLines));
                blocks.Add(new MarkdownBlockNode(
                    MarkdownBlockKind.Blockquote,
                    QuoteBlocks: innerBlocks));
                continue;
            }

            // Lists
            var ulStart = UnorderedListRegex.Match(line);
            var olStart = !ulStart.Success ? OrderedListRegex.Match(line) : Match.Empty;
            if (ulStart.Success || olStart.Success)
            {
                var ordered = olStart.Success;
                var startNum = ordered && int.TryParse(olStart.Groups[2].Value, out var parsedStart)
                    ? Math.Max(1, parsedStart)
                    : 1;
                var items = new List<MarkdownListItemNode>();

                while (i < lines.Length)
                {
                    var currentLine = lines[i];
                    if (string.IsNullOrWhiteSpace(currentLine)) break;
                    var match = ordered ? OrderedListRegex.Match(currentLine) : UnorderedListRegex.Match(currentLine);
                    if (!match.Success) break;

                    var leadingSpaces = match.Groups[1].Value.Replace("\t", "  ").Length;
                    var indent = Math.Min(3, leadingSpaces / 2);
                    var itemText = match.Groups[3].Value.Trim();
                    bool? checkedState = null;

                    if (!ordered)
                    {
                        var taskMatch = TaskPrefixRegex.Match(itemText);
                        if (taskMatch.Success)
                        {
                            checkedState = string.Equals(taskMatch.Groups[1].Value, "x", StringComparison.OrdinalIgnoreCase);
                            itemText = taskMatch.Groups[2].Value;
                        }
                    }

                    items.Add(new MarkdownListItemNode(indent, checkedState, ParseInline(itemText)));
                    i++;
                }

                blocks.Add(new MarkdownBlockNode(
                    MarkdownBlockKind.List,
                    Ordered: ordered,
                    ListStart: startNum,
                    ListItems: items));
                continue;
            }

            // Paragraph
            var paraLines = new List<IReadOnlyList<MarkdownInlineNode>>();
            while (i < lines.Length && !string.IsNullOrWhiteSpace(lines[i]) && (paraLines.Count == 0 || !IsBlockStarter(lines, i)))
            {
                paraLines.Add(ParseInline(lines[i]));
                i++;
            }
            blocks.Add(new MarkdownBlockNode(
                MarkdownBlockKind.Paragraph,
                ParagraphLines: paraLines));
        }

        return blocks;
    }

    private static void AppendInlinePlainText(StringBuilder sb, IReadOnlyList<MarkdownInlineNode>? nodes)
    {
        if (nodes == null) return;
        foreach (var node in nodes)
        {
            switch (node.Kind)
            {
                case MarkdownInlineKind.Text:
                case MarkdownInlineKind.Code:
                case MarkdownInlineKind.Link:
                    sb.Append(node.Text);
                    break;
                case MarkdownInlineKind.Bold:
                case MarkdownInlineKind.Italic:
                case MarkdownInlineKind.BoldItalic:
                case MarkdownInlineKind.Strikethrough:
                    AppendInlinePlainText(sb, node.Children);
                    break;
            }
        }
    }

    private static string InlineToPlainText(IReadOnlyList<MarkdownInlineNode>? nodes)
    {
        var sb = new StringBuilder();
        AppendInlinePlainText(sb, nodes);
        return sb.ToString();
    }

    private static string BlocksToPlainText(IReadOnlyList<MarkdownBlockNode> blocks)
    {
        var parts = new List<string>(blocks.Count);
        foreach (var block in blocks)
        {
            switch (block.Kind)
            {
                case MarkdownBlockKind.Heading:
                    parts.Add(InlineToPlainText(block.InlineChildren));
                    break;
                case MarkdownBlockKind.Paragraph:
                    if (block.ParagraphLines != null)
                    {
                        parts.Add(string.Join('\n', block.ParagraphLines.Select(InlineToPlainText)));
                    }
                    break;
                case MarkdownBlockKind.List:
                    if (block.ListItems != null)
                    {
                        var lines = new List<string>(block.ListItems.Count);
                        var counter = block.ListStart;
                        foreach (var item in block.ListItems)
                        {
                            var indentPrefix = item.Indent > 0 ? new string(' ', item.Indent * 2) : string.Empty;
                            var marker = block.Ordered
                                ? $"{counter++}. "
                                : item.Checked.HasValue
                                    ? (item.Checked.Value ? "[x] " : "[ ] ")
                                    : "• ";
                            lines.Add($"{indentPrefix}{marker}{InlineToPlainText(item.Children)}");
                        }
                        parts.Add(string.Join('\n', lines));
                    }
                    break;
                case MarkdownBlockKind.Blockquote:
                    if (block.QuoteBlocks != null)
                    {
                        var inner = BlocksToPlainText(block.QuoteBlocks);
                        if (!string.IsNullOrWhiteSpace(inner)) parts.Add(inner);
                    }
                    break;
                case MarkdownBlockKind.CodeBlock:
                    if (!string.IsNullOrEmpty(block.CodeContent)) parts.Add(block.CodeContent);
                    break;
                case MarkdownBlockKind.HorizontalRule:
                    parts.Add("---");
                    break;
                case MarkdownBlockKind.Table:
                    if (block.TableHeaders != null)
                    {
                        var tableLines = new List<string>
                        {
                            string.Join(" | ", block.TableHeaders.Select(InlineToPlainText))
                        };
                        if (block.TableRows != null)
                        {
                            foreach (var row in block.TableRows)
                            {
                                tableLines.Add(string.Join(" | ", row.Select(InlineToPlainText)));
                            }
                        }
                        parts.Add(string.Join('\n', tableLines));
                    }
                    break;
            }
        }
        return string.Join("\n\n", parts.Where(p => !string.IsNullOrWhiteSpace(p))).Trim();
    }

    /// <summary>
    /// Converts Markdown text into clean, readable multi-line plain text suitable for
    /// Excel cells, PhilHealth YAKAP JSON fields, CSV exports, and structured plain-text fields.
    /// Returns an empty string when input is null or whitespace.
    /// </summary>
    public static string ToPlainText(string? rawInput)
    {
        if (string.IsNullOrWhiteSpace(rawInput)) return string.Empty;
        var blocks = ParseBlocks(rawInput);
        if (blocks.Count == 0) return string.Empty;
        return BlocksToPlainText(blocks);
    }

    /// <summary>
    /// Nullable-preserving variant of <see cref="ToPlainText"/> for optional DTO / wire fields.
    /// </summary>
    public static string? ToPlainTextOrNull(string? rawInput)
    {
        if (string.IsNullOrWhiteSpace(rawInput)) return null;
        var plain = ToPlainText(rawInput);
        return string.IsNullOrWhiteSpace(plain) ? null : plain;
    }

    /// <summary>
    /// Converts Markdown text into clean single-line plain text (collapsing line breaks and
    /// extra whitespace) suitable for search snippets, notifications, and compact table metadata.
    /// </summary>
    public static string ToSingleLinePlainText(string? rawInput)
    {
        var plain = ToPlainText(rawInput);
        if (string.IsNullOrEmpty(plain)) return string.Empty;
        // Replace standalone divider markers with a subtle separator before collapsing newlines
        var withoutHr = plain.Replace("\n---\n", " · ").Replace("---", string.Empty);
        return MultiWhitespaceRegex.Replace(withoutHr, " ").Trim();
    }

    /// <summary>
    /// Nullable-preserving variant of <see cref="ToSingleLinePlainText"/>.
    /// </summary>
    public static string? ToSingleLinePlainTextOrNull(string? rawInput)
    {
        if (string.IsNullOrWhiteSpace(rawInput)) return null;
        var plain = ToSingleLinePlainText(rawInput);
        return string.IsNullOrWhiteSpace(plain) ? null : plain;
    }

    private static void AppendInlineHtml(StringBuilder sb, IReadOnlyList<MarkdownInlineNode>? nodes)
    {
        if (nodes == null) return;
        foreach (var node in nodes)
        {
            switch (node.Kind)
            {
                case MarkdownInlineKind.Text:
                    sb.Append(WebUtility.HtmlEncode(node.Text ?? string.Empty));
                    break;
                case MarkdownInlineKind.Bold:
                    sb.Append("<strong>");
                    AppendInlineHtml(sb, node.Children);
                    sb.Append("</strong>");
                    break;
                case MarkdownInlineKind.Italic:
                    sb.Append("<em>");
                    AppendInlineHtml(sb, node.Children);
                    sb.Append("</em>");
                    break;
                case MarkdownInlineKind.BoldItalic:
                    sb.Append("<strong><em>");
                    AppendInlineHtml(sb, node.Children);
                    sb.Append("</em></strong>");
                    break;
                case MarkdownInlineKind.Strikethrough:
                    sb.Append("<del style=\"color:#64748b;\">");
                    AppendInlineHtml(sb, node.Children);
                    sb.Append("</del>");
                    break;
                case MarkdownInlineKind.Code:
                    sb.Append("<code style=\"font-family:monospace;background:#f1f5f9;padding:1px 4px;border-radius:3px;\">");
                    sb.Append(WebUtility.HtmlEncode(node.Text ?? string.Empty));
                    sb.Append("</code>");
                    break;
                case MarkdownInlineKind.Link:
                    if (IsSafeUrl(node.Href))
                    {
                        sb.Append("<a href=\"");
                        sb.Append(WebUtility.HtmlEncode(node.Href!));
                        sb.Append("\" target=\"_blank\" rel=\"noopener noreferrer\" style=\"color:#0d6963;text-decoration:underline;\">");
                        sb.Append(WebUtility.HtmlEncode(node.Text ?? string.Empty));
                        sb.Append("</a>");
                    }
                    else
                    {
                        sb.Append(WebUtility.HtmlEncode(node.Text ?? string.Empty));
                    }
                    break;
            }
        }
    }

    private static void AppendBlocksHtml(StringBuilder sb, IReadOnlyList<MarkdownBlockNode> blocks)
    {
        foreach (var block in blocks)
        {
            switch (block.Kind)
            {
                case MarkdownBlockKind.Heading:
                {
                    var tag = block.HeadingLevel <= 2 ? "h4" : "h5";
                    var size = block.HeadingLevel switch
                    {
                        1 => "14px",
                        2 => "13px",
                        _ => "12px"
                    };
                    sb.Append($"<{tag} style=\"margin:6px 0 3px 0;font-size:{size};font-weight:700;color:#0f172a;\">");
                    AppendInlineHtml(sb, block.InlineChildren);
                    sb.Append($"</{tag}>");
                    break;
                }
                case MarkdownBlockKind.Paragraph:
                    if (block.ParagraphLines != null)
                    {
                        sb.Append("<p style=\"margin:0 0 5px 0;line-height:1.45;\">");
                        for (var idx = 0; idx < block.ParagraphLines.Count; idx++)
                        {
                            if (idx > 0) sb.Append("<br/>");
                            AppendInlineHtml(sb, block.ParagraphLines[idx]);
                        }
                        sb.Append("</p>");
                    }
                    break;
                case MarkdownBlockKind.List:
                    if (block.ListItems != null)
                    {
                        var tag = block.Ordered ? "ol" : "ul";
                        var startAttr = block.Ordered && block.ListStart > 1 ? $" start=\"{block.ListStart}\"" : string.Empty;
                        sb.Append($"<{tag}{startAttr} style=\"margin:3px 0 6px 18px;padding:0;line-height:1.45;\">");
                        foreach (var item in block.ListItems)
                        {
                            var liStyle = item.Checked.HasValue
                                ? "list-style-type:none;margin-left:-14px;"
                                : string.Empty;
                            sb.Append(string.IsNullOrEmpty(liStyle) ? "<li>" : $"<li style=\"{liStyle}\">");
                            if (item.Checked.HasValue)
                            {
                                sb.Append(item.Checked.Value ? "&#9745; " : "&#9744; ");
                            }
                            AppendInlineHtml(sb, item.Children);
                            sb.Append("</li>");
                        }
                        sb.Append($"</{tag}>");
                    }
                    break;
                case MarkdownBlockKind.Blockquote:
                    if (block.QuoteBlocks != null)
                    {
                        sb.Append("<blockquote style=\"margin:4px 0 6px 0;padding:4px 10px;border-left:3px solid #99d5cf;background:#f8fafc;color:#475569;font-style:italic;\">");
                        AppendBlocksHtml(sb, block.QuoteBlocks);
                        sb.Append("</blockquote>");
                    }
                    break;
                case MarkdownBlockKind.CodeBlock:
                    sb.Append("<pre style=\"margin:4px 0 6px 0;padding:6px 8px;background:#f1f5f9;border:1px solid #e2e8f0;border-radius:4px;font-family:monospace;font-size:11px;white-space:pre-wrap;\">");
                    sb.Append(WebUtility.HtmlEncode(block.CodeContent ?? string.Empty));
                    sb.Append("</pre>");
                    break;
                case MarkdownBlockKind.HorizontalRule:
                    sb.Append("<hr style=\"border:none;border-top:1px solid #e2e8f0;margin:6px 0;\"/>");
                    break;
                case MarkdownBlockKind.Table:
                    if (block.TableHeaders != null)
                    {
                        sb.Append("<table style=\"border-collapse:collapse;width:100%;margin:4px 0 6px 0;font-size:11px;\"><thead><tr>");
                        for (var c = 0; c < block.TableHeaders.Count; c++)
                        {
                            var align = block.TableAlignments != null && c < block.TableAlignments.Count
                                ? block.TableAlignments[c].ToString().ToLowerInvariant()
                                : "left";
                            sb.Append($"<th style=\"border:1px solid #e2e8f0;background:#f8fafc;padding:4px 6px;text-align:{align};font-weight:600;\">");
                            AppendInlineHtml(sb, block.TableHeaders[c]);
                            sb.Append("</th>");
                        }
                        sb.Append("</tr></thead><tbody>");
                        if (block.TableRows != null)
                        {
                            foreach (var row in block.TableRows)
                            {
                                sb.Append("<tr>");
                                for (var c = 0; c < row.Count; c++)
                                {
                                    var align = block.TableAlignments != null && c < block.TableAlignments.Count
                                        ? block.TableAlignments[c].ToString().ToLowerInvariant()
                                        : "left";
                                    sb.Append($"<td style=\"border:1px solid #e2e8f0;padding:4px 6px;text-align:{align};\">");
                                    AppendInlineHtml(sb, row[c]);
                                    sb.Append("</td>");
                                }
                                sb.Append("</tr>");
                            }
                        }
                        sb.Append("</tbody></table>");
                    }
                    break;
            }
        }
    }

    /// <summary>
    /// Converts Markdown into XSS-safe HTML (every text node is HTML-encoded; unsafe links are neutralized).
    /// </summary>
    public static string ToSafeHtml(string? rawInput)
    {
        if (string.IsNullOrWhiteSpace(rawInput)) return string.Empty;
        var blocks = ParseBlocks(rawInput);
        if (blocks.Count == 0) return string.Empty;
        var sb = new StringBuilder();
        AppendBlocksHtml(sb, blocks);
        return sb.ToString();
    }
}
