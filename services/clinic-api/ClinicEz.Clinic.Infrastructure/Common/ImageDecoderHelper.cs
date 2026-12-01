using System;
using System.Collections.Concurrent;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Threading;
using System.Threading.Tasks;

namespace ClinicEz.Clinic.Infrastructure.Common;

/// <summary>
/// Safe decoding helper for base64 strings, Data URIs, and SSRF-validated public HTTPS image URLs
/// (e.g. clinic logos and signature specimens).
/// Handles corrupt strings, data URI prefixes, whitespace, padding errors, and unreachable URLs gracefully.
/// </summary>
public static class ImageDecoderHelper
{
    public const int MaxUrlLength = 2048;
    public const int MaxRemoteImageBytes = 2 * 1024 * 1024; // 2 MiB
    private const int MaxCacheEntries = 256;
    private static readonly TimeSpan PositiveCacheTtl = TimeSpan.FromMinutes(10);
    private static readonly TimeSpan NegativeCacheTtl = TimeSpan.FromSeconds(60);

    private sealed record CachedRemoteImage(byte[]? Bytes, DateTime ExpiresAtUtc);

    private static readonly ConcurrentDictionary<string, CachedRemoteImage> RemoteCache = new(StringComparer.Ordinal);

    private static readonly Lazy<HttpClient> SafeHttpClient = new(() =>
    {
        var handler = new SocketsHttpHandler
        {
            AllowAutoRedirect = false,
            PooledConnectionLifetime = TimeSpan.FromMinutes(2),
            ConnectCallback = async (context, ct) =>
            {
                var addresses = await Dns.GetHostAddressesAsync(context.DnsEndPoint.Host, ct).ConfigureAwait(false);
                IPAddress? safeIp = null;
                foreach (var ip in addresses)
                {
                    if (IsPrivateOrReserved(ip))
                    {
                        throw new InvalidOperationException("Blocked connection to private or reserved IP address.");
                    }
                    safeIp ??= ip;
                }

                if (safeIp == null)
                {
                    throw new InvalidOperationException("No DNS addresses resolved for remote logo host.");
                }

                var socket = new Socket(safeIp.AddressFamily, SocketType.Stream, ProtocolType.Tcp) { NoDelay = true };
                try
                {
                    await socket.ConnectAsync(new IPEndPoint(safeIp, context.DnsEndPoint.Port), ct).ConfigureAwait(false);
                    return new NetworkStream(socket, ownsSocket: true);
                }
                catch
                {
                    socket.Dispose();
                    throw;
                }
            }
        };

        return new HttpClient(handler)
        {
            Timeout = TimeSpan.FromSeconds(3)
        };
    });

    public static byte[]? TryDecode(string? input)
    {
        if (string.IsNullOrWhiteSpace(input))
            return null;

        try
        {
            var trimmed = input.Trim();
            if (trimmed.StartsWith("data:", StringComparison.OrdinalIgnoreCase))
            {
                var commaIndex = trimmed.IndexOf(',');
                if (commaIndex >= 0)
                {
                    trimmed = trimmed[(commaIndex + 1)..].Trim();
                }
            }

            // Clean up any inner whitespace/newlines
            trimmed = trimmed.Replace("\r", "").Replace("\n", "").Replace(" ", "");

            if (string.IsNullOrWhiteSpace(trimmed))
                return null;

            var bytes = Convert.FromBase64String(trimmed);
            return ValidateQuestPdfImage(bytes);
        }
        catch
        {
            return null;
        }
    }

    /// <summary>
    /// Decodes a base64 / data URI image, or safely fetches and validates a public <c>https://</c> image URL
    /// with SSRF protection (blocking loopback, private, link-local, and reserved IP ranges), 2 MiB size limit,
    /// and bounded in-memory caching.
    /// </summary>
    public static byte[]? TryDecodeOrFetch(string? input, Func<Uri, byte[]?>? remoteFetcher = null)
    {
        if (string.IsNullOrWhiteSpace(input))
            return null;

        var trimmed = input.Trim();
        if (trimmed.StartsWith("https://", StringComparison.OrdinalIgnoreCase)
            || trimmed.StartsWith("http://", StringComparison.OrdinalIgnoreCase))
        {
            if (!IsSafePublicHttpsLogoUri(trimmed, out var uri))
                return null;

            if (remoteFetcher != null)
            {
                try
                {
                    var fetched = remoteFetcher(uri);
                    return fetched != null && fetched.Length <= MaxRemoteImageBytes
                        ? ValidateQuestPdfImage(fetched)
                        : null;
                }
                catch
                {
                    return null;
                }
            }

            return FetchAndCacheSafeHttpsImage(uri);
        }

        return TryDecode(trimmed);
    }

    public static bool IsSafePublicHttpsLogoUri(string? value, out Uri uri)
    {
        uri = null!;
        if (string.IsNullOrWhiteSpace(value)) return false;

        var trimmed = value.Trim();
        if (trimmed.Length > MaxUrlLength) return false;
        if (!Uri.TryCreate(trimmed, UriKind.Absolute, out var parsed)) return false;
        if (parsed.Scheme != Uri.UriSchemeHttps) return false;
        if (!string.IsNullOrEmpty(parsed.UserInfo)) return false;
        if (IsBlockedHost(parsed.IdnHost)) return false;

        uri = parsed;
        return true;
    }

    public static bool IsBlockedHost(string host)
    {
        if (string.IsNullOrWhiteSpace(host)) return true;

        var h = host.Trim().TrimEnd('.').ToLowerInvariant();
        if (h == "localhost"
            || h.EndsWith(".localhost", StringComparison.Ordinal)
            || h.EndsWith(".local", StringComparison.Ordinal)
            || h.EndsWith(".internal", StringComparison.Ordinal))
        {
            return true;
        }

        if (!h.Contains('.') && !h.Contains(':'))
            return true;

        return IPAddress.TryParse(h.Trim('[', ']'), out var ip) && IsPrivateOrReserved(ip);
    }

    public static bool IsPrivateOrReserved(IPAddress ip)
    {
        if (ip.IsIPv4MappedToIPv6) ip = ip.MapToIPv4();
        if (IPAddress.IsLoopback(ip)) return true;

        if (ip.AddressFamily == AddressFamily.InterNetworkV6)
        {
            return ip.IsIPv6LinkLocal || ip.IsIPv6SiteLocal || ip.IsIPv6Multicast ||
                   ip.Equals(IPAddress.IPv6Any) || (ip.GetAddressBytes()[0] & 0xFE) == 0xFC;
        }

        var b = ip.GetAddressBytes();
        return b[0] == 0
               || b[0] == 10
               || (b[0] == 100 && b[1] >= 64 && b[1] <= 127)
               || b[0] == 127
               || (b[0] == 169 && b[1] == 254)
               || (b[0] == 172 && b[1] >= 16 && b[1] <= 31)
               || (b[0] == 192 && b[1] == 168)
               || b[0] >= 224;
    }

    private static byte[]? FetchAndCacheSafeHttpsImage(Uri uri)
    {
        var key = uri.AbsoluteUri;
        var now = DateTime.UtcNow;
        if (RemoteCache.TryGetValue(key, out var cached) && cached.ExpiresAtUtc > now)
        {
            return cached.Bytes;
        }

        byte[]? result = null;
        try
        {
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(3));
            using var req = new HttpRequestMessage(HttpMethod.Get, uri);
            using var resp = SafeHttpClient.Value.Send(req, HttpCompletionOption.ResponseHeadersRead, cts.Token);
            if (resp.IsSuccessStatusCode)
            {
                if (!resp.Content.Headers.ContentLength.HasValue || resp.Content.Headers.ContentLength.Value <= MaxRemoteImageBytes)
                {
                    using var stream = resp.Content.ReadAsStream(cts.Token);
                    using var ms = new MemoryStream();
                    var buffer = new byte[16384];
                    var total = 0;
                    int read;
                    while ((read = stream.Read(buffer, 0, buffer.Length)) > 0)
                    {
                        total += read;
                        if (total > MaxRemoteImageBytes)
                        {
                            total = -1;
                            break;
                        }
                        ms.Write(buffer, 0, read);
                    }

                    if (total > 0)
                    {
                        result = ValidateQuestPdfImage(ms.ToArray());
                    }
                }
            }
        }
        catch
        {
            result = null;
        }

        if (RemoteCache.Count >= MaxCacheEntries)
        {
            RemoteCache.Clear();
        }

        RemoteCache[key] = new CachedRemoteImage(
            result,
            now.Add(result != null ? PositiveCacheTtl : NegativeCacheTtl));

        return result;
    }

    private static byte[]? ValidateQuestPdfImage(byte[]? bytes)
    {
        if (bytes == null || bytes.Length == 0)
            return null;

        try
        {
            QuestPDF.Infrastructure.Image.FromBinaryData(bytes);
            return bytes;
        }
        catch
        {
            return null;
        }
    }
}
