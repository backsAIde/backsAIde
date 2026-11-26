import { test } from 'node:test';
import assert from 'node:assert/strict';
import jsqrModule from 'jsqr';
import { qrMatrix, qrSvg } from '../src/qr.js';

const jsQR = jsqrModule as unknown as (d: Uint8ClampedArray, w: number, h: number) => { data: string } | null;

test('the QR code for an authenticator link decodes back to the same text', () => {
  const uri = 'otpauth://totp/backsAIde:Erstes%20Ger%C3%A4t?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=backsAIde&algorithm=SHA1&digits=6&period=30';
  const m = qrMatrix(uri);
  const scale = 6;
  const quiet = 4;
  const size = (m.length + quiet * 2) * scale;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let r = 0; r < m.length; r++) {
    for (let c = 0; c < m.length; c++) {
      if (!m[r]![c]) continue;
      for (let y = 0; y < scale; y++) {
        for (let x = 0; x < scale; x++) {
          const i = (((r + quiet) * scale + y) * size + (c + quiet) * scale + x) * 4;
          data[i] = data[i + 1] = data[i + 2] = 0;
        }
      }
    }
  }
  const out = jsQR(data, size, size);
  assert.equal(out?.data, uri);
});

test('the SVG is made from our own text only and has no script', () => {
  const svg = qrSvg('otpauth://totp/x?secret=ABC');
  assert.match(svg, /^<svg/);
  assert.ok(!svg.includes('<script'));
});
