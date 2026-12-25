import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeCoefficients } from "../../src/jpeg/decoder.ts";
import { parseJpeg } from "../../src/jpeg/parse.ts";
import { bytesOf, errorCodeOf } from "../core/helpers.ts";

test("a scan truncated before EOI is rejected instead of fabricating coefficients", () => {
  const original = bytesOf("base/pattern-64x48-420.jpg");
  // Cut the entropy stream well short of the trailing EOI marker.
  const cut = Buffer.from(original.subarray(0, Math.floor(original.length * 0.6)));
  assert.equal(
    errorCodeOf(() => decodeCoefficients(parseJpeg(cut))),
    "E_INVALID_JPEG",
  );
});

test("a forged SOF with huge dimensions is rejected instead of allocating gigabytes", () => {
  const original = bytesOf("base/pattern-64x48-420.jpg");
  const huge = Buffer.from(original);
  const sof = huge.indexOf(Buffer.from([0xff, 0xc0]));
  huge[sof + 5] = 0xff;
  huge[sof + 6] = 0xff;
  huge[sof + 7] = 0xff;
  huge[sof + 8] = 0xff;
  const parsed = parseJpeg(huge);
  assert.equal(
    errorCodeOf(() => decodeCoefficients(parsed)),
    "E_INVALID_JPEG",
  );
});

test("a DRI with no payload is rejected", () => {
  const original = bytesOf("base/pattern-64x48-420.jpg");
  // Inject an empty DRI (FF DD 00 02, zero payload bytes) before the first frame marker.
  const dri = Buffer.from([0xff, 0xdd, 0x00, 0x02]);
  const patched = Buffer.concat([original.subarray(0, 2), dri, original.subarray(2)]);
  // The injected marker lands before SOF; parse must either reject it or the trailing SOF. Either
  // way it must not silently accept a restart interval of 65472.
  assert.notEqual(
    errorCodeOf(() => parseJpeg(patched)),
    "<no error>",
  );
});

test("a progressive scan with Ss=0 and Se>0 is rejected", () => {
  // SOS layout: FF DA len(2) Ns(1) [Cs TdTa]*Ns Ss Se AhAl. Se is the byte after Ss.
  const original = bytesOf("base/pattern-64x48-progressive-420.jpg");
  const sos = original.indexOf(Buffer.from([0xff, 0xda]));
  const patched = Buffer.from(original);
  const ns = patched[sos + 4]!;
  const ssOffset = sos + 5 + ns * 2;
  patched[ssOffset] = 0;
  patched[ssOffset + 1] = 10;
  assert.equal(
    errorCodeOf(() => parseJpeg(patched)),
    "E_INVALID_JPEG",
  );
});

test("a progressive AC scan with more than one component is rejected", () => {
  const original = bytesOf("base/pattern-64x48-progressive-420.jpg");
  const sos = original.indexOf(Buffer.from([0xff, 0xda]));
  const patched = Buffer.from(original);
  // Component count is the first byte of the SOS payload; raise it to 2.
  patched[sos + 4] = 2;
  assert.equal(
    errorCodeOf(() => parseJpeg(patched)),
    "E_INVALID_JPEG",
  );
});
