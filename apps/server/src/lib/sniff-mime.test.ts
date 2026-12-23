import { describe, expect, it } from "bun:test";
import {
  isSafeInlineImageMime,
  isSafeInlineMime,
  sniffAssetMime,
} from "./sniff-mime.js";

const enc = (s: string) => new TextEncoder().encode(s);

describe("isSafeInlineImageMime", () => {
  it("allows only safe raster image types and rejects audio, SVG, and documents", () => {
    for (const mime of [
      "image/png",
      "image/jpeg",
      "image/webp",
      "image/gif",
      "image/avif",
      "image/bmp",
      "image/x-icon",
      "image/vnd.microsoft.icon",
    ]) {
      expect(isSafeInlineImageMime(mime)).toBe(true);
    }

    for (const mime of [
      "image/svg+xml",
      "audio/wav",
      "audio/mpeg",
      "application/pdf",
      "text/html",
      "application/octet-stream",
      "",
    ]) {
      expect(isSafeInlineImageMime(mime)).toBe(false);
    }
  });
});

describe("isSafeInlineMime", () => {
  it("allows safe raster images and audio types", () => {
    for (const mime of [
      "image/png",
      "image/jpeg",
      "image/webp",
      "image/gif",
      "image/avif",
      "image/bmp",
      "image/x-icon",
      "image/vnd.microsoft.icon",
      "audio/wav",
      "audio/mpeg",
      "audio/flac",
      "audio/ogg",
      "audio/mp4",
      "audio/aac",
    ]) {
      expect(isSafeInlineMime(mime)).toBe(true);
    }
  });

  it("rejects SVG, HTML, XML, JavaScript and unknown types", () => {
    for (const mime of [
      "image/svg+xml",
      "image/svg+xml; charset=utf-8",
      "text/html",
      "application/xhtml+xml",
      "application/xml",
      "text/xml",
      "text/javascript",
      "application/pdf",
      "application/octet-stream",
      "",
    ]) {
      expect(isSafeInlineMime(mime)).toBe(false);
    }
  });
});

describe("sniffAssetMime", () => {
  it("identifies raster images from magic bytes regardless of claimed type", () => {
    expect(
      sniffAssetMime(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]),
        "application/octet-stream",
        "art.bin"
      )
    ).toBe("image/png");

    expect(
      sniffAssetMime(
        new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
        "text/plain",
        "photo.txt"
      )
    ).toBe("image/jpeg");

    expect(
      sniffAssetMime(enc("GIF89a\x01\x00"), "application/octet-stream", "a")
    ).toBe("image/gif");

    expect(
      sniffAssetMime(
        enc("RIFF\x24\x00\x00\x00WEBPVP8 "),
        "application/octet-stream",
        "c.webp"
      )
    ).toBe("image/webp");

    // ISO BMFF ftyp box advertising avif
    const avif = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66,
      0x00, 0x00, 0x00, 0x00, 0x6d, 0x69, 0x66, 0x31, 0x61, 0x76, 0x69, 0x66,
    ]);
    expect(sniffAssetMime(avif, "application/octet-stream", "pic.avif")).toBe(
      "image/avif"
    );
  });

  it("identifies audio formats from magic bytes", () => {
    expect(
      sniffAssetMime(
        enc("RIFF\0\0\0\0WAVEfmt "),
        "application/octet-stream",
        "bounce.wav"
      )
    ).toBe("audio/wav");

    expect(
      sniffAssetMime(
        enc("fLaC\0\0\0\x22"),
        "application/octet-stream",
        "a.flac"
      )
    ).toBe("audio/flac");

    expect(
      sniffAssetMime(enc("OggS\0\x02"), "application/octet-stream", "a.ogg")
    ).toBe("audio/ogg");

    expect(
      sniffAssetMime(
        enc("FORM\0\0\0\0AIFF"),
        "application/octet-stream",
        "a.aif"
      )
    ).toBe("audio/aiff");

    expect(
      sniffAssetMime(
        enc("ID3\x04\x00\x00"),
        "application/octet-stream",
        "a.mp3"
      )
    ).toBe("audio/mpeg");

    const m4a = new Uint8Array([
      0x00, 0x00, 0x00, 0x14, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20,
      0x00, 0x00, 0x00, 0x00, 0x69, 0x73, 0x6f, 0x6d,
    ]);
    expect(sniffAssetMime(m4a, "application/octet-stream", "mix.m4a")).toBe(
      "audio/mp4"
    );
  });

  it("detects SVG, HTML and XML even when spoofed as a raster image", () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
    expect(sniffAssetMime(enc(svg), "image/png", "notes.svg")).toBe(
      "image/svg+xml"
    );

    const xmlSvg =
      '\uFEFF  <!-- note --><?xml version="1.0"?><svg><script>alert(1)</script></svg>';
    expect(sniffAssetMime(enc(xmlSvg), "image/jpeg", "diagram.jpg")).toBe(
      "image/svg+xml"
    );

    expect(
      sniffAssetMime(
        enc("<!DOCTYPE html><html><script>alert(1)</script></html>"),
        "image/png",
        "fake.png"
      )
    ).toBe("text/html");

    expect(
      sniffAssetMime(
        enc('<?xml version="1.0"?><project/>'),
        "image/webp",
        "fake.webp"
      )
    ).toBe("application/xml");
  });

  it("identifies common non-inline binary attachments and never trusts spoofed inline types", () => {
    expect(
      sniffAssetMime(enc("%PDF-1.7\n"), "application/octet-stream", "a.pdf")
    ).toBe("application/pdf");
    expect(
      sniffAssetMime(
        new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]),
        "application/octet-stream",
        "stems.zip"
      )
    ).toBe("application/zip");
    expect(
      sniffAssetMime(
        new Uint8Array([0x1f, 0x8b, 0x08, 0x00]),
        "application/octet-stream",
        "session.als"
      )
    ).toBe("application/gzip");

    // Unrecognized bytes claiming to be an inline raster image or audio file
    // are downgraded to application/octet-stream.
    expect(
      sniffAssetMime(enc("not really a png"), "image/png", "spoof.png")
    ).toBe("application/octet-stream");
    expect(sniffAssetMime(enc("not audio"), "audio/wav", "spoof.bin")).toBe(
      "application/octet-stream"
    );

    // Safe non-inline plain text preserves text/plain.
    expect(sniffAssetMime(enc("liner notes"), "text/plain", "notes.txt")).toBe(
      "text/plain"
    );
  });
});
