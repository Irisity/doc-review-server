import { describe, expect, it } from 'vitest';
import { htmlFormat } from './html/plugin';
import { imageFilePath, imageType, isLocalImageSource } from './images';
import { markdownFormat } from './markdown/plugin';

const bytes = (...values: number[]) => new Uint8Array(values);
const text = (value: string) => new TextEncoder().encode(value);

describe('imageType', () => {
  it('knows a PNG, a JPEG and a GIF by their first bytes', () => {
    expect(imageType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe('image/png');
    expect(imageType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
    expect(imageType(text('GIF89a...'))).toBe('image/gif');
    expect(imageType(text('GIF87a...'))).toBe('image/gif');
  });

  it('knows a WebP by its RIFF header and its WEBP form type', () => {
    expect(imageType(text('RIFF\u0010\u0000\u0000\u0000WEBPVP8 '))).toBe('image/webp');
    expect(imageType(text('RIFF\u0010\u0000\u0000\u0000WAVEfmt '))).toBeNull();
  });

  it('knows an SVG whose first element is svg, after a declaration, comments and a doctype', () => {
    const svg =
      '﻿<?xml version="1.0"?>\n<!-- made by hand -->\n' +
      '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" [ <!ENTITY a "<b>"> ]>\n' +
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
    expect(imageType(text(svg))).toBe('image/svg+xml');
    expect(imageType(text('<svg/>'))).toBe('image/svg+xml');
    expect(
      imageType(
        text('<!DOCTYPE svg [<!ENTITY open "[">]><svg xmlns="http://www.w3.org/2000/svg"/>'),
      ),
    ).toBe('image/svg+xml');
    expect(
      imageType(
        text('<!DOCTYPE svg [<!ENTITY end \']>\'>]><svg xmlns="http://www.w3.org/2000/svg"/>'),
      ),
    ).toBe('image/svg+xml');
  });

  it('refuses markup whose first element is not svg', () => {
    expect(imageType(text('<html><svg></svg></html>'))).toBeNull();
    expect(imageType(text('<svgx></svgx>'))).toBeNull();
    expect(imageType(text('<!-- never closes <svg></svg>'))).toBeNull();
  });

  it('refuses a file that holds no image, whatever its name would say', () => {
    expect(imageType(text('-----BEGIN OPENSSH PRIVATE KEY-----'))).toBeNull();
    expect(imageType(bytes())).toBeNull();
  });
});

describe('isLocalImageSource', () => {
  it('counts relative paths, root paths and file addresses as local', () => {
    expect(isLocalImageSource('img/a.png')).toBe(true);
    expect(isLocalImageSource('/img/a.png')).toBe(true);
    expect(isLocalImageSource('file:///home/me/a.png')).toBe(true);
  });

  it('counts data images, remote addresses and fragments as not local', () => {
    expect(isLocalImageSource('data:image/png;base64,AAAA')).toBe(false);
    expect(isLocalImageSource('https://example.com/a.png')).toBe(false);
    expect(isLocalImageSource('//example.com/a.png')).toBe(false);
    expect(isLocalImageSource('#a')).toBe(false);
  });
});

describe('imageFilePath', () => {
  it("resolves a relative src against the document's folder", () => {
    expect(imageFilePath('img/a.png', 'docs/plan.md')).toBe('docs/img/a.png');
    expect(imageFilePath('../a.png', 'docs/plan.md')).toBe('a.png');
    expect(imageFilePath('./a%20b.png?v=2#x', 'plan.md')).toBe('a b.png');
  });

  it("starts a src that starts with / at the repository's root", () => {
    expect(imageFilePath('/img/a.png', 'docs/plan.md')).toBe('img/a.png');
  });

  it("refuses a src that climbs above the repository's root", () => {
    expect(imageFilePath('../../a.png', 'docs/plan.md')).toBeNull();
    expect(imageFilePath('../a.png', 'plan.md')).toBeNull();
  });

  it('refuses a file address and a src that names no file', () => {
    expect(imageFilePath('file:///etc/passwd', 'docs/plan.md')).toBeNull();
    expect(imageFilePath('https://example.com/a.png', 'docs/plan.md')).toBeNull();
    expect(imageFilePath('/', 'docs/plan.md')).toBeNull();
  });
});

describe('the local images of a revision', () => {
  const imageUrl = (src: string) => (src === 'a.png' ? '/images/sha-a' : undefined);

  it('lists the local images of a markdown document in source order, each once', () => {
    const source =
      '![b](b.png) ![a](a.png) ![b again](b.png)\n\n' +
      '![remote](https://example.com/r.png) ![inline](data:image/png;base64,AAAA)\n';
    expect(markdownFormat.render(source, { path: 'plan.md' }).images).toEqual(['b.png', 'a.png']);
  });

  it('lists the local images of an HTML document, and none that the sanitizer drops', () => {
    const source =
      '<p><img src="b.png" alt=""><img src="a.png" alt=""></p>' +
      '<p><img src="//example.com/r.png" alt=""></p><object><img src="o.png" alt=""></object>';
    expect(htmlFormat.render(source, { path: 'report.html' }).images).toEqual(['b.png', 'a.png']);
  });

  it('gives an image the address that imageUrl maps, and leaves the others as written', () => {
    for (const [format, source] of [
      [markdownFormat, '![a](a.png) ![b](b.png)\n'],
      [htmlFormat, '<p><img src="a.png" alt="a"><img src="b.png" alt="b"></p>'],
    ] as const) {
      const plain = format.render(source, { path: 'doc' });
      const mapped = format.render(source, { path: 'doc', imageUrl });
      expect(mapped.html).toContain('src="/images/sha-a"');
      expect(mapped.html).toContain('src="b.png"');
      expect(mapped.images).toEqual(['a.png', 'b.png']);
      expect(mapped.rendered.text).toBe(plain.rendered.text);
    }
  });

  it('keeps the fragment of a src that imageUrl maps, so an SVG view still applies', () => {
    const mapped = markdownFormat.render('![d](sprite.svg#detail)\n', {
      path: 'doc',
      imageUrl: (src) => (src === 'sprite.svg#detail' ? '/x' : undefined),
    });
    expect(mapped.html).toContain('src="/x#detail"');
  });
});
